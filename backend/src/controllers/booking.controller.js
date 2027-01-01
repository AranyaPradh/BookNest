
const {
  createBookingSchema,
  bookingIdSchema,
  myBookingsQuerySchema,
} = require("../validators/booking.validator");

const bookingService = require(
  "../services/booking.service"
);

// --------------------------------------------
// VALIDATION HELPER
// --------------------------------------------

const validate = (schema, input) => {
  return schema.validate(input, {
    abortEarly: false,
    convert: true,
    allowUnknown: false,
  });
};

const sendValidationError = (res, error) => {
  return res.status(400).json({
    success: false,
    message: "Validation failed",
    errors: error.details.map(
      (detail) => detail.message
    ),
  });
};

// --------------------------------------------
// CREATE BOOKING
// POST /api/v1/bookings
// --------------------------------------------

const createBooking = async (req, res, next) => {
  try {
    const { error, value } = validate(
      createBookingSchema,
      req.body ?? {}
    );

    if (error) {
      return sendValidationError(res, error);
    }

    const customerId = req.user.id;

    const result = await bookingService.createBooking(
      customerId,
      value.hold_id
    );

    return res
      .status(result.reused ? 200 : 201)
      .json({
        success: true,
        message: result.reused
          ? "Existing booking returned successfully"
          : "Booking created successfully",
        data: result.booking,
        reused: result.reused,
      });
  } catch (error) {
    return next(error);
  }
};

// --------------------------------------------
// GET CUSTOMER BOOKING HISTORY
// GET /api/v1/bookings/my
// --------------------------------------------

const getMyBookings = async (req, res, next) => {
  try {
    const { error, value } = validate(
      myBookingsQuerySchema,
      req.query
    );

    if (error) {
      return sendValidationError(res, error);
    }

    const customerId = req.user.id;

    const result = await bookingService.getMyBookings(
      customerId,
      value
    );

    return res.status(200).json({
      success: true,
      message: "Bookings fetched successfully",
      data: result.bookings,
      pagination: result.pagination,
    });
  } catch (error) {
    return next(error);
  }
};

// --------------------------------------------
// GET SINGLE BOOKING
// GET /api/v1/bookings/:id
// --------------------------------------------

const getBooking = async (req, res, next) => {
  try {
    const { error, value } = validate(
      bookingIdSchema,
      req.params
    );

    if (error) {
      return sendValidationError(res, error);
    }

    const customerId = req.user.id;

    const booking = await bookingService.getBooking(
      customerId,
      value.id
    );

    return res.status(200).json({
      success: true,
      message: "Booking fetched successfully",
      data: booking,
    });
  } catch (error) {
    return next(error);
  }
};

// --------------------------------------------
// EXPORT CONTROLLERS
// --------------------------------------------

module.exports = {
  createBooking,
  getMyBookings,
  getBooking,
};
