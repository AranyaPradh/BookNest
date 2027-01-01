
const express = require("express");

const {
  checkServiceAvailability,
} = require("../controllers/availability.controller");

const router = express.Router();

// Public read-only endpoint.
// No customer authentication required for browsing.
router.post("/check", checkServiceAvailability);

module.exports = router;
