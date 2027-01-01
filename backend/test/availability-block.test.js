const { test } = require("node:test");
const assert = require("node:assert/strict");
const { DateTime } = require("luxon");

Object.assign(process.env, {
  NODE_ENV: "test", DB_HOST: "127.0.0.1", DB_NAME: "booknest_test", DB_USER: "test",
  DB_PASSWORD: "", JWT_ACCESS_SECRET: "availability-block-test-secret-not-for-production",
});
const queuePath = require.resolve("../src/queues/hold.queue");
require.cache[queuePath] = { id: queuePath, filename: queuePath, loaded: true, exports: {} };

const { isSlotBlocked } = require("../src/services/availability-block-check.service");
const { createAvailabilityBlockSchema } = require("../src/validators/availability-block.validator");
const sequelize = require("../src/config/db");
const Service = require("../src/models/service.model");
const Provider = require("../src/models/provider.model");
const Settings = require("../src/models/service-slot-setting.model");
const WorkingHour = require("../src/models/provider-working-hour.model");
const Block = require("../src/models/provider-availability-block.model");
const Slot = require("../src/models/generated-slot.model");
const Booking = require("../src/models/booking.model");
const Hold = require("../src/models/slot-hold.model");
const { generateServiceSlots } = require("../src/services/slot-generation.service");
const { checkAvailability } = require("../src/services/availability.service");
const { createHold } = require("../src/services/slot-hold.service");

const DAY = "2026-12-11";
const block = (values = {}) => ({ block_date: DAY, start_time: "10:29:59", end_time: "10:30:01",
  service_id: null, resource_id: null, ...values });
const blocked = (blocks, startMinute, endMinute, options = {}) => isSlotBlocked({
  blocks, slotDate: DAY, startMinute, endMinute, serviceId: "2", resourceIds: [],
  capacityType: "pooled", ...options,
});

test("accepted block times preserve seconds and half-open boundaries", () => {
  const blockDate = DateTime.now().setZone("Asia/Kolkata").plus({ days: 1 }).toISODate();
  for (const [start, end] of [["10:30", "11:00"], ["10:30:15", "10:30:16"]]) {
    assert.equal(createAvailabilityBlockSchema.validate({ block_date: blockDate,
      start_time: start, end_time: end }).error, undefined);
  }
  for (const [start, end] of [["10:30:16", "10:30:15"], ["10:30:60", "11:00:00"]]) {
    assert.ok(createAvailabilityBlockSchema.validate({ block_date: blockDate,
      start_time: start, end_time: end }).error);
  }
  assert.equal(blocked([block()], 600, 630), true, "The final second overlaps the preceding slot");
  assert.equal(blocked([block()], 630, 660), true, "The first second overlaps the following slot");
  assert.equal(blocked([block({ start_time: "10:30:00", end_time: "10:30:01" })], 600, 630), false);
  assert.equal(blocked([block({ start_time: "10:29:59", end_time: "10:30:00" })], 630, 660), false);
  assert.equal(blocked([block({ start_time: "10:30:01", end_time: "10:30:02" })], 630, 660), true);
  assert.equal(blocked([block({ start_time: "10:30", end_time: "11:00" })], 660, 690), false);
  assert.equal(blocked([block({ start_time: "23:59:58", end_time: "23:59:59" })], 1410, 1440), true);
  assert.equal(blocked([block({ start_time: null, end_time: null })], 600, 630), true);
  assert.equal(blocked([block({ block_date: "2026-12-12" })], 600, 630), false);
  assert.throws(() => blocked([block({ start_time: "10:30:60" })], 630, 660), /Invalid block time/);
});

test("second-precision blocks preserve service and resource scopes", () => {
  assert.equal(blocked([block({ service_id: "2" })], 630, 660), true);
  assert.equal(blocked([block({ service_id: "other" })], 630, 660), false);
  const resourceBlock = block({ resource_id: "3" });
  assert.equal(blocked([resourceBlock], 630, 660), false, "Pooled capacity ignores individual resources");
  assert.equal(blocked([resourceBlock], 630, 660, { capacityType: "resource", resourceIds: ["3"] }), true);
  assert.equal(blocked([resourceBlock], 630, 660, { capacityType: "resource", resourceIds: ["3", "4"] }), false);
});

test("generation, live availability, and hold validation consistently apply saved second-precision blocks", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-12-10T00:00:00Z") });
  const transaction = { LOCK: { UPDATE: "UPDATE" } };
  t.mock.method(sequelize, "transaction", async (options, callback) => (callback || options)(transaction));
  const service = { id: "2", provider_id: "1", name: "Haircut", duration_minutes: 30, is_active: true,
    async reload() { return this; } };
  t.mock.method(Service, "findByPk", async () => service);
  t.mock.method(Provider, "findByPk", async () => ({ id: "1", status: "approved" }));
  t.mock.method(Settings, "findOne", async () => ({ capacity_type: "pooled", default_capacity: 1,
    booking_window_days: 7, slot_interval_minutes: 30, min_advance_minutes: 0, is_booking_enabled: true }));
  t.mock.method(WorkingHour, "findAll", async () => [{ day_of_week: 5, start_time: "10:00:00", end_time: "12:00:00" }]);
  t.mock.method(Block, "findAll", async () => [block()]);
  t.mock.method(Slot, "destroy", async () => 0);
  let generated;
  t.mock.method(Slot, "bulkCreate", async (values) => { generated = values; });
  assert.equal((await generateServiceSlots("2")).generated_count, 2);
  const localStart = (slot) => DateTime.fromJSDate(slot.start_at, { zone: "Asia/Kolkata" }).toFormat("HH:mm");
  assert.deepEqual(generated.map(localStart), ["11:00", "11:30"]);

  // Stale candidates must still be filtered by live availability and hold validation.
  const candidates = ["10:00", "10:30", "11:00", "11:30"].map((time) => {
    const start = DateTime.fromISO(`${DAY}T${time}`, { zone: "Asia/Kolkata" });
    return { slot_date: DAY, start_at: start.toJSDate(), end_at: start.plus({ minutes: 30 }).toJSDate() };
  });
  t.mock.method(Slot, "findAll", async () => candidates);
  t.mock.method(Slot, "findOne", async ({ where }) => candidates.find((slot) => slot.start_at.getTime() === where.start_at.getTime()));
  t.mock.method(Booking, "findAll", async () => []);
  t.mock.method(Hold, "findAll", async () => []);
  const create = t.mock.method(Hold, "create", async () => assert.fail("Blocked slots must not create holds"));
  const result = await checkAvailability({ service_id: "2", start_date: DAY, end_date: DAY, quantity: 1 });
  assert.deepEqual(result.dates[0].slots.map((slot) => slot.is_available), [false, false, true, true]);
  for (const slot of candidates.slice(0, 2)) {
    await assert.rejects(createHold("3", { service_id: "2", start_at: slot.start_at.toISOString() }), {
      statusCode: 409, message: "Appointment is blocked by provider",
    });
  }
  assert.equal(create.mock.callCount(), 0);
});
