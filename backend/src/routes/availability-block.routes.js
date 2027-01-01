
const express = require("express");

const {
  authenticate,
} = require("../middlewares/auth.middleware");

const {
  authorize,
} = require("../middlewares/role.middleware");

const {
  createAvailabilityBlock,
  getAvailabilityBlocks,
  deleteAvailabilityBlock,
} = require("../controllers/availability-block.controller");

const router = express.Router();

// Require a valid JWT
router.use(authenticate);

// Only provider accounts can access these APIs
router.use(authorize("provider"));

router.post("/", createAvailabilityBlock);

router.get("/", getAvailabilityBlocks);

router.delete("/:id", deleteAvailabilityBlock);

module.exports = router;
