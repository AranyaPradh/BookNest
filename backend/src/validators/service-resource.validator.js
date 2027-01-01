
const Joi = require("joi");

// Required ID for route parameters
const idSchema = Joi.string()
  .pattern(/^[1-9]\d{0,18}$/)
  .required();

// Individual resource IDs do not need .required()
// because an empty resource_ids array is allowed.
const resourceIdSchema = Joi.string()
  .pattern(/^[1-9]\d{0,18}$/);

const serviceIdSchema = Joi.object({
  serviceId: idSchema,
});

const assignResourcesSchema = Joi.object({
  resource_ids: Joi.array()
    .items(resourceIdSchema)
    .min(0)
    .max(100)
    .unique()
    .required()
    .messages({
      "array.unique": "Duplicate resource IDs are not allowed",
    }),
});

module.exports = {
  serviceIdSchema,
  assignResourcesSchema,
};
