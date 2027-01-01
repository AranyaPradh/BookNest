const Joi = require("joi");

const providerApplicationSchema = Joi.object({
  business_name: Joi.string()
    .trim()
    .min(3)
    .max(150)
    .required(),

  description: Joi.string()
    .trim()
    .max(2000)
    .allow("", null)
    .optional(),

  phone: Joi.string()
    .trim()
    .max(20)
    .pattern(/^\+?[0-9() -]+$/)
    .custom((value, helpers) => {
      const digits = value.replace(/\D/g, "");
      if (digits.length < 7 || digits.length > 15) {
        return helpers.message("Phone must contain between 7 and 15 digits");
      }
      return value;
    })
    .required(),

  address: Joi.string()
    .trim()
    .min(5)
    .max(1000)
    .required(),

  // Scheduling and the daily refresh currently use India Standard Time.
  timezone: Joi.string()
    .trim()
    .valid("Asia/Kolkata")
    .default("Asia/Kolkata")
});

module.exports = {
  providerApplicationSchema
};
