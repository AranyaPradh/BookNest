
const express = require("express");

const {
  getMyWorkingHours,
  saveMyWorkingHours,
} = require("../controllers/working-hours.controller");

const {
  authenticate,
} = require("../middlewares/auth.middleware");

const {
  authorize,
} = require("../middlewares/role.middleware");

const router = express.Router();

// Authenticate every request
router.use(authenticate);

// Only providers can access these endpoints
router.use(authorize("provider"));

// Get weekly working hours
router.get("/", getMyWorkingHours);

// Save or replace weekly working hours
router.put("/", saveMyWorkingHours);

module.exports = router;
