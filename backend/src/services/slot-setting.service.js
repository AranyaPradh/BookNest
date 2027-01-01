
const { Op, Transaction } = require("sequelize");
const sequelize = require("../config/db");

const Provider = require("../models/provider.model");
const Service = require("../models/service.model");
const Booking = require("../models/booking.model");
const SlotHold = require("../models/slot-hold.model");

const ServiceSlotSetting = require(
  "../models/service-slot-setting.model"
);

const {
  regenerateService,
} = require("./slot-regeneration.service");

const createError = (message, statusCode) => {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
};

const getApprovedProvider = async (
  userId,
  transaction = null
) => {
  const provider = await Provider.findOne({
    where: {
      owner_id: userId,
      status: "approved",
    },
    ...(transaction ? { transaction, lock: transaction.LOCK.UPDATE } : {}),
  });

  if (!provider) {
    throw createError(
      "Approved provider account required",
      403
    );
  }

  return provider;
};

const getOwnedService = async (
  userId,
  serviceId,
  transaction = null,
  lock = false
) => {
  const provider = await getApprovedProvider(
    userId,
    transaction
  );

  const options = {
    where: {
      id: serviceId,
      provider_id: provider.id,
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

// GET /provider/services/:serviceId/slot-settings
const getSlotSettings = async (userId, serviceId) => {
  const service = await getOwnedService(
    userId,
    serviceId
  );

  const settings = await ServiceSlotSetting.findOne({
    where: {
      service_id: service.id,
    },
  });

  return {
    service_id: service.id,
    service_name: service.name,
    duration_minutes: service.duration_minutes,
    price: service.price,
    settings,
  };
};



 // PUT /provider/services/:serviceId/slot-settings
const saveSlotSettings = async (
  userId,
  serviceId,
  payload
) => {
  // STEP 1: Save settings inside the transaction
  const result = await sequelize.transaction({
    isolationLevel: Transaction.ISOLATION_LEVELS.READ_COMMITTED,
  }, async (transaction) => {
    // Lock provider before service, matching hold creation and booking updates.
    const service = await getOwnedService(
      userId,
      serviceId,
      transaction,
      true
    );

    let settings = await ServiceSlotSetting.findOne({
      where: {
        service_id: service.id,
      },
      transaction,
    });

    if (settings && payload.capacity_type !== undefined &&
        settings.capacity_type !== payload.capacity_type) {
      const now = new Date();
      const booking = await Booking.findOne({
        attributes: ["id"],
        where: {
          service_id: service.id,
          slot_end_at: { [Op.gt]: now },
          [Op.or]: [
            { status: "confirmed" },
            { status: "pending_payment", payment_expires_at: { [Op.gt]: now } },
          ],
        },
        transaction,
      });
      const hold = booking ? null : await SlotHold.findOne({
        attributes: ["id"],
        where: {
          service_id: service.id,
          status: "active",
          slot_end_at: { [Op.gt]: now },
          expires_at: { [Op.gt]: now },
        },
        transaction,
      });

      if (booking || hold) {
        throw createError(
          "Cannot change capacity type while this service has upcoming bookings or active holds",
          409
        );
      }
    }

    if (settings) {
      await settings.update(payload, {
        transaction,
      });
    } else {
      settings = await ServiceSlotSetting.create(
        {
          service_id: service.id,
          ...payload,
        },
        {
          transaction,
        }
      );
    }

    return {
      service_id: service.id,
      service_name: service.name,
      duration_minutes: service.duration_minutes,
      price: service.price,
      settings,
    };
  });

  // STEP 2: MySQL transaction committed successfully
  // Trigger BullMQ regeneration automatically
  try {
    const regeneration = await regenerateService(
      result.service_id,
      "slot-settings-updated"
    );

    if (regeneration.failed > 0) {
      console.error(
        "[Slot Settings] Some regeneration jobs failed to enqueue:",
        regeneration
      );
    }
  } catch (error) {
    // Settings have already been committed to MySQL.
    // Log the queue error without reporting a DB rollback.
    console.error(
      "[Slot Settings] Failed to enqueue regeneration:",
      error
    );
  }

  // STEP 3: Return the original response structure
  return result;
};

module.exports = {
  getSlotSettings,
  saveSlotSettings,
};
