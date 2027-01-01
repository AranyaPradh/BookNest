
const sequelize = require("../config/db");

const Provider = require("../models/provider.model");
const Service = require("../models/service.model");

const {
  regenerateService,
} = require("./slot-regeneration.service");

// ---------------------------------------------
// ERROR HELPER
// ---------------------------------------------

const createError = (message, statusCode) => {
  return Object.assign(new Error(message), {
    statusCode,
  });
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
// REGENERATION HELPER
// ---------------------------------------------

const queueServiceRegeneration = async (
  serviceId,
  reason
) => {
  try {
    const result = await regenerateService(
      serviceId,
      reason
    );

    if (
      result.failed > 0 ||
      result.queued !== result.total
    ) {
      console.error(
        "[Services] Some regeneration jobs failed:",
        result
      );
    }

    return result;
  } catch (error) {
    // The service update has already committed.
    // Never report a queue error as a DB rollback.
    console.error(
      "[Services] Failed to enqueue regeneration:",
      error
    );

    return null;
  }
};

// ---------------------------------------------
// ALLOWED SERVICE UPDATE FIELDS
// ---------------------------------------------

const getAllowedUpdates = (data) => {
  const allowedFields = [
    "name",
    "description",
    "price",
    "duration_minutes",
    "is_active",
  ];

  const updates = {};

  for (const field of allowedFields) {
    if (
      Object.prototype.hasOwnProperty.call(
        data,
        field
      )
    ) {
      updates[field] = data[field];
    }
  }

  return updates;
};

// ---------------------------------------------
// CREATE SERVICE
// ---------------------------------------------

const createService = async (userId, data) => {
  const provider = await getApprovedProvider(userId);

  const service = await Service.create({
    provider_id: provider.id,
    name: data.name,
    description: data.description ?? null,
    price: data.price,
    duration_minutes: data.duration_minutes,
    is_active: data.is_active ?? true,
  });

  // A newly created service normally has no
  // slot settings or resource assignments yet.
  //
  // Slot generation will be triggered when
  // its slot settings are configured.
  // No regeneration is needed here.

  return service;
};

// ---------------------------------------------
// LIST ALL PROVIDER SERVICES
// ---------------------------------------------

const listServices = async (userId) => {
  const provider = await getApprovedProvider(userId);

  return Service.findAll({
    where: {
      provider_id: provider.id,
    },
    order: [
      ["createdAt", "DESC"],
      ["id", "DESC"],
    ],
  });
};

// ---------------------------------------------
// GET SINGLE SERVICE
// ---------------------------------------------

const getServiceById = async (
  userId,
  serviceId
) => {
  const provider = await getApprovedProvider(userId);

  const service = await Service.findOne({
    where: {
      id: serviceId,
      provider_id: provider.id,
    },
  });

  if (!service) {
    throw createError(
      "Service not found",
      404
    );
  }

  return service;
};

// ---------------------------------------------
// UPDATE SERVICE
// ---------------------------------------------

const updateService = async (
  userId,
  serviceId,
  data
) => {
  const updates = getAllowedUpdates(data);

  if (Object.keys(updates).length === 0) {
    throw createError(
      "No valid service fields provided",
      400
    );
  }

  // STEP 1: Update inside MySQL transaction.
  const result = await sequelize.transaction(
    async (transaction) => {
      const provider = await getApprovedProvider(
        userId,
        transaction
      );

      const service = await Service.findOne({
        where: {
          id: serviceId,
          provider_id: provider.id,
        },
        transaction,
        lock: transaction.LOCK.UPDATE,
      });

      if (!service) {
        throw createError(
          "Service not found",
          404
        );
      }

      // Capture availability-related fields
      // before updating.
      const previousDuration = Number(
        service.duration_minutes
      );

      const previousActiveStatus =
        Boolean(service.is_active);

      await service.update(updates, {
        transaction,
      });

      const durationChanged =
        previousDuration !==
        Number(service.duration_minutes);

      const activeStatusChanged =
        previousActiveStatus !==
        Boolean(service.is_active);

      return {
        service,
        shouldRegenerate:
          durationChanged || activeStatusChanged,
      };
    }
  );

  // STEP 2: Transaction has committed.
  // Queue regeneration only for changes that
  // affect generated candidate slots.
  if (result.shouldRegenerate) {
    await queueServiceRegeneration(
      result.service.id,
      "service-configuration-updated"
    );
  }

  // STEP 3: Preserve original API response.
  return result.service;
};

// ---------------------------------------------
// SOFT DELETE / DEACTIVATE SERVICE
// ---------------------------------------------

const deactivateService = async (
  userId,
  serviceId
) => {
  // STEP 1: Transactional deactivation.
  const service = await sequelize.transaction(
    async (transaction) => {
      const provider = await getApprovedProvider(
        userId,
        transaction
      );

      const service = await Service.findOne({
        where: {
          id: serviceId,
          provider_id: provider.id,
        },
        transaction,
        lock: transaction.LOCK.UPDATE,
      });

      if (!service) {
        throw createError(
          "Service not found",
          404
        );
      }

      if (!service.is_active) {
        throw createError(
          "Service is already inactive",
          409
        );
      }

      await service.update(
        {
          is_active: false,
        },
        { transaction }
      );

      return service;
    }
  );

  // STEP 2: Regenerate only after DB commit.
  // The existing slot generator should clear
  // future candidates for an inactive service.
  await queueServiceRegeneration(
    service.id,
    "service-deactivated"
  );

  return service;
};

module.exports = {
  createService,
  listServices,
  getServiceById,
  updateService,
  deactivateService,
};

