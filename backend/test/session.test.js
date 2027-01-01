const { test, after } = require("node:test");
const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");

Object.assign(process.env, {
  NODE_ENV: "test",
  DB_HOST: "127.0.0.1",
  DB_NAME: "booknest_test",
  DB_USER: "test",
  DB_PASSWORD: "",
  JWT_ACCESS_SECRET: "session-test-secret-not-for-production",
  FRONTEND_ORIGIN: "http://localhost:5173",
  REFRESH_TOKEN_TTL_DAYS: "7"
});

const app = require("../src/app");
const { closeQueues } = require("../src/config/redis");
after(closeQueues);
const sequelize = require("../src/config/db");
const User = require("../src/models/user.model");
const RefreshSession = require("../src/models/refresh-session.model");
const { createLoginSession, refreshSession, logoutSession, logoutAllSessions } = require("../src/services/session.service");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");

test("refresh session lifecycle and HTTP cookie security", async (t) => {
  let rows = [];
  let failCreate = false;
  let queue = Promise.resolve();
  let commits = 0;
  const user = {
    id: "1", name: "Test User", email: "test@example.com", role: "customer", is_active: true,
    password_hash: await bcrypt.hash("password123", 4)
  };
  const matches = (row, where) => Object.entries(where).every(([key, value]) => row[key] === value);
  const instance = (row) => row && ({ ...row, async update(values, options) {
    assert.ok(options.transaction);
    Object.assign(row, values);
  } });

  // Serialize and roll back the model stubs like managed transactions; no database is contacted.
  t.mock.method(sequelize, "transaction", (callback) => {
    const operation = queue.then(async () => {
      const snapshot = structuredClone(rows);
      try {
        const result = await callback({ LOCK: { UPDATE: "UPDATE" } });
        commits++;
        return result;
      } catch (error) {
        rows = snapshot;
        throw error;
      }
    });
    queue = operation.catch(() => {});
    return operation;
  });
  t.mock.method(User, "findOne", async () => user);
  t.mock.method(User, "findByPk", async (id, options) => {
    if (options.transaction) assert.equal(options.lock, "UPDATE");
    return user;
  });
  t.mock.method(RefreshSession, "create", async (values, options) => {
    assert.ok(options.transaction);
    if (failCreate) throw new Error("database unavailable");
    const row = { id: String(rows.length + 1), revoked_at: null, ...values };
    rows.push(row);
    return instance(row);
  });
  t.mock.method(RefreshSession, "findOne", async ({ where }) => instance(rows.find((row) => matches(row, where))));
  t.mock.method(RefreshSession, "findByPk", async (id, options) => {
    assert.ok(options.transaction);
    assert.equal(options.lock, "UPDATE");
    return instance(rows.find((row) => row.id === id));
  });
  t.mock.method(RefreshSession, "update", async (values, options) => {
    assert.ok(options.transaction);
    for (const row of rows.filter((row) => matches(row, options.where))) Object.assign(row, values);
  });

  await t.test("login stores a hash; rotation preserves absolute expiry and uses current roles", async () => {
    const first = await createLoginSession(user.id);
    assert.match(first.refreshToken, /^[a-f0-9]{64}$/);
    assert.equal(rows[0].token_hash, createHash("sha256").update(first.refreshToken).digest("hex"));
    assert.ok(!JSON.stringify(rows).includes(first.refreshToken));
    user.role = "provider";
    const second = await refreshSession(first.refreshToken);
    assert.notEqual(first.refreshToken, second.refreshToken);
    assert.ok(rows[0].revoked_at);
    assert.equal(rows[0].family_id, rows[1].family_id);
    assert.equal(first.refreshExpiresAt.getTime(), second.refreshExpiresAt.getTime());
    assert.equal(jwt.verify(second.accessToken, process.env.JWT_ACCESS_SECRET).role, "provider");
    user.role = "customer";

    const previousCommits = commits;
    await assert.rejects(refreshSession(first.refreshToken), { statusCode: 401 });
    assert.equal(commits, previousCommits + 1, "reuse revocation must commit");
    assert.ok(rows[1].revoked_at);
    await assert.rejects(refreshSession(second.refreshToken), { statusCode: 401 });
  });

  await t.test("invalid, unknown, expired, and inactive sessions cannot refresh", async () => {
    for (const token of [undefined, "bad", "a".repeat(64)]) {
      await assert.rejects(refreshSession(token), { statusCode: 401 });
    }
    const expired = await createLoginSession(user.id);
    rows.at(-1).expires_at = new Date(Date.now() - 1000);
    await assert.rejects(refreshSession(expired.refreshToken), { statusCode: 401 });
    const inactive = await createLoginSession(user.id);
    user.is_active = false;
    await assert.rejects(refreshSession(inactive.refreshToken), { statusCode: 401 });
    assert.ok(rows.at(-1).revoked_at);
    user.is_active = true;
  });

  await t.test("failed rotation rolls back and concurrent reuse revokes the winner", async () => {
    const first = await createLoginSession(user.id);
    const rowId = rows.at(-1).id;
    failCreate = true;
    await assert.rejects(refreshSession(first.refreshToken), /database unavailable/);
    failCreate = false;
    assert.equal(rows.find((row) => row.id === rowId).revoked_at, null);
    const attempts = await Promise.allSettled([refreshSession(first.refreshToken), refreshSession(first.refreshToken)]);
    assert.equal(attempts.filter((result) => result.status === "fulfilled").length, 1);
    const winner = attempts.find((result) => result.status === "fulfilled").value;
    await assert.rejects(refreshSession(winner.refreshToken), { statusCode: 401 });
  });

  await t.test("logout revokes one family; logout-all revokes other devices", async () => {
    const first = await createLoginSession(user.id);
    const second = await createLoginSession(user.id);
    await logoutSession(first.refreshToken);
    await logoutSession(first.refreshToken);
    await logoutSession(undefined);
    await assert.rejects(refreshSession(first.refreshToken), { statusCode: 401 });
    const active = await refreshSession(second.refreshToken);
    await logoutAllSessions(user.id);
    await assert.rejects(refreshSession(active.refreshToken), { statusCode: 401 });
  });

  await t.test("HTTP login, refresh, CSRF, and logout use cookies without leaking tokens", async () => {
    const server = app.listen(0, "127.0.0.1");
    await new Promise((resolve) => server.once("listening", resolve));
    try {
      const post = (path, body, headers = {}) => fetch(`http://127.0.0.1:${server.address().port}/api/v1/auth${path}`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Requested-With": "XMLHttpRequest", ...headers },
        body: JSON.stringify(body)
      });
      const credentials = { email: user.email, password: "password123" };
      let response = await post("/login", credentials, { "X-Requested-With": "" });
      assert.equal(response.status, 403);
      await response.json();
      response = await post("/refresh", {}, { Origin: "https://untrusted.example" });
      assert.equal(response.status, 403);
      await response.json();
      response = await post("/login", { ...credentials, password: "wrong" });
      assert.equal(response.status, 401);
      assert.equal(response.headers.get("set-cookie"), null);
      await response.json();
      response = await post("/login", credentials, { Origin: process.env.FRONTEND_ORIGIN });
      assert.equal(response.status, 200);
      assert.equal(response.headers.get("cache-control"), "no-store");
      assert.equal(response.headers.get("access-control-allow-credentials"), "true");
      const login = await response.json();
      assert.equal(login.data.refreshToken, undefined);
      assert.equal(login.data.refreshExpiresAt, undefined);
      assert.equal(login.data.user.password_hash, undefined);
      const setCookie = response.headers.get("set-cookie");
      assert.match(setCookie, /HttpOnly/i);
      assert.match(setCookie, /SameSite=Lax/i);
      assert.match(setCookie, /Path=\/api\/v1\/auth/);
      const cookie = setCookie.split(";")[0];

      response = await post("/refresh", {}, { Cookie: cookie });
      assert.equal(response.status, 200);
      const rotatedCookie = response.headers.get("set-cookie").split(";")[0];
      assert.notEqual(rotatedCookie, cookie);
      await response.json();
      response = await post("/logout", {}, { Cookie: rotatedCookie });
      assert.equal(response.status, 200);
      assert.match(response.headers.get("set-cookie"), /Expires=Thu, 01 Jan 1970/i);
      await response.json();
      response = await post("/refresh", {}, { Cookie: rotatedCookie });
      assert.equal(response.status, 401);
      assert.match(response.headers.get("set-cookie"), /Expires=Thu, 01 Jan 1970/i);
      await response.json();

      response = await post("/logout-all", {}, { Authorization: `Bearer ${login.data.accessToken}` });
      assert.equal(response.status, 200);
      await response.json();
    } finally {
      await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    }
  });
});
