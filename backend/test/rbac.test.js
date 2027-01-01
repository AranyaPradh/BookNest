const { test, after } = require("node:test");
const assert = require("node:assert/strict");

Object.assign(process.env, {
  NODE_ENV: "test",
  DB_HOST: "127.0.0.1",
  DB_NAME: "booknest_test",
  DB_USER: "test",
  DB_PASSWORD: "",
  JWT_ACCESS_SECRET: "rbac-test-secret-not-for-production",
  FRONTEND_ORIGIN: "http://localhost:5173"
});

const express = require("express");
const jwt = require("jsonwebtoken");
const app = require("../src/app");
const { closeQueues } = require("../src/config/redis");
after(closeQueues);
const User = require("../src/models/user.model");
const { authenticate } = require("../src/middlewares/auth.middleware");
const { authorize } = require("../src/middlewares/role.middleware");
const errorHandler = require("../src/middlewares/error.middleware");
const { registerSchema } = require("../src/validators/auth.validator");

const sign = (payload = { sub: "1", role: "customer" }, options = {}) => jwt.sign(
  payload, process.env.JWT_ACCESS_SECRET, { algorithm: "HS256", expiresIn: "15m", ...options }
);

test("role policies reject empty or unsupported role configuration", () => {
  assert.throws(() => authorize(), TypeError);
  assert.throws(() => authorize("superadmin"), TypeError);
  assert.throws(() => authorize("admin", undefined), TypeError);
});

test("public registration rejects a requested privileged role", () => {
  assert.ok(registerSchema.validate({
    name: "Test User", email: "test@example.com", password: "password123", role: "admin"
  }).error);
});

test("RBAC enforces authentication, role policies, and current database roles", async (t) => {
  let user = { id: "1", name: "Test User", email: "test@example.com", role: "customer", is_active: true };
  const lookup = t.mock.method(User, "findByPk", async (id) => {
    assert.equal(id, "1");
    return user;
  });
  t.mock.method(console, "error", () => {});

  // Role-specific routes are fixtures; they are not exposed by the production app.
  const fixture = express();
  fixture.get("/admin", authenticate, authorize("admin"), (req, res) => res.json(req.user));
  fixture.get("/provider", authenticate, authorize("provider", "admin"), (req, res) => res.json(req.user));
  fixture.get("/customer", authenticate, authorize("customer"), (req, res) => res.json(req.user));
  fixture.get("/unauthenticated", authorize("admin"), (req, res) => res.sendStatus(200));
  fixture.use(app);
  fixture.use(errorHandler);
  const server = fixture.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  t.after(() => new Promise((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
  }));
  const request = async (route, token, expected) => {
    const response = await fetch(`http://127.0.0.1:${server.address().port}${route}`, {
      headers: token === undefined ? {} : { Authorization: `Bearer ${token}` }
    });
    const body = await response.json();
    assert.equal(response.status, expected, `${route}: ${JSON.stringify(body)}`);
    return body;
  };

  for (const token of [undefined, "invalid", sign(undefined, { expiresIn: -1 }),
    jwt.sign({ sub: "1" }, "incorrect-signing-secret", { expiresIn: "15m" }),
    sign(undefined, { algorithm: "HS384" }), sign({ role: "admin" }),
    sign({ sub: "invalid" }), sign({ sub: "9223372036854775808" }),
    jwt.sign({ sub: "1" }, process.env.JWT_ACCESS_SECRET)]) {
    await request("/admin", token, 401);
  }
  assert.equal(lookup.mock.calls.length, 0);
  await request("/unauthenticated", undefined, 401);

  const token = sign({ sub: "1", role: "admin" });
  for (const [role, statuses] of [
    ["customer", [403, 403, 200]],
    ["provider", [403, 200, 403]],
    ["admin", [200, 200, 403]]
  ]) {
    user.role = role;
    for (const [index, route] of ["/admin", "/provider", "/customer"].entries()) {
      await request(route, token, statuses[index]);
    }
    const profile = await request("/api/v1/auth/me", token, 200);
    assert.equal(profile.data.role, role);
    assert.equal(profile.data.password_hash, undefined);
  }

  user.role = "unrecognized";
  await request("/api/v1/auth/me", token, 403);
  user.is_active = false;
  await request("/admin", token, 401);
  user = null;
  await request("/admin", token, 401);

  lookup.mock.mockImplementation(async () => { throw new Error("private database error"); });
  const error = await request("/admin", token, 500);
  assert.equal(error.message, "Internal server error");
});
