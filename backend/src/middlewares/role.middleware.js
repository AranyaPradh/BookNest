const authorize = (...allowedRoles) => {
  const validRoles = ["customer", "provider", "admin"];
  if (!allowedRoles.length || allowedRoles.some((role) => !validRoles.includes(role))) {
    throw new TypeError("authorize requires at least one supported role");
  }

  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({
        success: false,
        message: "Authentication required"
      });
    }

    if (!allowedRoles.includes(req.user.role)) {
      return res.status(403).json({
        success: false,
        message: "Access denied"
      });
    }

    next();
  };
};

module.exports = { authorize };
