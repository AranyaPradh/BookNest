const env = require("../config/env");

// The custom header prevents form-based CSRF; browser origins must also match.
const protectSession = (req, res, next) => {
  res.set("Cache-Control", "no-store");
  if (
    req.get("X-Requested-With") !== "XMLHttpRequest" ||
    (req.get("Origin") && req.get("Origin") !== env.FRONTEND_ORIGIN)
  ) {
    return res.status(403).json({ success: false, message: "Request origin not allowed" });
  }
  next();
};

module.exports = { protectSession };
