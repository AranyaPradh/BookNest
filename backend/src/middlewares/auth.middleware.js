const jwt = require("jsonwebtoken");
const User = require("../models/user.model");

const authenticate = async (req, res, next) => {
  if (!process.env.JWT_ACCESS_SECRET) {
    return next(new Error("JWT secret is not configured"));
  }

  const authHeader = req.headers.authorization;

  const bearer = typeof authHeader === "string" && /^Bearer\s+(\S+)$/i.exec(authHeader);
  if (!bearer) {
    return res.status(401).json({
      success: false,
      message: "Authentication required"
    });
  }

  const token = bearer[1];

  let decoded;

  try {
    decoded = jwt.verify(
      token,
      process.env.JWT_ACCESS_SECRET,
      { algorithms: ["HS256"] }
    );
    if (
      typeof decoded !== "object" || decoded === null ||
      typeof decoded.sub !== "string" || !/^[1-9]\d{0,18}$/.test(decoded.sub) ||
      BigInt(decoded.sub) > 9223372036854775807n ||
      !Number.isInteger(decoded.exp)
    ) {
      throw new Error("Invalid access token claims");
    }
  } catch (error) {
    return res.status(401).json({
      success: false,
      message: "Invalid or expired token"
    });
  }

  try {
    const user = await User.findByPk(decoded.sub, {
      attributes: ["id", "name", "email", "role", "is_active"]
    });

    if (!user || !user.is_active) {
      return res.status(401).json({
        success: false,
        message: "Account not found or inactive"
      });
    }

    // A pre-promotion customer token must not acquire administrator privileges.
    if (user.role === "admin" && decoded.role !== "admin") {
      return res.status(401).json({ success: false, message: "Sign in again to access your administrator account" });
    }

    req.user = {
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role
    };

    next();
  } catch (error) {
    return next(error);
  }
};

module.exports = { authenticate };
