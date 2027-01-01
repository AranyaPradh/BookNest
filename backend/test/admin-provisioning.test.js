const { test } = require("node:test");
const assert = require("node:assert/strict");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const { Transaction } = require("sequelize");

Object.assign(process.env, {
  NODE_ENV: "test", DB_HOST: "127.0.0.1", DB_NAME: "booknest_test", DB_USER: "test", DB_PASSWORD: "",
  JWT_ACCESS_SECRET: "admin-provisioning-test-secret-not-for-production", FRONTEND_ORIGIN: "http://localhost:5173"
});
for (const file of ["slot.queue", "hold.queue", "booking-expiration.queue"]) {
  const filename = require.resolve(`../src/queues/${file}`);
  require.cache[filename] = { id: filename, filename, loaded: true, exports: {} };
}
const gatewayPath = require.resolve("../src/config/razorpay");
require.cache[gatewayPath] = { id: gatewayPath, filename: gatewayPath, loaded: true, exports: {} };

const app = require("../src/app");
const sequelize = require("../src/config/db");
const User = require("../src/models/user.model");
const Provider = require("../src/models/provider.model");
const RefreshSession = require("../src/models/refresh-session.model");
const AdminRoleGrant = require("../src/models/admin-role-grant.model");
const { grantAdminRole, bootstrapAdmin } = require("../src/services/admin.service");
const { applyProvider } = require("../src/services/provider.service");
const { adminGrantSchema } = require("../src/validators/admin.validator");

