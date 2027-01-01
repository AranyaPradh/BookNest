
const express = require("express");

const {
  authenticate,
} = require("../middlewares/auth.middleware");

const {
  authorize,
} = require("../middlewares/role.middleware");

const {
  createHold,
  getHold,
  releaseHold,
} = require("../controllers/slot-hold.controller");

const router = express.Router();

// Only authenticated customers can create,
// inspect, and release their own holds.
router.use(authenticate);
router.use(authorize("customer"));

router.post("/", createHold);
router.get("/:id", getHold);
router.delete("/:id", releaseHold);

module.exports = router;
