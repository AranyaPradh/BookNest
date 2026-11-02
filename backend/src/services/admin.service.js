
const sequelize = require("../config/db");
const Provider = require("../models/provider.model");
const User = require("../models/user.model");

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
  rejectProvider
};
