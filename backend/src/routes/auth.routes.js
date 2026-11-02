const express = require("express");
const { rateLimit } = require("express-rate-limit");
const { register, login, getProfile, refresh, logout, logoutAll } = require("../controllers/auth.controller");
const { authorize } = require("../middlewares/role.middleware");
const { authenticate } = require("../middlewares/auth.middleware");
const { protectSession } = require("../middlewares/session.middleware");
const router = express.Router();

const registerLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { success: false, message: "Too many registration attempts. Try again later." }
});

router.post("/register", registerLimiter, register);
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 30,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { success: false, message: "Too many login attempts. Try again later." }
});
const refreshLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 60,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { success: false, message: "Too many refresh attempts. Try again later." }
});

router.post("/login", protectSession, loginLimiter, login);
router.post("/refresh", protectSession, refreshLimiter, refresh);
router.post("/logout", protectSession, logout);
router.post("/logout-all", protectSession, authenticate, logoutAll);
router.get("/me", authenticate, authorize("customer", "provider", "admin"), getProfile);

module.exports = router;
