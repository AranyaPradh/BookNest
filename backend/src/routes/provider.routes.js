const express = require("express");

const {
  submitApplication,
  getMyApplication
} = require("../controllers/provider.controller");

const {
  authenticate
} = require("../middlewares/auth.middleware");

const {
  authorize
} = require("../middlewares/role.middleware");

const router = express.Router();

// All provider application routes require login
router.use(authenticate);

// Customer applies to become a provider
router.post(
  "/apply",
  authorize("customer"),
  submitApplication
);

// View own provider application
router.get(
  "/me",
  getMyApplication
);

module.exports = router;