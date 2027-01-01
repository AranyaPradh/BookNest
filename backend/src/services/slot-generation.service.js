
const { DateTime } = require("luxon");
const { Op } = require("sequelize");

const sequelize = require("../config/db");

const Provider = require("../models/provider.model");
const Service = require("../models/service.model");
const ProviderWorkingHour = require(
  "../models/provider-working-hour.model"
);
const ServiceSlotSetting = require(
  "../models/service-slot-setting.model"
);
const ProviderResource = require(
  "../models/provider-resource.model"
);
const ServiceResourceAssignment = require(
  "../models/service-resource-assignment.model"
);
const GeneratedSlot = require(
  "../models/generated-slot.model"
);

const {
  loadAvailabilityBlocks,
  isSlotBlocked,
} = require("./availability-block-check.service");

const TIMEZONE = "Asia/Kolkata";
const BOOKING_WINDOWS = [7, 15, 30];
const MAX_SLOTS_PER_JOB = 10000;

const timeToMinutes = (time) => {
  const [hours, minutes, seconds = 0] =
    String(time).split(":").map(Number);

  if (
    !Number.isInteger(hours) ||
    !Number.isInteger(minutes) ||
    !Number.isInteger(seconds) ||
    hours < 0 ||
    hours > 23 ||
    minutes < 0 ||
    minutes > 59 ||
    seconds !== 0
  ) {
    throw new Error(`Invalid working time: ${time}`);
  }

  return hours * 60 + minutes;
};

const generateIntervalSlots = ({
  date,
  startTime,
  endTime,
  durationMinutes,
  intervalMinutes,
  providerId,
  serviceId,
  capacityType,
  resourceIds,
  blocks,
}) => {
  const openingMinute = timeToMinutes(startTime);
  const closingMinute = timeToMinutes(endTime);

  if (openingMinute >= closingMinute) {
    throw new Error("Invalid working interval");
  }

  const slots = [];

  for (
    let minute = openingMinute;
    minute + durationMinutes <= closingMinute;
    minute += intervalMinutes
  ) {
    const endMinute = minute + durationMinutes;

    // Exclude unavailable candidate slots.
    const blocked = isSlotBlocked({
      blocks,
      serviceId,
      resourceIds,
      slotDate: date.toISODate(),
      startMinute: minute,
      endMinute,
      capacityType,
    });

    if (blocked) {
      continue;
    }

    const startIST = date.set({
      hour: Math.floor(minute / 60),
      minute: minute % 60,
      second: 0,
      millisecond: 0,
    });

    if (!startIST.isValid) {
      throw new Error("Invalid slot start");
    }

    const endIST = startIST.plus({
      minutes: durationMinutes,
    });

    slots.push({
      provider_id: providerId,
      service_id: serviceId,
      slot_date: date.toISODate(),
      start_at: startIST.toUTC().toJSDate(),
      end_at: endIST.toUTC().toJSDate(),
    });
  }

  return slots;
};

