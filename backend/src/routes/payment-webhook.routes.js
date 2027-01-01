
"use strict";

const express = require("express");

const {
  handleRazorpayWebhook,
} = require("../controllers/payment-webhook.controller");

const router = express.Router();

// POST /api/v1/payments/webhook
//
// Razorpay sends the webhook directly.
// No customer JWT authentication.
//
// IMPORTANT:
// This route must receive the original
// raw JSON bytes for HMAC verification.

router.post(
  "/",
  express.raw({
    type: "application/json",
    limit: "1mb",
  }),
  handleRazorpayWebhook
);

module.exports = router;
