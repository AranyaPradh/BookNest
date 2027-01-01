
const sequelize = require("../config/db");

const Provider = require("../models/provider.model");

const ProviderWorkingHour = require(
  "../models/provider-working-hour.model"
);

const {
  regenerateProviderServices,
} = require("./slot-regeneration.service");

// ---------------------------------------------
// CONSTANTS
// ---------------------------------------------

const TIMEZONE = "Asia/Kolkata";
const DAYS_IN_WEEK = 7;
const MAX_INTERVALS = 50;

// ---------------------------------------------
// ERROR HELPER
// ---------------------------------------------

const AppError = (message, statusCode = 400) => {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
};

// ---------------------------------------------
// TIME HELPERS
// ---------------------------------------------

const normalizeTime = (value) => {
  if (typeof value !== "string") {
    throw AppError("Working hours must use HH:mm format");
  }

  const match = /^([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?$/.exec(
    value
  );

  if (!match) {
    throw AppError("Invalid time format. Use HH:mm or HH:mm:ss");
  }

  const seconds = Number(match[3] ?? 0);

  if (seconds !== 0) {
    throw AppError(
      "Working hours must use whole-minute times"
    );
  }

  return `${match[1]}:${match[2]}:00`;
};

const timeToMinutes = (value) => {
  const [hours, minutes] = value.split(":").map(Number);
  return hours * 60 + minutes;
};

// ---------------------------------------------
// VALIDATE WORKING INTERVALS
// ---------------------------------------------

const validateWorkingIntervals = (intervals) => {
  if (!Array.isArray(intervals)) {
    throw AppError("intervals must be an array");
  }

  if (intervals.length > MAX_INTERVALS) {
    throw AppError(
      `A maximum of ${MAX_INTERVALS} working intervals is allowed`
    );
  }

  const normalized = intervals.map((interval, index) => {
    if (
      !interval ||
      typeof interval !== "object" ||
      Array.isArray(interval)
    ) {
      throw AppError(
        `Invalid working interval at index ${index}`
      );
    }

    const dayOfWeek = Number(interval.day_of_week);

    if (
      !Number.isInteger(dayOfWeek) ||
      dayOfWeek < 0 ||
      dayOfWeek >= DAYS_IN_WEEK
    ) {
      throw AppError(
        `Invalid day_of_week at index ${index}. Use 0-6`
      );
    }

    const startTime = normalizeTime(
      interval.start_time
    );

    const endTime = normalizeTime(
      interval.end_time
    );

    if (
      timeToMinutes(startTime) >=
      timeToMinutes(endTime)
    ) {
      throw AppError(
        `start_time must be before end_time at index ${index}`
      );
    }

    if (
      interval.is_active !== undefined &&
      typeof interval.is_active !== "boolean"
    ) {
      throw AppError(
        `is_active must be a boolean at index ${index}`
      );
    }

    return {
      day_of_week: dayOfWeek,
      start_time: startTime,
      end_time: endTime,
      is_active: interval.is_active ?? true,
    };
  });

  // Prevent overlapping ACTIVE intervals on
  // the same weekday.
  for (let day = 0; day < DAYS_IN_WEEK; day++) {
    const dayIntervals = normalized
      .filter(
        (interval) =>
          interval.day_of_week === day &&
          interval.is_active
      )
      .sort(
        (a, b) =>
          timeToMinutes(a.start_time) -
          timeToMinutes(b.start_time)
      );

    for (let i = 1; i < dayIntervals.length; i++) {
      const previous = dayIntervals[i - 1];
      const current = dayIntervals[i];

      if (
        timeToMinutes(current.start_time) <
        timeToMinutes(previous.end_time)
      ) {
        throw AppError(
          `Overlapping working intervals on day ${day}`,
          409
        );
      }
    }
  }

  return normalized;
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
    throw AppError(
      "Approved provider account required",
      403
    );
  }

  return provider;
};

// ---------------------------------------------
// GET WORKING HOURS
// ---------------------------------------------

const getWorkingHours = async (userId) => {
  const provider = await getApprovedProvider(userId);

  const workingHours = await ProviderWorkingHour.findAll({
    where: {
      provider_id: provider.id,
    },
    order: [
      ["day_of_week", "ASC"],
      ["start_time", "ASC"],
      ["id", "ASC"],
    ],
  });

  return workingHours;
};

// ---------------------------------------------
// UPDATE WORKING HOURS
// ---------------------------------------------

const updateWorkingHours = async (
  userId,
  intervals
) => {
  // Validate before opening the transaction.
  const validatedIntervals =
    validateWorkingIntervals(intervals);

  const result = await sequelize.transaction(
    async (transaction) => {
      // Lock the provider row so concurrent
      // updates for this provider are serialized.
      const provider = await getApprovedProvider(
        userId,
        transaction,
        true
      );

      // Full replacement of the weekly schedule.
      await ProviderWorkingHour.destroy({
        where: {
          provider_id: provider.id,
        },
        transaction,
      });

      if (validatedIntervals.length > 0) {
        await ProviderWorkingHour.bulkCreate(
          validatedIntervals.map((interval) => ({
            provider_id: provider.id,
            ...interval,
          })),
          {
            transaction,
            validate: true,
          }
        );
      }

      const savedWorkingHours =
        await ProviderWorkingHour.findAll({
          where: {
            provider_id: provider.id,
          },
          order: [
            ["day_of_week", "ASC"],
            ["start_time", "ASC"],
            ["id", "ASC"],
          ],
          transaction,
        });

      return {
        providerId: provider.id,
        workingHours: savedWorkingHours,
      };
    }
  );

  // -------------------------------------------
  // AUTOMATIC BULLMQ REGENERATION
  // -------------------------------------------
  // This runs AFTER the MySQL transaction commits.
  // The worker will read the new weekly schedule.

  try {
    const regeneration =
      await regenerateProviderServices(
        result.providerId,
        "working-hours-updated"
      );

    if (
      regeneration.failed > 0 ||
      regeneration.queued !== regeneration.total
    ) {
      console.error(
        "[Working Hours] Some regeneration jobs were not queued",
        regeneration
      );
    }
  } catch (error) {
    // The working-hours update has already
    // committed successfully.
    // A queue failure must not be reported
    // as a failed database transaction.
    console.error(
      "[Working Hours] Failed to trigger slot regeneration:",
      error
    );
  }

  return result.workingHours;
};

module.exports = {
  getWorkingHours,
  updateWorkingHours,
};

