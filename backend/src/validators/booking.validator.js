
const Joi = require("joi");

// Validate database IDs represented as strings.
// Supports BIGINT IDs without converting them
// into potentially unsafe JavaScript numbers.
const idSchema = Joi.string()
  .pattern(/^[1-9]\d{0,18}$/)
  .required();

// POST /api/v1/bookings
const createBookingSchema = Joi.object({
  hold_id: idSchema,
});

// GET /api/v1/bookings/:id
const bookingIdSchema = Joi.object({
  id: idSchema,
});

// GET /api/v1/bookings/my
const myBookingsQuerySchema = Joi.object({
  page: Joi.number()
    .integer()
    .min(1)
    .default(1),

  limit: Joi.number()
    .integer()
    .min(1)
    .max(50)
    .default(10),

  status: Joi.string()
    .valid(
      "pending_payment",
      "confirmed",
      "cancelled",
      "expired",
      "completed"
    )
    .optional(),
});

module.exports = {
  createBookingSchema,
  bookingIdSchema,
  myBookingsQuerySchema,
};
