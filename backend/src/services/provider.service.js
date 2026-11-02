const { UniqueConstraintError } = require("sequelize");
const Provider = require("../models/provider.model");

const applyProvider = async (userId, data) => {
  // Check whether this user already applied
  const existingProvider = await Provider.findOne({
    where: {
      owner_id: userId
    }
  });

  if (existingProvider) {
    const error = new Error(
      "Provider application already exists"
    );
    error.statusCode = 409;
    throw error;
  }

  try {
    // Create a pending provider application
    const provider = await Provider.create({
      owner_id: userId,
      business_name: data.business_name,
      description: data.description || null,
      phone: data.phone,
      address: data.address,
      timezone: data.timezone,
      status: "pending"
    });

    return provider;
  } catch (error) {
    // Handles simultaneous applications
    if (error instanceof UniqueConstraintError) {
      const conflict = new Error(
        "Provider application already exists"
      );
      conflict.statusCode = 409;
      throw conflict;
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