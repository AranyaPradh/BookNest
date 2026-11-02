const Joi = require("joi");

const providerListSchema = Joi.object({
  status: Joi.string().valid("pending", "approved", "rejected", "suspended"),
  page: Joi.number().integer().min(1).max(100000).default(1),
  limit: Joi.number().integer().min(1).max(100).default(20)
});

const providerIdSchema = Joi.object({
  id: Joi.string().pattern(/^[1-9]\d{0,18}$/).custom((value, helpers) => {
    if (BigInt(value) > 9223372036854775807n) return helpers.error("any.invalid");
    return value;
  }).required()
}).required();

const providerDecisionSchema = Joi.object({});

module.exports = { providerListSchema, providerIdSchema, providerDecisionSchema };
