
"use strict";

const {
  receiveWebhookEvent,
} = require("../services/payment-webhook.service");

// ---------------------------------------------
// RAZORPAY WEBHOOK CONTROLLER
// POST /api/v1/payments/webhook
// ---------------------------------------------

const handleRazorpayWebhook = async (
  req,
  res,
  next
) => {
  try {
    // Razorpay sends these headers.
    const signature =
      req.headers["x-razorpay-signature"];

    const eventId =
      req.headers["x-razorpay-event-id"];

    // Signature verification requires
    // the original, unmodified raw body.
    if (!Buffer.isBuffer(req.body)) {
      return res.status(400).json({
        success: false,
        message: "Raw webhook body is required",
      });
    }

    if (!signature || !eventId) {
      return res.status(400).json({
        success: false,
        message:
          "Missing Razorpay webhook headers",
      });
    }

    // Verify the signature and persist
    // the verified event to MySQL.
    const result = await receiveWebhookEvent({
      rawBody: req.body,
      signature,
      eventId,
    });

    // Acknowledge receipt after successful
    // database persistence.
    //
    // This does NOT mean that the payment
    // or booking has been updated yet.

    return res.status(200).json({
      success: true,

      message: result.duplicate
        ? "Webhook event already received"
        : "Webhook event received successfully",

      data: result,
    });
  } catch (error) {
    return next(error);
  }
};

module.exports = {
  handleRazorpayWebhook,
};
