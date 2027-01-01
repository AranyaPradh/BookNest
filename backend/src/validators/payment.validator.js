
const Joi = require("joi");

const idSchema = Joi.string()
  .pattern(/^[1-9]\d{0,18}$/)
  .required();

// POST /api/v1/payments/orders
const createPaymentOrderSchema = Joi.object({
  booking_id: idSchema,
});

// POST /api/v1/payments/verify
const verifyPaymentSchema = Joi.object({
  booking_id: idSchema,

  razorpay_order_id: Joi.string()
    .pattern(/^order_[A-Za-z0-9]+$/)
    .required(),

  razorpay_payment_id: Joi.string()
    .pattern(/^pay_[A-Za-z0-9]+$/)
    .required(),

  razorpay_signature: Joi.string()
    .pattern(/^[a-fA-F0-9]{64}$/)
    .required(),
});

module.exports = {
  createPaymentOrderSchema,
  verifyPaymentSchema,
};
