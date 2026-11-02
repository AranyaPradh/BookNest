const Joi = require("joi");

const registerSchema = Joi.object({
  name: Joi.string()
    .trim()
    .min(2)
    .max(100)
    .required(),

  email: Joi.string()
    .trim()
    .lowercase()
    .email()
    .required(),

  password: Joi.string()
    .min(8)
    .max(72)
    .custom((value, helpers) => {
      if (Buffer.byteLength(value, "utf8") > 72) {
        return helpers.message("Password must not exceed 72 UTF-8 bytes");
      }
      return value;
    })
    .required()
}).required();

const loginSchema = Joi.object({
  email: Joi.string()
    .trim()
    .lowercase()
    .email()
    .required(),

  password: Joi.string()
    .required()
});



module.exports = { registerSchema, loginSchema };
