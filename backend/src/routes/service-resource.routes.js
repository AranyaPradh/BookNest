
const express = require("express");

const {
  authenticate,
} = require("../middlewares/auth.middleware");

const {
  authorize,
} = require("../middlewares/role.middleware");

const {
  getMyServiceResources,
  saveMyServiceResources,
} = require("../controllers/service-resource.controller");

const router = express.Router();

router.use(authenticate);
router.use(authorize("provider"));

router.get(
  "/:serviceId/resources",
  getMyServiceResources
);

router.put(
  "/:serviceId/resources",
  saveMyServiceResources
);

module.exports = router;
