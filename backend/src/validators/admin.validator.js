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
const adminGrantSchema = Joi.object({
  email: Joi.string().trim().lowercase().email().max(255).required(),
  current_password: Joi.string().max(72).custom((value, helpers) => {
    if (Buffer.byteLength(value, "utf8") > 72) return helpers.error("any.invalid");
    return value;
  }).required()
}).required();

module.exports = { providerListSchema, providerIdSchema, providerDecisionSchema, adminGrantSchema };
