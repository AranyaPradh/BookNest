
const Joi = require("joi");
const { DateTime } = require("luxon");

const idSchema = Joi.string()
  .pattern(/^[1-9]\d{0,18}$/)
  .required();

const createHoldSchema = Joi.object({
  service_id: idSchema,

  start_at: Joi.string()
    .required()
    .custom((value, helpers) => {
      // Require an explicit timezone offset.
      if (!/(Z|[+-]\d{2}:\d{2})$/i.test(value)) {
        return helpers.message(
          "start_at must include a timezone offset"
        );
      }

      const date = DateTime.fromISO(value, {
        setZone: true,
      });

      if (!date.isValid) {
        return helpers.message(
          "start_at must be a valid ISO datetime"
        );
      }

      if (
        date.second !== 0 ||
        date.millisecond !== 0
      ) {
        return helpers.message(
          "start_at must be on a whole minute"
        );
      }

      return date.toUTC().toISO();
    }),

  quantity: Joi.number()
    .integer()
    .valid(1)
    .default(1),
});

const holdIdSchema = Joi.object({
  id: idSchema,
});

module.exports = {
  createHoldSchema,
  holdIdSchema,
};
