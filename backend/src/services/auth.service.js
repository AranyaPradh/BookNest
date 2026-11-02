
const bcrypt = require("bcryptjs");
const { UniqueConstraintError } = require("sequelize");
const User = require("../models/user.model");
const { createLoginSession } = require("./session.service");

const registerUser = async ({ name, email, password }) => {
  // 1. Check if the email already exists
  const existingUser = await User.findOne({
    where: { email }
  });

  if (existingUser) {
    const error = new Error("Email already registered");
    error.statusCode = 409;
    throw error;
  }

  // 2. Hash the password
  const hashedPassword = await bcrypt.hash(password, 12);

  // 3. Create the customer
  try {
    const user = await User.create({
      name,
      email,
      password_hash: hashedPassword,
      role: "customer",
      is_active: true
    });

    // 4. Return customer details without password
    return {
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role
    };

  } catch (error) {
    // Handle duplicate emails during concurrent registration
    if (error instanceof UniqueConstraintError) {
      const conflict = new Error("Email already registered");
      conflict.statusCode = 409;
      throw conflict;
    }

    throw error;
  }
};

const loginUser = async ({ email, password }) => {
  // Find user by email
  const user = await User.findOne({
    where: { email }
  });

  // Check if user exists
  if (!user) {
    const error = new Error("Invalid email or password");
    error.statusCode = 401;
    throw error;
  }

  // Compare password with stored hash
  const isPasswordValid = await bcrypt.compare(
    password,
    user.password_hash
  );

  if (!isPasswordValid || !user.is_active) {
    const error = new Error("Invalid email or password");
    error.statusCode = 401;
    throw error;
  }

  return createLoginSession(user.id);
};

module.exports = { registerUser, loginUser };
