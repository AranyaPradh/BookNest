const { test } = require("node:test");
const assert = require("node:assert/strict");
const { Op, Transaction } = require("sequelize");

Object.assign(process.env, {
  NODE_ENV: "test", DB_HOST: "127.0.0.1", DB_NAME: "booknest_test",
  DB_USER: "test", DB_PASSWORD: "", JWT_ACCESS_SECRET: "slot-setting-test-secret-not-for-production",
});

const regeneration = { async regenerateService() { return { total: 1, queued: 1, failed: 0 }; } };
const regenerationPath = require.resolve("../src/services/slot-regeneration.service");
require.cache[regenerationPath] = {
  id: regenerationPath, filename: regenerationPath, loaded: true, exports: regeneration,
};

const sequelize = require("../src/config/db");
const Provider = require("../src/models/provider.model");
const Service = require("../src/models/service.model");
const Settings = require("../src/models/service-slot-setting.model");
const Booking = require("../src/models/booking.model");
const Hold = require("../src/models/slot-hold.model");
const { saveSlotSettings, getSlotSettings } = require("../src/services/slot-setting.service");
const { saveMySlotSettings } = require("../src/controllers/slot-setting.controller");

// Evaluate the actual Sequelize filters against reservation fixtures without a database.
const matches = (row, where) => Reflect.ownKeys(where).every((key) => {
  const value = where[key];
  if (key === Op.or) return value.some((condition) => matches(row, condition));
  if (value && typeof value === "object" && Op.gt in value) return row[key] > value[Op.gt];
  return row[key] === value;
});

test("capacity changes protect live reservations and share the provider lock with hold creation", async (t) => {
  const transaction = { LOCK: { UPDATE: "UPDATE" } };
  let settings, bookings, holds, locks, committed, updates, creates, waitForProvider;
  const reset = (type = "resource") => {
    settings = type === null ? null : { capacity_type: type };
    bookings = []; holds = []; locks = []; committed = false; updates = 0; creates = 0;
    waitForProvider = null;
  };
  const future = () => new Date(Date.now() + 3600000);
  const past = () => new Date(Date.now() - 3600000);
  const reservation = (values) => ({ service_id: "2", slot_end_at: future(), ...values });

  t.mock.method(sequelize, "transaction", async (options, callback) => {
    assert.equal(options.isolationLevel, Transaction.ISOLATION_LEVELS.READ_COMMITTED);
    const result = await callback(transaction);
    committed = true;
    return result;
  });
  t.mock.method(Provider, "findOne", async (options) => {
    assert.deepEqual(options.where, { owner_id: "1", status: "approved" });
    if (options.transaction) {
      assert.equal(options.transaction, transaction);
      assert.equal(options.lock, "UPDATE");
      locks.push("provider");
      if (waitForProvider) await waitForProvider;
    } else assert.equal(options.lock, undefined);
    return { id: "3" };
  });
  t.mock.method(Service, "findOne", async (options) => {
    assert.deepEqual(options.where, { id: "2", provider_id: "3" });
    if (options.transaction) {
      assert.equal(options.lock, "UPDATE");
      assert.deepEqual(locks, ["provider"]);
      locks.push("service");
    }
    return { id: "2", name: "Haircut", duration_minutes: 30, price: "800.00" };
  });
  t.mock.method(Settings, "findOne", async () => settings && ({ ...settings,
    async update(values, options) {
      assert.equal(options.transaction, transaction);
      updates++; Object.assign(settings, values);
    },
  }));
  t.mock.method(Settings, "create", async (values, options) => {
    assert.equal(options.transaction, transaction);
    creates++; settings = values; return values;
  });
  const bookingLookup = t.mock.method(Booking, "findOne", async ({ where, transaction: tx }) => {
    assert.equal(tx, transaction);
    assert.deepEqual(locks, ["provider", "service"]);
    return bookings.find((row) => matches(row, where)) || null;
  });
  t.mock.method(Hold, "findOne", async ({ where, transaction: tx }) => {
    assert.equal(tx, transaction);
    return holds.find((row) => matches(row, where)) || null;
  });
  const queued = t.mock.method(regeneration, "regenerateService", async (id) => {
    assert.equal(id, "2");
    assert.equal(committed, true, "Regeneration must happen after commit");
    return { total: 1, queued: 1, failed: 0 };
  });

  await t.test("both switch directions reject confirmed bookings, payable bookings, and active holds", async () => {
    for (const [from, to] of [["resource", "pooled"], ["pooled", "resource"]]) {
      for (const kind of ["confirmed", "pending_payment", "hold"]) {
        reset(from);
        if (kind === "hold") holds.push(reservation({ status: "active", expires_at: future() }));
        else bookings.push(reservation({ status: kind, payment_expires_at: future() }));
        const queueCalls = queued.mock.callCount();
        await assert.rejects(saveSlotSettings("1", "2", { capacity_type: to }), { statusCode: 409 });
        assert.equal(settings.capacity_type, from);
        assert.equal(updates, 0);
        assert.equal(committed, false);
        assert.equal(queued.mock.callCount(), queueCalls);
      }
    }
  });
  await t.test("elapsed reservations and reservations for another service do not prevent switching", async () => {
    reset();
    bookings = [
      reservation({ status: "confirmed", slot_end_at: past() }),
      reservation({ status: "pending_payment", payment_expires_at: past() }),
      ...["cancelled", "expired", "completed"].map((status) => reservation({ status })),
      reservation({ service_id: "other", status: "confirmed" }),
    ];
    holds = [
      reservation({ status: "active", expires_at: past() }),
      reservation({ status: "active", expires_at: future(), slot_end_at: past() }),
      ...["released", "expired", "consumed"].map((status) => reservation({ status, expires_at: future() })),
      reservation({ service_id: "other", status: "active", expires_at: future() }),
    ];
    await saveSlotSettings("1", "2", { capacity_type: "pooled" });
    assert.equal(settings.capacity_type, "pooled");
    assert.equal(updates, 1);
  });
  await t.test("unchanged capacity and initial setup preserve existing behavior", async () => {
    reset(); bookings.push(reservation({ status: "confirmed" }));
    const reads = bookingLookup.mock.callCount();
    await saveSlotSettings("1", "2", { capacity_type: "resource", slot_interval_minutes: 15 });
    assert.equal(bookingLookup.mock.callCount(), reads);
    assert.equal(settings.slot_interval_minutes, 15);
    reset(null);
    await saveSlotSettings("1", "2", { capacity_type: "pooled" });
    assert.equal(creates, 1);
    reset();
    await getSlotSettings("1", "2");
    assert.deepEqual(locks, [], "Read-only requests do not take update locks");
  });
  await t.test("a hold committed before the provider lock is acquired blocks the switch", async () => {
    reset();
    let releaseProvider;
    waitForProvider = new Promise((resolve) => { releaseProvider = resolve; });
    const saving = saveSlotSettings("1", "2", { capacity_type: "pooled" });
    holds.push(reservation({ status: "active", expires_at: future() }));
    releaseProvider();
    await assert.rejects(saving, { statusCode: 409 });
    assert.equal(updates, 0);
  });
  await t.test("controller forwards the conflict without returning a success response", async () => {
    reset(); bookings.push(reservation({ status: "confirmed" }));
    let forwarded;
    await saveMySlotSettings({ user: { id: "1" }, params: { serviceId: "2" },
      body: { capacity_type: "pooled" } }, {
      status() { assert.fail("A conflicting update must reach the error middleware"); },
    }, (error) => { forwarded = error; });
    assert.equal(forwarded.statusCode, 409);
  });
});
