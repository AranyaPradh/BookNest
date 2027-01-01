
const sequelize = require("../config/db");
const Provider = require("../models/provider.model");
const User = require("../models/user.model");
const { Transaction } = require("sequelize");
const bcrypt = require("bcryptjs");
const RefreshSession = require("../models/refresh-session.model");
const AdminRoleGrant = require("../models/admin-role-grant.model");
const { registerSchema } = require("../validators/auth.validator");

const createError = (message, statusCode) => Object.assign(new Error(message), { statusCode });
const publicUser = (user) => ({ id: String(user.id), name: user.name, email: user.email, role: user.role });

const grantAdminRole = async (actorId, { email, current_password: password }) => {
  const actor = await User.findByPk(actorId);
  if (!actor || !actor.is_active || actor.role !== "admin") {
    throw createError("Administrator access required", 403);
  }
  const verifiedPasswordHash = actor.password_hash;
  if (!(await bcrypt.compare(password, verifiedPasswordHash))) {
    throw createError("Administrator password is incorrect", 401);
  }
  const candidate = await User.findOne({ where: { email }, attributes: ["id"] });
  if (!candidate) throw createError("User not found", 404);

  return sequelize.transaction({ isolationLevel: Transaction.ISOLATION_LEVELS.READ_COMMITTED }, async (transaction) => {
    // Stable user lock order also serializes concurrent grants and provider applications.
    const ids = [...new Set([String(actorId), String(candidate.id)])]
      .sort((a, b) => BigInt(a) < BigInt(b) ? -1 : 1);
    const users = new Map();
    for (const id of ids) {
      users.set(id, await User.findByPk(id, { transaction, lock: transaction.LOCK.UPDATE }));
    }
    const currentActor = users.get(String(actorId));
    if (!currentActor || !currentActor.is_active || currentActor.role !== "admin") {
      throw createError("Administrator access required", 403);
    }
    if (currentActor.password_hash !== verifiedPasswordHash) {
      throw createError("Sign in again before granting administrator access", 401);
    }
    const target = users.get(String(candidate.id));
    if (!target) throw createError("User not found", 404);
    if (!target.is_active || target.role !== "customer") {
      throw createError("Only active customer accounts can become administrators", 409);
    }
    const application = await Provider.findOne({
      where: { owner_id: target.id }, attributes: ["id"], transaction
    });
    if (application) throw createError("Accounts with provider applications cannot become administrators", 409);

    await target.update({ role: "admin" }, { transaction });
    await RefreshSession.update({ revoked_at: new Date() }, {
      where: { user_id: target.id, revoked_at: null }, transaction
    });
    await AdminRoleGrant.create({ admin_user_id: target.id, granted_by: currentActor.id }, { transaction });
    return publicUser(target);
  });
};

const bootstrapAdmin = async (input) => {
  const { error, value } = registerSchema.validate(input);
  if (error) throw createError("Invalid administrator details: " + error.details.map(item => item.message).join(", "), 400);
  const passwordHash = await bcrypt.hash(value.password, 12);
  return sequelize.transaction({ isolationLevel: Transaction.ISOLATION_LEVELS.SERIALIZABLE }, async (transaction) => {
    const existing = await User.findOne({
      where: { role: "admin" }, attributes: ["id"], transaction, lock: transaction.LOCK.UPDATE
    });
    if (existing) throw createError("An administrator already exists. Use the authenticated administrator API", 409);
    if (await User.findOne({ where: { email: value.email }, attributes: ["id"], transaction })) {
      throw createError("Email already registered. Bootstrap requires a new dedicated account", 409);
    }
    const user = await User.create({
      name: value.name, email: value.email, password_hash: passwordHash, role: "admin", is_active: true
    }, { transaction });
    await AdminRoleGrant.create({ admin_user_id: user.id, granted_by: null }, { transaction });
    return publicUser(user);
  });
};

const listProviders = async ({ status, page, limit }) => {
  const { count, rows } = await Provider.findAndCountAll({
    where: status ? { status } : {},
    order: [
      ["createdAt", "DESC"],
      ["id", "DESC"]
    ],
    limit,
    offset: (page - 1) * limit
  });

  return {
    providers: rows,
    pagination: {
      page,
      limit,
      total: count,
      totalPages: Math.ceil(count / limit)
    }
  };
};

const reviewProvider = async (id, status) => {
  if (!["approved", "rejected"].includes(status)) {
    throw new Error("Invalid provider review status");
  }

  return sequelize.transaction(async (transaction) => {
    // Lock provider application
    const provider = await Provider.findByPk(id, {
      transaction,
      lock: transaction.LOCK.UPDATE
    });

    if (!provider) {
      throw Object.assign(
        new Error("Provider application not found"),
        { statusCode: 404 }
      );
    }

    if (provider.status !== "pending") {
      throw Object.assign(
        new Error("Only pending provider applications can be reviewed"),
        { statusCode: 409 }
      );
    }

    // Approve provider
    if (status === "approved") {
      const owner = await User.findByPk(provider.owner_id, {
        transaction,
        lock: transaction.LOCK.UPDATE
      });

      if (!owner || !owner.is_active || owner.role !== "customer") {
        throw Object.assign(
          new Error("Provider owner must be an active customer"),
          { statusCode: 409 }
        );
      }

      await owner.update(
        { role: "provider" },
        { transaction }
      );
    }

    // Update application status
    await provider.update(
      { status },
      { transaction }
    );

    return provider;
  });
};

const approveProvider = (id) =>
  reviewProvider(id, "approved");

const rejectProvider = (id) =>
  reviewProvider(id, "rejected");

module.exports = {
  listProviders,
  approveProvider,
  rejectProvider,
  grantAdminRole,
  bootstrapAdmin
};
