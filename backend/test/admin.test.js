const { test, after } = require("node:test");
const assert = require("node:assert/strict");

Object.assign(process.env, {
  NODE_ENV: "test", DB_HOST: "127.0.0.1", DB_NAME: "booknest_test", DB_USER: "test", DB_PASSWORD: "",
  JWT_ACCESS_SECRET: "admin-test-secret-not-for-production", FRONTEND_ORIGIN: "http://localhost:5173"
});

const app = require("../src/app");
const { closeQueues } = require("../src/config/redis");
after(closeQueues);
const sequelize = require("../src/config/db");
const User = require("../src/models/user.model");
const Provider = require("../src/models/provider.model");
const { approveProvider, rejectProvider } = require("../src/services/admin.service");
const { providerIdSchema } = require("../src/validators/admin.validator");
const jwt = require("jsonwebtoken");

test("provider IDs preserve BIGINT precision and reject invalid values", () => {
  for (const id of ["0", "-1", "1.5", "1e2", "abc", "9223372036854775808"]) {
    assert.ok(providerIdSchema.validate({ id }).error);
  }
  const result = providerIdSchema.validate({ id: "9223372036854775807" });
  assert.equal(result.error, undefined);
  assert.equal(result.value.id, "9223372036854775807");
});

test("approval and rejection enforce pending status and atomic changes", async (t) => {
  const transaction = { LOCK: { UPDATE: "UPDATE" } };
  let missing = false;
  let failUpdate = false;
  const owner = { id: "2", role: "customer", is_active: true, async update(values, options) {
    assert.equal(options.transaction, transaction);
    Object.assign(this, values);
  } };
  const provider = { id: "1", owner_id: "2", status: "pending", async update(values, options) {
    assert.equal(options.transaction, transaction);
    if (failUpdate) throw new Error("simulated database failure");
    Object.assign(this, values);
  } };
  t.mock.method(sequelize, "transaction", async (callback) => {
    const previousRole = owner.role;
    const previousStatus = provider.status;
    try { return await callback(transaction); }
    catch (error) { owner.role = previousRole; provider.status = previousStatus; throw error; }
  });
  t.mock.method(Provider, "findByPk", async (id, options) => {
    assert.equal(options.transaction, transaction);
    assert.equal(options.lock, "UPDATE");
    return missing ? null : provider;
  });
  const ownerLookup = t.mock.method(User, "findByPk", async (id, options) => {
    assert.equal(id, provider.owner_id);
    assert.equal(options.transaction, transaction);
    assert.equal(options.lock, "UPDATE");
    return owner;
  });

  await approveProvider("1");
  assert.equal(provider.status, "approved");
  assert.equal(owner.role, "provider");
  await assert.rejects(approveProvider("1"), { statusCode: 409 });
  await assert.rejects(rejectProvider("1"), { statusCode: 409 });
  provider.status = "pending";
  owner.role = "customer";
  const lookups = ownerLookup.mock.calls.length;
  await rejectProvider("1");
  assert.equal(provider.status, "rejected");
  assert.equal(owner.role, "customer");
  assert.equal(ownerLookup.mock.calls.length, lookups);
  await assert.rejects(approveProvider("1"), { statusCode: 409 });

  provider.status = "suspended";
  await assert.rejects(rejectProvider("1"), { statusCode: 409 });
  missing = true;
  await assert.rejects(approveProvider("1"), { statusCode: 404 });
  missing = false;
  provider.status = "pending";
  owner.is_active = false;
  await assert.rejects(approveProvider("1"), { statusCode: 409 });
  owner.is_active = true;
  owner.role = "admin";
  await assert.rejects(approveProvider("1"), { statusCode: 409 });
  assert.equal(owner.role, "admin");
  owner.role = "customer";
  failUpdate = true;
  await assert.rejects(approveProvider("1"), /simulated database failure/);
  assert.equal(owner.role, "customer");
  assert.equal(provider.status, "pending");
});

test("admin endpoints enforce access control, validation, and pagination", async (t) => {
  const principal = { id: "1", role: "admin", is_active: true, name: "Test Admin", email: "admin@example.com" };
  t.mock.method(User, "findByPk", async () => principal);
  const listing = t.mock.method(Provider, "findAndCountAll", async (options) => {
    assert.deepEqual(options.where, { status: "pending" });
    assert.equal(options.limit, 5);
    assert.equal(options.offset, 5);
    assert.deepEqual(options.order, [["createdAt", "DESC"], ["id", "DESC"]]);
    return { count: 7, rows: [{ id: "3", status: "pending" }] };
  });
  t.mock.method(Provider, "findByPk", async () => null);
  t.mock.method(sequelize, "transaction", async (callback) => callback({ LOCK: { UPDATE: "UPDATE" } }));
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  t.after(() => new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve())));
  const token = jwt.sign({ sub: "1", role: "admin" }, process.env.JWT_ACCESS_SECRET, { expiresIn: "15m" });
  const request = async (method, path, expected, auth = true, body) => {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/v1/admin/providers${path}`, {
      method,
      headers: { "Content-Type": "application/json", ...(auth ? { Authorization: `Bearer ${token}` } : {}) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) })
    });
    const result = await response.json();
    assert.equal(response.status, expected, JSON.stringify(result));
    return result;
  };

  for (const [method, path] of [["GET", ""], ["PATCH", "/1/approve"], ["PATCH", "/1/reject"]]) {
    await request(method, path, 401, false);
    for (const role of ["customer", "provider"]) {
      principal.role = role;
      await request(method, path, 403);
    }
  }
  assert.equal(listing.mock.calls.length, 0);
  principal.role = "admin";
  for (const query of ["?page=0", "?limit=101", "?status=invalid", "?owner_id=2"]) {
    await request("GET", query, 400);
  }
  for (const action of ["approve", "reject"]) {
    await request("PATCH", `/invalid/${action}`, 400);
    await request("PATCH", `/1/${action}`, 400, true, { status: "approved" });
    await request("PATCH", `/1/${action}`, 404);
  }
  const result = await request("GET", "?status=pending&page=2&limit=5", 200);
  assert.deepEqual(result.data.pagination, { page: 2, limit: 5, total: 7, totalPages: 2 });
  assert.equal(result.data.providers[0].status, "pending");
});
