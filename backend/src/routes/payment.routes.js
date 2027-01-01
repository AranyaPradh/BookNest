
const express = require("express");

const {
  authenticate,
} = require("../middlewares/auth.middleware");

const {
  authorize,
} = require("../middlewares/role.middleware");

const {
  createPaymentOrder,
  verifyPayment,
} = require("../controllers/payment.controller");

const router = express.Router();

// Only authenticated customers can
// create and verify payments.
router.use(authenticate);
router.use(authorize("customer"));

// Create Razorpay order for a booking
// POST /api/v1/payments/orders
router.post("/orders", createPaymentOrder);

// Verify Razorpay Checkout payment
// POST /api/v1/payments/verify
router.post("/verify", verifyPayment);

module.exports = router;
