const {
  registerSchema,
  loginSchema
} = require("../validators/auth.validator");

const {
  registerUser,
  loginUser
} = require("../services/auth.service");
const { refreshSession, logoutSession, logoutAllSessions } = require("../services/session.service");
const env = require("../config/env");

const cookieOptions = {
  httpOnly: true,
  secure: env.NODE_ENV === "production",
  sameSite: env.NODE_ENV === "production" ? "none" : "lax",
  path: "/api/v1/auth"
};

const sendSession = (res, result, message) => {
  const { refreshToken, refreshExpiresAt, ...data } = result;
  res.cookie("refresh_token", refreshToken, { ...cookieOptions, expires: refreshExpiresAt });
  return res.set("Cache-Control", "no-store").status(200).json({ success: true, message, data });
};

const register = async (req, res, next) => {
  try {
    const { error, value } = registerSchema.validate(req.body, {
      abortEarly: false
    });

    if (error) {
      return res.status(400).json({
        success: false,
        message: "Validation failed",
        errors: error.details.map((item) => item.message)
      });
    }

    const user = await registerUser(value);

    return res.status(201).json({
      success: true,
      message: "User registered successfully",
      data: user
    });

  } catch (error) {
    next(error);
  }
};

const login = async (req, res, next) => {
  try {
    // Validate request body
    const { error, value } = loginSchema.validate(
      req.body ?? {},
      { abortEarly: false }
    );

    if (error) {
      return res.status(400).json({
        success: false,
        message: "Validation failed",
        errors: error.details.map((item) => item.message)
      });
    }

    // Call login service
    const result = await loginUser(value);

    return sendSession(res, result, "Login successful");

  } catch (error) {
    next(error);
  }
};

const getProfile = async (req, res) => {
  return res.status(200).json({
    success: true,
    message: "Profile fetched successfully",
    data: req.user
  });
};

const refresh = async (req, res, next) => {
  try {
    return sendSession(res, await refreshSession(req.cookies.refresh_token), "Token refreshed successfully");
  } catch (error) {
    if (error.statusCode === 401) res.clearCookie("refresh_token", cookieOptions);
    next(error);
  }
};

const logout = async (req, res, next) => {
  try {
    await logoutSession(req.cookies.refresh_token);
    res.clearCookie("refresh_token", cookieOptions);
    return res.set("Cache-Control", "no-store").status(200).json({ success: true, message: "Logged out successfully" });
  } catch (error) {
    next(error);
  }
};

const logoutAll = async (req, res, next) => {
  try {
    await logoutAllSessions(req.user.id);
    res.clearCookie("refresh_token", cookieOptions);
    return res.set("Cache-Control", "no-store").status(200).json({ success: true, message: "Logged out from all devices" });
  } catch (error) {
    next(error);
  }
};

module.exports = { register, login, getProfile, refresh, logout, logoutAll };
