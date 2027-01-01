
const Joi = require("joi");
const { DateTime } = require("luxon");

const TIMEZONE = "Asia/Kolkata";

const id = Joi.string()
  .pattern(/^[1-9]\d{0,18}$/)
  .required();

const optionalId = Joi.string()
  .pattern(/^[1-9]\d{0,18}$/)
  .allow(null);

const date = Joi.string()
  .pattern(/^\d{4}-\d{2}-\d{2}$/)
  .required();

const time = Joi.string()
  .pattern(/^([01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/)
  .allow(null);

const toSeconds = (value) => {
  const [h, m, s = 0] = value.split(":").map(Number);
  return h * 3600 + m * 60 + s;
};

const isValidDate = (value) => {
  const parsed = DateTime.fromISO(value, {
    zone: TIMEZONE,
  });

  return parsed.isValid &&
    parsed.toISODate() === value;
};

const createAvailabilityBlockSchema = Joi.object({
  service_id: optionalId.default(null),
  resource_id: optionalId.default(null),

  block_date: date,

  start_time: time.default(null),
  end_time: time.default(null),

  reason: Joi.string()
    .trim()
    .max(255)
    .allow("", null)
    .default(null),
})
  .custom((value, helpers) => {
    if (!isValidDate(value.block_date)) {
      return helpers.message(
        "block_date must be a valid calendar date"
      );
    }

    const today = DateTime.now()
      .setZone(TIMEZONE)
      .toISODate();

    if (value.block_date < today) {
      return helpers.message(
        "Cannot create a block for a past date"
      );
    }

    if (value.service_id && value.resource_id) {
      return helpers.message(
        "Specify either service_id or resource_id, not both"
      );
    }

    const hasStart = value.start_time != null;
    const hasEnd = value.end_time != null;

    if (hasStart !== hasEnd) {
      return helpers.message(
        "start_time and end_time must both be provided or both be null"
      );
    }

    if (hasStart) {
      if (
        toSeconds(value.start_time) >=
        toSeconds(value.end_time)
      ) {
        return helpers.message(
          "start_time must be earlier than end_time"
        );
      }
    }

    return value;
  });

const availabilityBlockIdSchema = Joi.object({
  id,
});

const listAvailabilityBlocksSchema = Joi.object({
  start_date: Joi.string()
    .pattern(/^\d{4}-\d{2}-\d{2}$/),

  end_date: Joi.string()
    .pattern(/^\d{4}-\d{2}-\d{2}$/),

  page: Joi.number()
    .integer()
    .min(1)
    .default(1),

  limit: Joi.number()
    .integer()
    .min(1)
    .max(100)
    .default(20),
})
  .custom((value, helpers) => {
    for (const field of ["start_date", "end_date"]) {
      if (
        value[field] &&
        !isValidDate(value[field])
      ) {
        return helpers.message(
          `${field} must be a valid calendar date`
        );
      }
    }

    if (
      value.start_date &&
      value.end_date &&
      value.start_date > value.end_date
    ) {
      return helpers.message(
        "start_date cannot be after end_date"
      );
    }

    return value;
  });

module.exports = {
  createAvailabilityBlockSchema,
  availabilityBlockIdSchema,
  listAvailabilityBlocksSchema,
};
