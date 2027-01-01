
const express = require("express");

const {
  addService,
  getServices,
  getService,
  editService,
  removeService,
} = require("../controllers/service.controller");

const {
  authenticate,
} = require("../middlewares/auth.middleware");

const {
  authorize,
} = require("../middlewares/role.middleware");

const router = express.Router();

// All routes require an authenticated provider
router.use(authenticate);
router.use(authorize("provider"));

// Service CRUD routes
router.post("/", addService);

router.get("/", getServices);

router.get("/:id", getService);

router.patch("/:id", editService);

router.delete("/:id", removeService);

module.exports = router;
