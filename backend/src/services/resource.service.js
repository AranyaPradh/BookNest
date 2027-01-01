
const sequelize = require("../config/db");

const Provider = require("../models/provider.model");
const ProviderResource = require(
  "../models/provider-resource.model"
);

const {
  regenerateResourceServices,
} = require("./slot-regeneration.service");

// ---------------------------------------------
// ERROR HELPER
// ---------------------------------------------

const createError = (message, statusCode) => {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
};

// ---------------------------------------------
// GET APPROVED PROVIDER
// ---------------------------------------------

const getApprovedProvider = async (
  userId,
  transaction = null,
  lock = false
) => {
  const options = {
    where: {
      owner_id: userId,
      status: "approved",
    },
  };

  if (transaction) {
    options.transaction = transaction;

    if (lock) {
      options.lock = transaction.LOCK.UPDATE;
    }
  }

  const provider = await Provider.findOne(options);

  if (!provider) {
    throw createError(
      "Approved provider account required",
      403
    );
  }

  return provider;
};

// ---------------------------------------------
// AUTOMATIC RESOURCE SLOT REGENERATION
// ---------------------------------------------

const queueResourceRegeneration = async (
  providerId,
  resourceId,
  reason
) => {
  try {
    const result = await regenerateResourceServices(
      providerId,
      resourceId,
      reason
    );

    if (result.failed > 0) {
      console.error(
        "[Provider Resources] Some jobs failed to enqueue:",
        result
      );
    }

    return result;
  } catch (error) {
    // The database change has already committed.
    // Log this without claiming that MySQL rolled back.
    console.error(
      "[Provider Resources] Slot regeneration enqueue failed:",
      error
    );

    return {
      queued: 0,
      failed: 1,
    };
  }
};

// ---------------------------------------------
// POST - CREATE RESOURCE
// ---------------------------------------------

const createResource = async (userId, payload) => {
  const provider = await getApprovedProvider(userId);

  // Newly created resources have no service
  // assignments yet, so regeneration is unnecessary.
  return ProviderResource.create({
    provider_id: provider.id,
    name: payload.name,
    resource_type: payload.resource_type,
    is_active: payload.is_active ?? true,
  });
};

// ---------------------------------------------
// GET - LIST PROVIDER RESOURCES
// ---------------------------------------------

const getResources = async (userId) => {
  const provider = await getApprovedProvider(userId);

  return ProviderResource.findAll({
    where: {
      provider_id: provider.id,
    },
    order: [
      ["is_active", "DESC"],
      ["createdAt", "DESC"],
    ],
  });
};

// ---------------------------------------------
// GET - SINGLE RESOURCE
// ---------------------------------------------

const getResourceById = async (
  userId,
  resourceId
) => {
  const provider = await getApprovedProvider(userId);

  const resource = await ProviderResource.findOne({
    where: {
      id: resourceId,
      provider_id: provider.id,
    },
  });

  if (!resource) {
    throw createError("Resource not found", 404);
  }

  return resource;
};

// ---------------------------------------------
// PATCH - UPDATE RESOURCE
// ---------------------------------------------

const updateResource = async (
  userId,
  resourceId,
  payload
) => {
  const result = await sequelize.transaction(
    async (transaction) => {
      // Serialize resource status changes for
      // this provider.
      const provider = await getApprovedProvider(
        userId,
        transaction,
        true
      );

      const resource = await ProviderResource.findOne({
        where: {
          id: resourceId,
          provider_id: provider.id,
        },
        transaction,
        lock: transaction.LOCK.UPDATE,
      });

      if (!resource) {
        throw createError("Resource not found", 404);
      }

      const wasActive = Boolean(resource.is_active);

      await resource.update(payload, {
        transaction,
      });

      const isActive = Boolean(resource.is_active);

      return {
        providerId: provider.id,
        resourceId: resource.id,
        statusChanged: wasActive !== isActive,
        resource,
      };
    }
  );

  // Regenerate only if activation status changed.
  if (result.statusChanged) {
    await queueResourceRegeneration(
      result.providerId,
      result.resourceId,
      "resource-status-updated"
    );
  }

  return result.resource;
};

// ---------------------------------------------
// DELETE - SOFT DEACTIVATE RESOURCE
// ---------------------------------------------

const deactivateResource = async (
  userId,
  resourceId
) => {
  const result = await sequelize.transaction(
    async (transaction) => {
      const provider = await getApprovedProvider(
        userId,
        transaction,
        true
      );

      const resource = await ProviderResource.findOne({
        where: {
          id: resourceId,
          provider_id: provider.id,
        },
        transaction,
        lock: transaction.LOCK.UPDATE,
      });

      if (!resource) {
        throw createError("Resource not found", 404);
      }

      const wasActive = Boolean(resource.is_active);

      if (wasActive) {
        await resource.update(
          { is_active: false },
          { transaction }
        );
      }

      return {
        providerId: provider.id,
        resourceId: resource.id,
        statusChanged: wasActive,
        resource,
      };
    }
  );

  if (result.statusChanged) {
    await queueResourceRegeneration(
      result.providerId,
      result.resourceId,
      "resource-deactivated"
    );
  }

  return result.resource;
};

module.exports = {
  createResource,
  getResources,
  getResourceById,
  updateResource,
  deactivateResource,
};
