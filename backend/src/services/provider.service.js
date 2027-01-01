const { UniqueConstraintError, Transaction } = require("sequelize");
const Provider = require("../models/provider.model");
const User = require("../models/user.model");
const sequelize = require("../config/db");

const applyProvider = async (userId, data) => {
  try {
    return await sequelize.transaction({
      isolationLevel: Transaction.ISOLATION_LEVELS.READ_COMMITTED
    }, async (transaction) => {
      // Serialize application submission with administrative role changes.
      const user = await User.findByPk(userId, { transaction, lock: transaction.LOCK.UPDATE });
      if (!user || !user.is_active || user.role !== "customer") {
        throw Object.assign(new Error("Active customer account required"), { statusCode: 403 });
      }
      const existingProvider = await Provider.findOne({
        where: { owner_id: userId }, transaction
      });
      if (existingProvider) {
        throw Object.assign(new Error("Provider application already exists"), { statusCode: 409 });
      }
      return Provider.create({
        owner_id: userId,
        business_name: data.business_name,
        description: data.description || null,
        phone: data.phone,
        address: data.address,
        timezone: data.timezone,
        status: "pending"
      }, { transaction });
    });
  } catch (error) {
    if (error instanceof UniqueConstraintError) {
      throw Object.assign(new Error("Provider application already exists"), { statusCode: 409 });
    }
    throw error;
  }
};

const getMyProvider = async (userId) => {
  const provider = await Provider.findOne({
    where: {
      owner_id: userId
    }
  });

  if (!provider) {
    const error = new Error(
      "Provider application not found"
    );
    error.statusCode = 404;
    throw error;
  }

  return provider;
};

module.exports = {
  applyProvider,
  getMyProvider
};
