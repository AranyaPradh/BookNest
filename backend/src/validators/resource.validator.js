
const Joi = require("joi");

const resourceTypes = [
  "staff",
  "room",
  "court",
  "equipment",
  "other",
];

const createResourceSchema = Joi.object({
  name: Joi.string()
    .trim()
    .min(2)
    .max(150)
    .required(),

  resource_type: Joi.string()
    .valid(...resourceTypes)
    .required(),

  is_active: Joi.boolean().default(true),
});

const updateResourceSchema = Joi.object({
  name: Joi.string()
    .trim()
    .min(2)
    .max(150),

  resource_type: Joi.string()
    .valid(...resourceTypes),

  is_active: Joi.boolean(),
}).min(1);

const resourceIdSchema = Joi.object({
  id: Joi.string()
    .pattern(/^[1-9]\d{0,18}$/)
    .required(),
});

module.exports = {
  createResourceSchema,
  updateResourceSchema,
  resourceIdSchema,
};
