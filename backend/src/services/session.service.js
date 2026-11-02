const { randomBytes, randomUUID, createHash } = require("node:crypto");
const jwt = require("jsonwebtoken");
const sequelize = require("../config/db");
const env = require("../config/env");
const User = require("../models/user.model");
const RefreshSession = require("../models/refresh-session.model");

const unauthorized = () => Object.assign(new Error("Invalid or expired refresh token"), { statusCode: 401 });
const hashToken = (token) => createHash("sha256").update(token).digest("hex");
const validToken = (token) => typeof token === "string" && /^[a-f0-9]{64}$/.test(token);

async function issueSession(user, transaction, familyId = randomUUID(), expiresAt) {
  const refreshToken = randomBytes(32).toString("hex");
  const refreshExpiresAt = expiresAt || new Date(Date.now() + env.REFRESH_TOKEN_TTL_DAYS * 86400000);
  const accessToken = jwt.sign({ sub: String(user.id), role: user.role }, env.JWT_ACCESS_SECRET, {
    algorithm: "HS256", expiresIn: env.JWT_ACCESS_EXPIRES_IN
  });
  await RefreshSession.create({
    user_id: user.id,
    family_id: familyId,
    token_hash: hashToken(refreshToken),
    expires_at: refreshExpiresAt
  }, { transaction });

  return {
    accessToken,
    tokenType: "Bearer",
    user: { id: user.id, name: user.name, email: user.email, role: user.role },
    refreshToken,
    refreshExpiresAt
  };
}

async function createLoginSession(userId) {
  return sequelize.transaction(async (transaction) => {
    const user = await User.findByPk(userId, { transaction, lock: transaction.LOCK.UPDATE });
    if (!user || !user.is_active) throw unauthorized();
    return issueSession(user, transaction);
  });
}

async function refreshSession(token) {
  if (!validToken(token)) throw unauthorized();
  const candidate = await RefreshSession.findOne({ where: { token_hash: hashToken(token) } });
  if (!candidate) throw unauthorized();

  const result = await sequelize.transaction(async (transaction) => {
    // All session mutations lock the user first, including logout, to serialize rotation.
    const user = await User.findByPk(candidate.user_id, { transaction, lock: transaction.LOCK.UPDATE });
    const session = await RefreshSession.findByPk(candidate.id, { transaction, lock: transaction.LOCK.UPDATE });
    if (!session || !user) return null;

    if (session.revoked_at || !user.is_active) {
      await RefreshSession.update({ revoked_at: new Date() }, {
        where: { user_id: user.id, family_id: session.family_id, revoked_at: null }, transaction
      });
      // Return instead of throwing: replay revocation must commit before the 401 response.
      return null;
    }
    if (session.expires_at <= new Date()) return null;

    await session.update({ revoked_at: new Date() }, { transaction });
    return issueSession(user, transaction, session.family_id, session.expires_at);
  });
  if (!result) throw unauthorized();
  return result;
}

async function logoutSession(token) {
  if (!validToken(token)) return;
  const session = await RefreshSession.findOne({ where: { token_hash: hashToken(token) } });
  if (!session) return;
  await sequelize.transaction(async (transaction) => {
    await User.findByPk(session.user_id, { transaction, lock: transaction.LOCK.UPDATE });
    await RefreshSession.update({ revoked_at: new Date() }, {
      where: { user_id: session.user_id, family_id: session.family_id, revoked_at: null }, transaction
    });
  });
}

async function logoutAllSessions(userId) {
  await sequelize.transaction(async (transaction) => {
    await User.findByPk(userId, { transaction, lock: transaction.LOCK.UPDATE });
    await RefreshSession.update({ revoked_at: new Date() }, {
      where: { user_id: userId, revoked_at: null }, transaction
    });
  });
}

module.exports = { createLoginSession, refreshSession, logoutSession, logoutAllSessions };
