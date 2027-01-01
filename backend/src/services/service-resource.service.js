
const { Op } = require("sequelize");

const sequelize = require("../config/db");

const Provider = require("../models/provider.model");
const Service = require("../models/service.model");

const ProviderResource = require(
  "../models/provider-resource.model"
);

const ServiceResourceAssignment = require(
  "../models/service-resource-assignment.model"
);

const {
  regenerateService,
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
  transaction = null
) => {
  const provider = await Provider.findOne({
    where: {
      owner_id: userId,
      status: "approved",
    },
    ...(transaction ? { transaction } : {}),
  });

  if (!provider) {
    throw createError(
      "Approved provider account required",
      403
    );
  }

  return provider;
};

// ---------------------------------------------
// GET OWNED SERVICE
// ---------------------------------------------

const getOwnedService = async (
  providerId,
  serviceId,
  transaction = null,
  lock = false
) => {
  const options = {
    where: {
      id: serviceId,
      provider_id: providerId,
    },
  };

  if (transaction) {
    options.transaction = transaction;

    if (lock) {
      options.lock = transaction.LOCK.UPDATE;
    }
  }

  const service = await Service.findOne(options);

  if (!service) {
    throw createError("Service not found", 404);
  }

  return service;
};

// ---------------------------------------------
// LOAD ASSIGNED RESOURCES
// ---------------------------------------------

const loadAssignedResources = async (
  serviceId,
  transaction = null
) => {
  const assignments =
    await ServiceResourceAssignment.findAll({
      where: {
        service_id: serviceId,
      },
      order: [["id", "ASC"]],
      ...(transaction ? { transaction } : {}),
    });

  if (assignments.length === 0) {
    return [];
  }

  const resourceIds = assignments.map(
    (assignment) => assignment.resource_id
  );

  const resources = await ProviderResource.findAll({
    where: {
      id: {
        [Op.in]: resourceIds,
      },
    },
    ...(transaction ? { transaction } : {}),
  });

  const resourceMap = new Map(
    resources.map((resource) => [
      String(resource.id),
      resource,
    ])
  );

  return assignments
    .map((assignment) =>
      resourceMap.get(String(assignment.resource_id))
    )
    .filter(Boolean);
};

// ---------------------------------------------
// GET - ASSIGNED RESOURCES
// ---------------------------------------------

const getServiceResources = async (
  userId,
  serviceId
) => {
  const provider = await getApprovedProvider(userId);

  const service = await getOwnedService(
    provider.id,
    serviceId
  );

  const resources = await loadAssignedResources(
    service.id
  );

  return {
    service_id: service.id,
    service_name: service.name,
    resources,
  };
};

// ---------------------------------------------
// PUT - REPLACE SERVICE RESOURCE ASSIGNMENTS
// ---------------------------------------------

const assignServiceResources = async (
  userId,
  serviceId,
  resourceIds
) => {
  // STEP 1: Save assignments in a transaction.
  const result = await sequelize.transaction(
    async (transaction) => {
      const provider = await getApprovedProvider(
        userId,
        transaction
      );

      // Lock service row to serialize updates.
      const service = await getOwnedService(
        provider.id,
        serviceId,
        transaction,
        true
      );

      // Validate requested resource IDs.
      // Your Joi validator should also reject duplicates.
      const uniqueResourceIds = [
        ...new Set(resourceIds.map(String)),
      ];

      if (uniqueResourceIds.length !== resourceIds.length) {
        throw createError(
          "Duplicate resource IDs are not allowed",
          400
        );
      }

      // Confirm every requested resource is active
      // and owned by the same provider.
      if (uniqueResourceIds.length > 0) {
        const resources = await ProviderResource.findAll({
          where: {
            id: {
              [Op.in]: uniqueResourceIds,
            },
            provider_id: provider.id,
            is_active: true,
          },
          transaction,
          lock: transaction.LOCK.UPDATE,
        });

        if (resources.length !== uniqueResourceIds.length) {
          throw createError(
            "One or more resources are invalid, inactive, or belong to another provider",
            400
          );
        }
      }

      // Replace the current assignment list.
      await ServiceResourceAssignment.destroy({
        where: {
          service_id: service.id,
        },
        transaction,
      });

      if (uniqueResourceIds.length > 0) {
        const records = uniqueResourceIds.map(
          (resourceId) => ({
            service_id: service.id,
            resource_id: resourceId,
          })
        );

        await ServiceResourceAssignment.bulkCreate(
          records,
          {
            transaction,
            validate: true,
          }
        );
      }

      const resources = await loadAssignedResources(
        service.id,
        transaction
      );

      return {
        service_id: service.id,
        service_name: service.name,
        resources,
      };
    }
  );

  // STEP 2: MySQL transaction has committed.
  // Automatically trigger slot regeneration.
  try {
    const regeneration = await regenerateService(
      result.service_id,
      "service-resources-updated"
    );

    if (regeneration.failed > 0) {
      console.error(
        "[Service Resources] Failed to enqueue some regeneration jobs:",
        regeneration
      );
    }
  } catch (error) {
    // The database transaction already committed.
    // Don't incorrectly report that the update
    // was rolled back.
    console.error(
      "[Service Resources] Failed to enqueue slot regeneration:",
      error
    );
  }

  // STEP 3: Preserve your existing API response.
  return result;
};

module.exports = {
  getServiceResources,
  assignServiceResources,
};

