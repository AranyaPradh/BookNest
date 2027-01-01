
const {
  createPaymentOrderSchema,
  verifyPaymentSchema,
} = require("../validators/payment.validator");

const paymentService = require(
  "../services/payment.service"
);

// --------------------------------------------
// VALIDATION HELPER
// --------------------------------------------

const validate = (schema, input) => {
  return schema.validate(input, {
    abortEarly: false,
    convert: true,
    allowUnknown: false,
    stripUnknown: false,
  });
};

// --------------------------------------------
// VALIDATION ERROR RESPONSE
// --------------------------------------------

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
// CREATE RAZORPAY PAYMENT ORDER
// POST /api/v1/payments/orders
// --------------------------------------------

const createPaymentOrder = async (
  req,
  res,
  next
) => {
  try {
    // Validate incoming request body.
    const { error, value } = validate(
      createPaymentOrderSchema,
      req.body ?? {}
    );

    if (error) {
      return sendValidationError(
        res,
        error
      );
    }

    // Customer ID comes from authenticated
    // JWT, never from request body.
    const customerId = req.user.id;

    const result =
      await paymentService.createPaymentOrder(
        customerId,
        value.booking_id
      );

    return res
      .status(result.reused ? 200 : 201)
      .json({
        success: true,

        message: result.reused
          ? "Existing Razorpay order returned successfully"
          : "Razorpay payment order created successfully",

        data: result,
      });
  } catch (error) {
    return next(error);
  }
};

// --------------------------------------------
// VERIFY RAZORPAY PAYMENT
// POST /api/v1/payments/verify
// --------------------------------------------

const verifyPayment = async (
  req,
  res,
  next
) => {
  try {
    // Validate Razorpay checkout response.
    const { error, value } = validate(
      verifyPaymentSchema,
      req.body ?? {}
    );

    if (error) {
      return sendValidationError(
        res,
        error
      );
    }

    const customerId = req.user.id;

    // Service verifies:
    // 1. Payment order
    // 2. HMAC signature
    // 3. Payment with Razorpay
    // 4. Booking status and deadline
    // 5. Database transaction

    const result =
      await paymentService.verifyPayment(
        customerId,
        value
      );

    // A captured payment cannot always
    // confirm an expired booking.
    //
    // Do not treat this as successful
    // booking confirmation.

    if (
      result.status ===
      "requires_reconciliation"
    ) {
      return res.status(409).json({
        success: false,

        message:
          "Payment was captured, but the booking cannot be confirmed. Payment reconciliation is required.",

        data: result,
      });
    }

    if (
      result.status !== "confirmed"
    ) {
      return res.status(409).json({
        success: false,

        message:
          "Payment verification did not confirm the booking",

        data: result,
      });
    }

    return res.status(200).json({
      success: true,

      message: result.reused
        ? "Payment already verified and booking confirmed"
        : "Payment verified and booking confirmed successfully",

      data: result,
    });
  } catch (error) {
    return next(error);
  }
};

// --------------------------------------------
// EXPORTS
// --------------------------------------------

module.exports = {
  createPaymentOrder,
  verifyPayment,
};
