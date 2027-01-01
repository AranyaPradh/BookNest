require("dotenv/config");
const Joi = require("joi");

const schema = Joi.object({
  NODE_ENV: Joi.string().valid("development", "test", "production").default("development"),
  PORT: Joi.number().integer().min(1).max(65535).default(5000),
  DB_HOST: Joi.string().required(),
  DB_PORT: Joi.number().integer().min(1).max(65535).default(3306),
  DB_NAME: Joi.string().required(),
  DB_USER: Joi.string().required(),
  DB_PASSWORD: Joi.string().allow("").required(),
  JWT_ACCESS_SECRET: Joi.string().min(32).required(),
  JWT_ACCESS_EXPIRES_IN: Joi.string().pattern(/^[1-9]\d*(s|m|h|d)$/).default("15m"),
  REFRESH_TOKEN_TTL_DAYS: Joi.number().integer().min(1).max(90).default(7),
  RAZORPAY_WEBHOOK_SECRET: Joi.string().when("NODE_ENV", {
    is: "production",
    then: Joi.required(),
    otherwise: Joi.optional()
  }),
  FRONTEND_ORIGIN: Joi.string().uri({ scheme: ["http", "https"] })
    .custom((value, helpers) => {
      if (new URL(value).origin !== value) return helpers.message("Must be an exact origin without a path");
      return value;
    })
    .when("NODE_ENV", {
      is: "production",
      then: Joi.string().required(),
      otherwise: Joi.string().default("http://localhost:5173")
    })
}).unknown(true);

const { error, value } = schema.validate(process.env, { abortEarly: false });
if (error) {
  const keys = [...new Set(error.details.map((item) => item.path.join(".")))];
  throw new Error(`Invalid environment configuration: ${keys.join(", ")}`);
}

module.exports = value;