test("administrator provisioning enforces authorization, atomic audit, session reset, and provider separation", async (t) => {
  const actorPassword = "AdminCurrent@123";
  const targetPassword = "StaffCurrent@123";
  const actorHash = await bcrypt.hash(actorPassword, 4);
  const targetHash = await bcrypt.hash(targetPassword, 4);
  let state, failAudit, gate, notifyGrant;
  let queue = Promise.resolve();
  let lockOrder = [];
  const reset = () => {
    state = {
      users: [
        { id: "1", name: "Admin", email: "admin@example.com", role: "admin", is_active: true, password_hash: actorHash },
        { id: "2", name: "Staff", email: "staff@example.com", role: "customer", is_active: true, password_hash: targetHash },
        { id: "3", name: "Provider", email: "provider@example.com", role: "provider", is_active: true, password_hash: targetHash }
      ],
      providers: [], grants: [], sessions: [{ user_id: "2", revoked_at: null }]
    };
    failAudit = false; gate = null; notifyGrant = null; lockOrder = [];
  };
  const instance = (row) => row && ({ ...row, async update(values, options) {
    assert.ok(options.transaction); Object.assign(row, values); Object.assign(this, values);
  } });
  t.mock.method(console, "error", () => {});
  t.mock.method(sequelize, "transaction", (options, callback) => {
    if (typeof options === "function") callback = options;
    else assert.ok([Transaction.ISOLATION_LEVELS.READ_COMMITTED, Transaction.ISOLATION_LEVELS.SERIALIZABLE].includes(options.isolationLevel));
    const operation = queue.then(async () => {
      const snapshot = structuredClone(state);
      try { return await callback({ LOCK: { UPDATE: "UPDATE" } }); }
      catch (error) { state = snapshot; throw error; }
    });
    queue = operation.catch(() => {});
    return operation;
  });
  t.mock.method(User, "findByPk", async (id, options) => {
    if (options?.transaction) { assert.equal(options.lock, "UPDATE"); lockOrder.push(String(id)); }
    return instance(state.users.find((user) => user.id === String(id)));
  });
  t.mock.method(User, "findOne", async ({ where }) => instance(state.users.find((user) =>
    Object.entries(where).every(([key, value]) => user[key] === value))));
  t.mock.method(User, "create", async (values, options) => {
    assert.ok(options.transaction);
    const row = { id: String(state.users.length + 1), ...values };
    state.users.push(row); return instance(row);
  });
  t.mock.method(Provider, "findOne", async (options) => {
    assert.ok(options.transaction);
    if (options.attributes && gate) { notifyGrant(); await gate; }
    return state.providers.find((provider) => String(provider.owner_id) === String(options.where.owner_id)) || null;
  });
  t.mock.method(Provider, "create", async (values, options) => {
    assert.ok(options.transaction); const row = { id: "4", ...values }; state.providers.push(row); return row;
  });
  t.mock.method(RefreshSession, "update", async (values, options) => {
    assert.ok(options.transaction);
    for (const row of state.sessions) if (row.user_id === options.where.user_id && row.revoked_at === null) Object.assign(row, values);
  });
  t.mock.method(RefreshSession, "create", async (values, options) => {
    assert.ok(options.transaction); state.sessions.push({ revoked_at: null, ...values });
  });
  t.mock.method(AdminRoleGrant, "create", async (values, options) => {
    assert.ok(options.transaction);
    if (failAudit) throw new Error("Audit database failure");
    state.grants.push({ ...values }); return values;
  });

  const payload = { email: "staff@example.com", current_password: actorPassword };
  const token = (id, role) => jwt.sign({ sub: id, role }, process.env.JWT_ACCESS_SECRET, { expiresIn: "15m" });
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  t.after(() => new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve())));
  const request = async (path, body, accessToken, method = "POST", headers = {}) => {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/v1${path}`, {
      method, headers: { "Content-Type": "application/json", ...headers,
        ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) })
    });
    return { status: response.status, body: await response.json() };
  };

  await t.test("public and non-admin callers cannot grant administrator access", async () => {
    reset();
    assert.equal((await request("/admin/admins", payload)).status, 401);
    for (const [id, role] of [["2", "customer"], ["3", "provider"]]) {
      assert.equal((await request("/admin/admins", payload, token(id, role))).status, 403);
    }
    assert.equal(state.users[1].role, "customer");
    assert.equal(state.grants.length, 0);
  });
  await t.test("request validation and password confirmation reject incorrect inputs", async () => {
    reset();
    for (const body of [{}, { email: "staff@example.com" }, { ...payload, email: "bad" }, { ...payload, role: "admin" }]) {
      assert.equal((await request("/admin/admins", body, token("1", "admin"))).status, 400);
    }
    assert.ok(adminGrantSchema.validate({ ...payload, current_password: "a".repeat(73) }).error);
    assert.equal((await request("/admin/admins", { ...payload, current_password: "incorrect" }, token("1", "admin"))).status, 401);
    assert.equal(state.grants.length, 0);
  });
  await t.test("missing, inactive, provider, already-admin, and provider-applicant targets are rejected", async () => {
    reset();
    await assert.rejects(grantAdminRole("1", { ...payload, email: "missing@example.com" }), { statusCode: 404 });
    for (const role of ["provider", "admin"]) {
      reset(); state.users[1].role = role;
      await assert.rejects(grantAdminRole("1", payload), { statusCode: 409 });
    }
    reset(); state.users[1].is_active = false;
    await assert.rejects(grantAdminRole("1", payload), { statusCode: 409 });
    for (const status of ["pending", "approved", "rejected", "suspended"]) {
      reset(); state.providers.push({ owner_id: "2", status });
      await assert.rejects(grantAdminRole("1", payload), { statusCode: 409 });
    }
  });
  await t.test("successful grants are audited and require a fresh admin login", async () => {
    reset();
    const oldToken = token("2", "customer");
    const result = await request("/admin/admins", payload, token("1", "admin"));
    assert.equal(result.status, 200);
    assert.deepEqual(result.body.data, { id: "2", name: "Staff", email: "staff@example.com", role: "admin" });
    assert.deepEqual(lockOrder, ["1", "2"]);
    assert.deepEqual(state.grants, [{ admin_user_id: "2", granted_by: "1" }]);
    assert.ok(state.sessions[0].revoked_at);
    assert.equal((await request("/auth/me", undefined, oldToken, "GET")).status, 401);
    const login = await request("/auth/login", { email: payload.email, password: targetPassword }, undefined, "POST", {
      "X-Requested-With": "XMLHttpRequest"
    });
    assert.equal(login.status, 200);
    assert.equal(jwt.verify(login.body.data.accessToken, process.env.JWT_ACCESS_SECRET).role, "admin");
    assert.equal((await request("/auth/me", undefined, login.body.data.accessToken, "GET")).status, 200);
    await assert.rejects(grantAdminRole("1", payload), { statusCode: 409 });
    assert.equal(state.grants.length, 1);
  });
  await t.test("audit failures roll back the role change and session revocation", async () => {
    reset(); failAudit = true;
    await assert.rejects(grantAdminRole("1", payload), /Audit database failure/);
    assert.equal(state.users[1].role, "customer");
    assert.equal(state.sessions[0].revoked_at, null);
    assert.deepEqual(state.grants, []);
  });
  await t.test("concurrent grants produce one role change and one audit record", async () => {
    reset();
    const results = await Promise.allSettled([grantAdminRole("1", payload), grantAdminRole("1", payload)]);
    assert.equal(results.filter((result) => result.status === "fulfilled").length, 1);
    assert.equal(results.find((result) => result.status === "rejected").reason.statusCode, 409);
    assert.equal(state.grants.length, 1);
  });
  await t.test("provider applications and administrator promotion cannot both succeed", async () => {
    reset();
    let release;
    gate = new Promise((resolve) => { release = resolve; });
    const entered = new Promise((resolve) => { notifyGrant = resolve; });
    const grant = grantAdminRole("1", payload);
    await entered;
    const application = applyProvider("2", { business_name: "Test Salon", phone: "+919876543210", address: "Test Street", timezone: "Asia/Kolkata" });
    release();
    await grant;
    await assert.rejects(application, { statusCode: 403 });
    assert.equal(state.providers.length, 0);
    reset();
    await applyProvider("2", { business_name: "Test Salon", phone: "+919876543210", address: "Test Street", timezone: "Asia/Kolkata" });
    await assert.rejects(grantAdminRole("1", payload), { statusCode: 409 });
    assert.equal(state.users[1].role, "customer");
  });
  await t.test("bootstrap is restricted to a new installation and is audited atomically", async () => {
    reset();
    const input = { name: "First Admin", email: "first@example.com", password: "FirstAdmin@123" };
    await assert.rejects(bootstrapAdmin(input), { statusCode: 409 });
    state.users = []; state.grants = []; state.sessions = [];
    const result = await bootstrapAdmin(input);
    assert.equal(result.role, "admin");
    assert.equal(await bcrypt.compare(input.password, state.users[0].password_hash), true);
    assert.equal(bcrypt.getRounds(state.users[0].password_hash), 12);
    assert.deepEqual(state.grants, [{ admin_user_id: "1", granted_by: null }]);
    await assert.rejects(bootstrapAdmin({ ...input, email: "another@example.com" }), { statusCode: 409 });
    reset(); state.users = []; failAudit = true;
    await assert.rejects(bootstrapAdmin(input), /Audit database failure/);
    assert.deepEqual(state.users, []);
  });
});