const generateServiceSlots = async (serviceId) => {
  return sequelize.transaction(async (transaction) => {
    // Lock service to serialize regeneration jobs.
    const service = await Service.findByPk(serviceId, {
      transaction,
      lock: transaction.LOCK.UPDATE,
    });

    if (!service) {
      throw new Error(`Service ${serviceId} not found`);
    }

    const provider = await Provider.findByPk(
      service.provider_id,
      { transaction }
    );

    if (!provider) {
      throw new Error("Provider not found");
    }

    const settings = await ServiceSlotSetting.findOne({
      where: { service_id: service.id },
      transaction,
    });

    if (!settings) {
      throw new Error(
        `Slot settings not found for service ${serviceId}`
      );
    }

    const bookingDays = Number(
      settings.booking_window_days
    );
    const durationMinutes = Number(
      service.duration_minutes
    );
    const intervalMinutes = Number(
      settings.slot_interval_minutes
    );
    const capacityType = settings.capacity_type;

    if (!BOOKING_WINDOWS.includes(bookingDays)) {
      throw new Error(
        "Booking window must be 7, 15 or 30 days"
      );
    }

    if (
      !Number.isInteger(durationMinutes) ||
      durationMinutes < 5 ||
      durationMinutes > 480 ||
      !Number.isInteger(intervalMinutes) ||
      intervalMinutes < 5 ||
      intervalMinutes > 480
    ) {
      throw new Error(
        "Invalid service duration or slot interval"
      );
    }

    if (!["resource", "pooled"].includes(capacityType)) {
      throw new Error("Invalid capacity type");
    }

    const today = DateTime.now()
      .setZone(TIMEZONE)
      .startOf("day");

    const lastDate = today.plus({
      days: bookingDays - 1,
    });

    const enabled =
      Boolean(service.is_active) &&
      provider.status === "approved" &&
      Boolean(settings.is_booking_enabled);

    let resourceIds = [];
    let canGenerate = enabled;

    if (canGenerate && capacityType === "resource") {
      const assignments =
        await ServiceResourceAssignment.findAll({
          where: { service_id: service.id },
          attributes: ["resource_id"],
          transaction,
        });

      const assignedIds = assignments.map(
        (item) => item.resource_id
      );

      if (assignedIds.length > 0) {
        const activeResources =
          await ProviderResource.findAll({
            where: {
              id: { [Op.in]: assignedIds },
              provider_id: provider.id,
              is_active: true,
            },
            attributes: ["id"],
            transaction,
          });

        resourceIds = activeResources.map(
          (resource) => String(resource.id)
        );
      }

      canGenerate = resourceIds.length > 0;
    }

    if (canGenerate && capacityType === "pooled") {
      canGenerate =
        Number(settings.default_capacity) > 0;
    }

    const generatedSlots = [];

    if (canGenerate) {
      const [workingHours, blocks] = await Promise.all([
        ProviderWorkingHour.findAll({
          where: {
            provider_id: provider.id,
            is_active: true,
          },
          transaction,
        }),

        loadAvailabilityBlocks({
          providerId: provider.id,
          firstDate: today.toISODate(),
          lastDate: lastDate.toISODate(),
          transaction,
        }),
      ]);

      for (
        let dayIndex = 0;
        dayIndex < bookingDays;
        dayIndex++
      ) {
        const date = today.plus({ days: dayIndex });

        // Luxon: Sunday = 7
        // Our database: Sunday = 0
        const dayOfWeek = date.weekday % 7;

        const intervals = workingHours.filter(
          (hour) =>
            Number(hour.day_of_week) === dayOfWeek
        );

        for (const interval of intervals) {
          const slots = generateIntervalSlots({
            date,
            startTime: interval.start_time,
            endTime: interval.end_time,
            durationMinutes,
            intervalMinutes,
            providerId: provider.id,
            serviceId: service.id,
            capacityType,
            resourceIds,
            blocks,
          });

          generatedSlots.push(...slots);

          if (
            generatedSlots.length > MAX_SLOTS_PER_JOB
          ) {
            throw new Error(
              "Slot generation exceeded safety limit"
            );
          }
        }
      }
    }

    // Replace candidates atomically.
    // This is safe for the current pre-booking phase.
    await GeneratedSlot.destroy({
      where: {
        service_id: service.id,
        slot_date: {
          [Op.gte]: today.toISODate(),
        },
      },
      transaction,
    });

    if (generatedSlots.length > 0) {
      await GeneratedSlot.bulkCreate(
        generatedSlots,
        {
          transaction,
          validate: true,
        }
      );
    }

    return {
      service_id: String(service.id),
      provider_id: String(provider.id),
      timezone: TIMEZONE,
      booking_window_days: bookingDays,
      first_date: today.toISODate(),
      last_date: lastDate.toISODate(),
      generated_count: generatedSlots.length,
      status: canGenerate
        ? "generated"
        : "skipped_unavailable",
    };
  });
};

module.exports = {
  generateServiceSlots,
};

