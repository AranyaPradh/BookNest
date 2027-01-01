
const express = require("express");

const {
  authenticate,
} = require("../middlewares/auth.middleware");

const {
  authorize,
} = require("../middlewares/role.middleware");

const {
  getMySlotSettings,
  saveMySlotSettings,
} = require("../controllers/slot-setting.controller");

const router = express.Router();

router.use(authenticate);
router.use(authorize("provider"));

router.get(
  "/:serviceId/slot-settings",
  getMySlotSettings
);

router.put(
  "/:serviceId/slot-settings",
  saveMySlotSettings
);

module.exports = router;
