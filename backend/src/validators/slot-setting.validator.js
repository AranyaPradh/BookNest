
const Joi = require("joi");

const serviceIdSchema = Joi.object({
  serviceId: Joi.string()
    .pattern(/^[1-9]\d{0,18}$/)
    .required()
    .messages({
      "string.pattern.base": "Invalid service ID",
    }),
});

const slotSettingSchema = Joi.object({
  slot_interval_minutes: Joi.number()
    .integer()
    .min(5)
    .max(480)
    .default(30),

  booking_window_days: Joi.number()
    .integer()
    .valid(7, 15, 30)
    .default(30),

  capacity_type: Joi.string()
    .valid("resource", "pooled")
    .default("resource"),

  default_capacity: Joi.number()
    .integer()
    .min(1)
    .max(1000)
    .default(1),

  min_advance_minutes: Joi.number()
    .integer()
    .min(0)
    .max(10080)
    .default(60),

  is_booking_enabled: Joi.boolean()
    .default(true),
});

module.exports = {
  serviceIdSchema,
  slotSettingSchema,
};
