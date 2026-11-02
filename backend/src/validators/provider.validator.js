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

  timezone: Joi.string()
    .trim()
    .default("Asia/Kolkata")
    .custom((value, helpers) => {
      try {
        new Intl.DateTimeFormat("en-US", {
          timeZone: value
        });
        return value;
      } catch {
        return helpers.error("any.invalid");
      }
    })
});

module.exports = {
  providerApplicationSchema
};
