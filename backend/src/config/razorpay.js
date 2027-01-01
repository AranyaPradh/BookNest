
require("dotenv").config();

const Razorpay = require("razorpay");

const keyId = process.env.RAZORPAY_KEY_ID;
const keySecret = process.env.RAZORPAY_KEY_SECRET;

if (!keyId || !keySecret) {
  throw new Error(
    "Razorpay API credentials are missing from .env"
  );
}

if (!keyId.startsWith("rzp_test_")) {
  throw new Error(
    "BookNest development requires a Razorpay Test Mode key"
  );
}

const razorpay = new Razorpay({
  key_id: keyId,
  key_secret: keySecret,
});

module.exports = razorpay;
