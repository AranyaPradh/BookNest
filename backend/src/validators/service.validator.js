
const Joi = require("joi");

const serviceCreateSchema = Joi.object({
  name: Joi.string()
    .trim()
    .min(3)
    .max(150)
    .required(),

  description: Joi.string()
    .trim()
    .max(2000)
    .allow("", null)
    .optional(),

  price: Joi.number()
    .precision(2)
    .min(0)
    .max(99999999.99)
    .required(),

  duration_minutes: Joi.number()
    .integer()
    .min(5)
    .max(480)
    .required(),

  is_active: Joi.boolean()
    .default(true),
});

const serviceUpdateSchema = Joi.object({
  name: Joi.string()
    .trim()
    .min(3)
    .max(150),

  description: Joi.string()
    .trim()
    .max(2000)
    .allow("", null),

  price: Joi.number()
    .precision(2)
    .min(0)
    .max(99999999.99),

  duration_minutes: Joi.number()
    .integer()
    .min(5)
    .max(480),

  is_active: Joi.boolean(),
}).min(1);

const serviceIdSchema = Joi.object({
  id: Joi.string()
    .pattern(/^[1-9]\d*$/)
    .custom((value, helpers) => {
      if (BigInt(value) > 9223372036854775807n) {
        return helpers.error("any.invalid");
      }

      return value;
    })
    .required(),
});

module.exports = {
  serviceCreateSchema,
  serviceUpdateSchema,
  serviceIdSchema,
};
