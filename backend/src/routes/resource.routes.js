
const express = require("express");

const {
  authenticate,
} = require("../middlewares/auth.middleware");

const {
  authorize,
} = require("../middlewares/role.middleware");

const {
  createResource,
  getResources,
  getResourceById,
  updateResource,
  deactivateResource,
} = require("../controllers/resource.controller");

const router = express.Router();

router.use(authenticate);
router.use(authorize("provider"));

router.post("/", createResource);
router.get("/", getResources);
router.get("/:id", getResourceById);
router.patch("/:id", updateResource);
router.delete("/:id", deactivateResource);

module.exports = router;
