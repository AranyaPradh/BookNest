
const { Op } = require("sequelize");

const sequelize = require("../config/db");

const Provider = require("../models/provider.model");
const Service = require("../models/service.model");

const ProviderResource = require(
  "../models/provider-resource.model"
);

const ProviderAvailabilityBlock = require(
  "../models/provider-availability-block.model"
);

const {
  addSlotGenerationJob,
} = require("../queues/slot.queue");

// --------------------------------------------------
// ERROR HELPER
// --------------------------------------------------

const AppError = (message, statusCode) => {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
};

// --------------------------------------------------
// TIME HELPERS
// --------------------------------------------------

const normalizeTime = (value) => {
  if (value == null) return null;

  return value.length === 5
    ? `${value}:00`
    : value;
};

const toSeconds = (value) => {
  const [hours, minutes, seconds = 0] = String(value)
    .split(":")
    .map(Number);

  return hours * 3600 + minutes * 60 + seconds;
};

// Half-open interval overlap: [start, end)
const intervalsOverlap = (existing, incoming) => {
  if (
    existing.start_time == null ||
    incoming.start_time == null
  ) {
    return true;
  }

  const existingStart = toSeconds(existing.start_time);
  const existingEnd = toSeconds(existing.end_time);

  const incomingStart = toSeconds(incoming.start_time);
  const incomingEnd = toSeconds(incoming.end_time);

  return (
    incomingStart < existingEnd &&
    incomingEnd > existingStart
  );
};

// --------------------------------------------------
// PROVIDER VALIDATION
// --------------------------------------------------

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
    throw AppError(
      "Approved provider account required",
      403
    );
  }

  return provider;
};

// --------------------------------------------------
// SCOPE OWNERSHIP
// --------------------------------------------------

const validateScopeOwnership = async (
  providerId,
  payload,
  transaction
) => {
  if (payload.service_id != null) {
    const service = await Service.findOne({
      where: {
        id: payload.service_id,
        provider_id: providerId,
      },
      transaction,
    });

    if (!service) {
      throw AppError("Service not found", 404);
    }
  }

  if (payload.resource_id != null) {
    const resource = await ProviderResource.findOne({
      where: {
        id: payload.resource_id,
        provider_id: providerId,
      },
      transaction,
    });

    if (!resource) {
      throw AppError("Resource not found", 404);
    }
  }
};

// --------------------------------------------------
// AUTOMATIC SLOT REGENERATION
// --------------------------------------------------

const notifyAvailabilityChanged = async (
  providerId,
  serviceId,
  reason
) => {
  try {
    let serviceIds = [];

    if (serviceId != null) {
      serviceIds = [serviceId];
    } else {
      // Business-wide or resource-specific closure:
      // regenerate every service owned by the provider.
      const services = await Service.findAll({
        where: {
          provider_id: providerId,
        },
        attributes: ["id"],
      });

      serviceIds = services.map(
        (service) => service.id
      );
    }

    const jobs = await Promise.allSettled(
      serviceIds.map((id) =>
        addSlotGenerationJob(id, reason)
      )
    );

    const queued = jobs.filter(
      (result) => result.status === "fulfilled"
    ).length;

    const failed = jobs.length - queued;

    if (failed > 0) {
      jobs.forEach((result, index) => {
        if (result.status === "rejected") {
          console.error(
            `[Availability] Failed to enqueue service ${serviceIds[index]}:`,
            result.reason
          );
        }
      });
    }

    console.log(
      `[Availability] Provider ${providerId}: ${queued}/${serviceIds.length} regeneration jobs queued (${reason})`
    );

    return {
      queued: failed === 0,
      total_services: serviceIds.length,
      queued_services: queued,
      failed_services: failed,
    };
  } catch (error) {
    // The database update is already committed.
    // Do not report the operation as rolled back.
    console.error(
      "[Availability] Regeneration enqueue failed:",
      error
    );

    return {
      queued: false,
      total_services: 0,
      queued_services: 0,
      failed_services: 0,
    };
  }
};

