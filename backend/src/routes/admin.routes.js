const express = require("express");
const { authenticate } = require("../middlewares/auth.middleware");
const { authorize } = require("../middlewares/role.middleware");
const { getProviders, approveApplication, rejectApplication } = require("../controllers/admin.controller");

const router = express.Router();
router.use(authenticate, authorize("admin"));
router.use((req, res, next) => {
  res.set("Cache-Control", "no-store");
  next();
});

router.get("/providers", getProviders);
router.patch("/providers/:id/approve", approveApplication);
router.patch("/providers/:id/reject", rejectApplication);

module.exports = router;
