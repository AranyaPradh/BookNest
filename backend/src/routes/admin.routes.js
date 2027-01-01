const express = require("express");
const { authenticate } = require("../middlewares/auth.middleware");
const { authorize } = require("../middlewares/role.middleware");
const { getProviders, approveApplication, rejectApplication, addAdministrator } = require("../controllers/admin.controller");
const { rateLimit } = require("express-rate-limit");

const router = express.Router();
router.use(authenticate, authorize("admin"));
router.use((req, res, next) => {
  res.set("Cache-Control", "no-store");
  next();
});

router.get("/providers", getProviders);
router.post("/admins", rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { success: false, message: "Too many administrator provisioning attempts. Try again later." }
}), addAdministrator);
router.patch("/providers/:id/approve", approveApplication);
router.patch("/providers/:id/reject", rejectApplication);

module.exports = router;
