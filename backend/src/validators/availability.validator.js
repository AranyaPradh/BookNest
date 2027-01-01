
const Joi = require("joi");
const { DateTime } = require("luxon");

const TIMEZONE = "Asia/Kolkata";

const validDate = (value, helpers) => {
  const date = DateTime.fromISO(value, {
    zone: TIMEZONE,
  });

  if (!date.isValid || date.toISODate() !== value) {
    return helpers.message(
      "Date must be a valid YYYY-MM-DD calendar date"
    );
  }

  return value;
};

const availabilityCheckSchema = Joi.object({
  service_id: Joi.string()
    .pattern(/^[1-9]\d{0,18}$/)
    .required(),

  start_date: Joi.string()
    .pattern(/^\d{4}-\d{2}-\d{2}$/)
    .custom(validDate)
    .required(),

  end_date: Joi.string()
    .pattern(/^\d{4}-\d{2}-\d{2}$/)
    .custom(validDate)
    .required(),

  quantity: Joi.number()
    .integer()
    .valid(1)
    .default(1),
})
  .custom((value, helpers) => {
    const start = DateTime.fromISO(value.start_date, {
      zone: TIMEZONE,
    });

    const end = DateTime.fromISO(value.end_date, {
      zone: TIMEZONE,
    });

    if (start > end) {
      return helpers.message(
        "start_date cannot be after end_date"
      );
    }

    const requestedDays =
      Math.round(end.diff(start, "days").days) + 1;

    if (requestedDays > 30) {
      return helpers.message(
        "A maximum of 30 days can be requested"
      );
    }

    return value;
  });

module.exports = {
  availabilityCheckSchema,
};
