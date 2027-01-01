
const express = require("express");

const {
  authenticate,
} = require("../middlewares/auth.middleware");

const {
  authorize,
} = require("../middlewares/role.middleware");

const {
  createBooking,
  getMyBookings,
  getBooking,
} = require("../controllers/booking.controller");

const router = express.Router();

// --------------------------------------------
// AUTHENTICATION AND AUTHORIZATION
// --------------------------------------------

// Only authenticated customers can access
// these booking endpoints.
router.use(authenticate);
router.use(authorize("customer"));

// --------------------------------------------
// BOOKING ROUTES
// --------------------------------------------

// Create booking from an active temporary hold
// POST /api/v1/bookings
router.post("/", createBooking);

// Get logged-in customer's booking history
// GET /api/v1/bookings/my
router.get("/my", getMyBookings);

// Get a single booking by ID
// GET /api/v1/bookings/:id
router.get("/:id", getBooking);

// --------------------------------------------
// EXPORT ROUTER
// --------------------------------------------

module.exports = router;