// --------------------------------------------------
// CREATE AVAILABILITY BLOCK
// --------------------------------------------------

const createAvailabilityBlock = async (
  userId,
  payload
) => {
  const block = await sequelize.transaction(
    async (transaction) => {
      // Lock provider so parallel block changes
      // for the same provider are serialized.
      const provider = await getApprovedProvider(
        userId,
        transaction,
        true
      );

      await validateScopeOwnership(
        provider.id,
        payload,
        transaction
      );

      const normalized = {
        provider_id: provider.id,
        service_id: payload.service_id ?? null,
        resource_id: payload.resource_id ?? null,
        block_date: payload.block_date,
        start_time: normalizeTime(payload.start_time),
        end_time: normalizeTime(payload.end_time),
        reason: payload.reason || null,
      };

      // Check overlapping blocks within same scope.
      const existingBlocks =
        await ProviderAvailabilityBlock.findAll({
          where: {
            provider_id: provider.id,
            service_id: normalized.service_id,
            resource_id: normalized.resource_id,
            block_date: normalized.block_date,
          },
          transaction,
        });

      const conflict = existingBlocks.some(
        (existing) =>
          intervalsOverlap(existing, normalized)
      );

      if (conflict) {
        throw AppError(
          "An overlapping availability block already exists for this scope and date",
          409
        );
      }

      // TODO: Once bookings exist, reject or handle
      // closures conflicting with confirmed bookings.
      const created =
        await ProviderAvailabilityBlock.create(
          normalized,
          { transaction }
        );

      return created;
    }
  );

  // IMPORTANT: Run this only after DB commit.
  // No manual test-slot-queue.js call is needed.
  await notifyAvailabilityChanged(
    block.provider_id,
    block.service_id,
    "availability-block-created"
  );

  return block;
};

// --------------------------------------------------
// GET AVAILABILITY BLOCKS
// --------------------------------------------------

const getAvailabilityBlocks = async (
  userId,
  filters
) => {
  const provider = await getApprovedProvider(userId);

  const where = {
    provider_id: provider.id,
  };

  if (filters.start_date || filters.end_date) {
    where.block_date = {};

    if (filters.start_date) {
      where.block_date[Op.gte] = filters.start_date;
    }

    if (filters.end_date) {
      where.block_date[Op.lte] = filters.end_date;
    }
  }

  const page = filters.page ?? 1;
  const limit = filters.limit ?? 20;

  const result =
    await ProviderAvailabilityBlock.findAndCountAll({
      where,
      order: [
        ["block_date", "ASC"],
        ["start_time", "ASC"],
        ["id", "ASC"],
      ],
      limit,
      offset: (page - 1) * limit,
    });

  return {
    blocks: result.rows,
    pagination: {
      page,
      limit,
      total: result.count,
      total_pages: Math.ceil(result.count / limit),
    },
  };
};

// --------------------------------------------------
// DELETE AVAILABILITY BLOCK
// --------------------------------------------------

const deleteAvailabilityBlock = async (
  userId,
  blockId
) => {
  const deleted = await sequelize.transaction(
    async (transaction) => {
      const provider = await getApprovedProvider(
        userId,
        transaction,
        true
      );

      const block =
        await ProviderAvailabilityBlock.findOne({
          where: {
            id: blockId,
            provider_id: provider.id,
          },
          transaction,
        });

      if (!block) {
        throw AppError(
          "Availability block not found",
          404
        );
      }

      const result = {
        id: block.id,
        provider_id: block.provider_id,
        service_id: block.service_id,
        resource_id: block.resource_id,
        block_date: block.block_date,
      };

      await block.destroy({ transaction });

      return result;
    }
  );

  // IMPORTANT: Run only after DB commit.
  await notifyAvailabilityChanged(
    deleted.provider_id,
    deleted.service_id,
    "availability-block-removed"
  );

  return deleted;
};

module.exports = {
  createAvailabilityBlock,
  getAvailabilityBlocks,
  deleteAvailabilityBlock,
};

