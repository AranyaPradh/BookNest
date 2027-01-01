const { test, after } = require("node:test");
const assert = require("node:assert/strict");

// Tests use model stubs and never connect to a database.
Object.assign(process.env, {
  NODE_ENV: "test",
  DB_HOST: "127.0.0.1",
  DB_NAME: "booknest_test",
  DB_USER: "test",
  DB_PASSWORD: "",
  JWT_ACCESS_SECRET: "auth-test-secret-not-for-production",
  FRONTEND_ORIGIN: "http://localhost:5173"
});

const app = require("../src/app");
const { closeQueues } = require("../src/config/redis");
after(closeQueues);
const User = require("../src/models/user.model");
const sequelize = require("../src/config/db");
const { registerUser } = require("../src/services/auth.service");
const { registerSchema } = require("../src/validators/auth.validator");
const { UniqueConstraintError } = require("sequelize");
const bcrypt = require("bcryptjs");
const { execFileSync } = require("node:child_process");
const path = require("node:path");

const input = { name: "Test User", email: "test@example.com", password: "password123" };

test("invalid environment fails without revealing secrets; production config exists", () => {
  const output = execFileSync(process.execPath, ["-e", `
    try { require('./src/config/env'); process.exitCode = 1; }
    catch (error) { process.stdout.write(error.message); }
  `], {
    cwd: path.resolve(__dirname, ".."),
    env: { ...process.env, DB_PORT: "invalid", DB_PASSWORD: "private-test-secret" },
    encoding: "utf8"
  });
  assert.match(output, /DB_PORT/);
  assert.ok(!output.includes("private-test-secret"));
  assert.equal(require("../src/config/config").production.dialect, "mysql");
});

test("SIGTERM stops HTTP and closes the database connection", () => {
  const output = execFileSync(process.execPath, ["-e", `
    const assert = require('node:assert/strict');
    const database = require('./src/config/db');
    const appPath = require.resolve('./src/app');
    let stopped = false;
    database.authenticate = async () => {};
    database.close = async () => { assert.ok(stopped); console.log('database closed'); };
    require.cache[appPath] = { exports: { listen() {
      setImmediate(() => process.emit('SIGTERM'));
      return { on() {}, close(callback) { stopped = true; callback(); } };
    } } };
    require('./server');
  `], {
    cwd: path.resolve(__dirname, ".."), env: process.env, encoding: "utf8", timeout: 5000
  });
  assert.match(output, /database closed/);
});

test("registration validation rejects missing bodies and oversized UTF-8 passwords", () => {
  for (const body of [undefined, null, {}, { ...input, password: "\u{1F600}".repeat(20) }]) {
    assert.ok(registerSchema.validate(body).error);
  }
  const result = registerSchema.validate({ ...input, email: " TEST@example.com " });
  assert.equal(result.error, undefined);
  assert.equal(result.value.email, "test@example.com");
});

test("registration hashes passwords and returns only public fields", async (t) => {
  t.mock.method(User, "findOne", async () => null);
  t.mock.method(User, "create", async (values) => {
    assert.notEqual(values.password_hash, input.password);
    assert.equal(await bcrypt.compare(input.password, values.password_hash), true);
    assert.equal(values.role, "customer");
    return { id: 1, ...values };
  });
  assert.deepEqual(await registerUser(input), {
    id: 1, name: input.name, email: input.email, role: "customer"
  });
});

test("existing and concurrent duplicate registrations return conflicts", async (t) => {
  const lookup = t.mock.method(User, "findOne", async () => ({ id: 1 }));
  await assert.rejects(registerUser(input), { statusCode: 409 });
  lookup.mock.mockImplementation(async () => null);
  t.mock.method(User, "create", async () => { throw new UniqueConstraintError(); });
  await assert.rejects(registerUser(input), { statusCode: 409 });
});

test("HTTP validation, JSON errors, readiness, and rate limiting", async (t) => {
  const lookup = t.mock.method(User, "findOne", async () => ({ id: 1 }));
  const database = t.mock.method(sequelize, "authenticate", async () => {});
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  t.after(() => new Promise((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
  }));

  const base = `http://127.0.0.1:${server.address().port}`;
  const post = (body) => fetch(`${base}/api/v1/auth/register`, {
    method: "POST",
    headers: body === undefined ? {} : { "Content-Type": "application/json" },
    body
  });

  for (const body of [undefined, "{}", JSON.stringify({ ...input, password: "\u{1F600}".repeat(20) })]) {
    const response = await post(body);
    assert.equal(response.status, 400);
    assert.equal((await response.json()).success, false);
  }
  assert.equal(lookup.mock.calls.length, 0);

  let response = await post("{");
  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), { success: false, message: "Invalid JSON body" });

  response = await post(JSON.stringify({ ...input, password: "x".repeat(110000) }));
  assert.equal(response.status, 413);
  assert.equal((await response.json()).message, "Request body too large");

  response = await post(JSON.stringify(input));
  assert.equal(response.status, 409);
  assert.equal((await response.json()).message, "Email already registered");

  lookup.mock.mockImplementation(async () => { throw new Error("private database details"); });
  t.mock.method(console, "error", () => {});
  response = await post(JSON.stringify(input));
  assert.equal(response.status, 500);
  assert.equal((await response.json()).message, "Internal server error");

  response = await fetch(`${base}/api/v1/ready`);
  assert.equal(response.status, 200);
  await response.json();
  database.mock.mockImplementation(async () => { throw new Error("offline"); });
  response = await fetch(`${base}/api/v1/ready`);
  assert.equal(response.status, 503);
  assert.equal((await response.json()).message, "Database unavailable");

  response = await fetch(`${base}/missing`);
  assert.equal(response.status, 404);
  assert.equal((await response.json()).message, "Route not found");

  for (let attempt = 0; attempt < 6; attempt++) {
    response = await post("{}");
    await response.json();
    assert.equal(response.status, attempt === 5 ? 429 : 400);
  }
  assert.ok(response.headers.get("retry-after"));
});
