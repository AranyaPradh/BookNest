const { test } = require("node:test");
const assert = require("node:assert/strict");
const { createHmac } = require("node:crypto");
const { Op, Transaction } = require("sequelize");

Object.assign(process.env, {
  NODE_ENV: "test", DB_HOST: "127.0.0.1", DB_NAME: "booknest_test", DB_USER: "test",
  DB_PASSWORD: "", JWT_ACCESS_SECRET: "booking-deadline-test-secret-not-for-production",
  RAZORPAY_KEY_SECRET: "checkout-test-secret",
});

const queue = {
  async onSchedule() {},
  scheduleBookingExpiration(...args) { return queue.onSchedule(...args); },
};
const gateway = { orders: { async create() {} }, payments: { async fetch() {} } };
for (const [file, exports] of [
  ["../src/queues/booking-expiration.queue", queue], ["../src/config/razorpay", gateway],
  ["../src/queues/hold.queue", {}],
]) {
  const filename = require.resolve(file);
  require.cache[filename] = { id: filename, filename, loaded: true, exports };
}

const sequelize = require("../src/config/db");
const Booking = require("../src/models/booking.model");
const BookingResource = require("../src/models/booking-resource.model");
const Hold = require("../src/models/slot-hold.model");
const HoldResource = require("../src/models/slot-hold-resource.model");
const Provider = require("../src/models/provider.model");
const Service = require("../src/models/service.model");
const Payment = require("../src/models/payment.model");
const { getPaymentDeadline } = require("../src/utils/booking-deadline");
const { createBooking, getMyBookings } = require("../src/services/booking.service");
const { createPaymentOrder, verifyPayment } = require("../src/services/payment.service");
const { expireBooking, expireOverdueBookings } = require("../src/services/booking-expiration.service");
const { releaseHold, expireHold } = require("../src/services/slot-hold.service");

const NOW = Date.parse("2026-12-10T06:00:00Z");
const after = (minutes) => new Date(NOW + minutes * 60000);
const transaction = { LOCK: { UPDATE: "UPDATE" } };
const stubTransaction = (t) => t.mock.method(sequelize, "transaction", async (options, callback) => {
  assert.equal(options.isolationLevel, Transaction.ISOLATION_LEVELS.READ_COMMITTED);
  return callback(transaction);
});

test("booking history loads resource assignments once for the current page and preserves BIGINT IDs", async (t) => {
  const bookings = [
    { id: 8, capacity_type: "resource" },
    { id: "9", capacity_type: "pooled" },
    { id: "9007199254740993", capacity_type: "resource" },
  ];
  t.mock.method(Booking, "findAndCountAll", async (options) => {
    assert.deepEqual(options.where, { customer_id: "9", status: "pending_payment" });
    assert.equal(options.limit, 3);
    assert.equal(options.offset, 3);
    return { count: 7, rows: bookings.map((booking) => ({ ...booking, get() { return { ...booking }; } })) };
  });
  const lookup = t.mock.method(BookingResource, "findAll", async (options) => {
    assert.deepEqual(options.where.booking_id[Op.in], [8, "9", "9007199254740993"]);
    assert.deepEqual(options.attributes, ["booking_id", "resource_id"]);
    return [
      { booking_id: "8", resource_id: 3 },
      { booking_id: "9007199254740993", resource_id: "9007199254740995" },
      { booking_id: "9007199254740993", resource_id: 4 },
    ];
  });
  const result = await getMyBookings("9", { page: 2, limit: 3, status: "pending_payment" });
  assert.deepEqual(result.bookings.map((booking) => booking.resource_ids), [["3"], [], ["9007199254740995", "4"]]);
  assert.deepEqual(result.pagination, { page: 2, limit: 3, total: 7, total_pages: 3 });
  assert.equal(lookup.mock.callCount(), 1);
});

test("empty booking history skips the resource query", async (t) => {
  t.mock.method(Booking, "findAndCountAll", async () => ({ count: 0, rows: [] }));
  const lookup = t.mock.method(BookingResource, "findAll", async () => assert.fail("No bookings to load resources for"));
  const result = await getMyBookings("9", {});
  assert.deepEqual(result.bookings, []);
  assert.equal(result.pagination.total, 0);
  assert.equal(lookup.mock.callCount(), 0);
});

test("payment deadline is the earlier valid timestamp and fails closed on invalid data", () => {
  assert.equal(getPaymentDeadline({ payment_expires_at: after(10), slot_start_at: after(2) }), after(2).getTime());
  assert.equal(getPaymentDeadline({ payment_expires_at: after(10), slot_start_at: after(30) }), after(10).getTime());
  for (const bad of [null, undefined, "invalid"]) {
    assert.equal(getPaymentDeadline({ payment_expires_at: bad, slot_start_at: after(2) }), null);
    assert.equal(getPaymentDeadline({ payment_expires_at: after(2), slot_start_at: bad }), null);
  }
});

test("booking creation caps payment time at appointment start and schedules that deadline", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: NOW });
  stubTransaction(t);
  t.mock.method(console, "log", () => {});
  let start = after(2);
  let consumed = false;
  let committed = false;
  const hold = { id: "1", provider_id: "2", service_id: "3", customer_id: "4", quantity: 1,
    capacity_type: "pooled", status: "active", expires_at: after(5),
    get slot_start_at() { return start; }, slot_end_at: after(60),
    async update(values) { consumed = values.status === "consumed"; },
  };
  t.mock.method(Hold, "findOne", async () => hold);
  t.mock.method(Provider, "findByPk", async () => ({ id: "2", status: "approved" }));
  t.mock.method(Service, "findByPk", async () => ({ provider_id: "2", is_active: true, price: "800.00" }));
  t.mock.method(Booking, "findOne", async () => null);
  const allocation = t.mock.method(HoldResource, "findAll", async () => []);
  const create = t.mock.method(Booking, "create", async (values) => {
    committed = true;
    return { id: "5", ...values, get() { return { id: this.id, ...values }; } };
  });
  const schedule = t.mock.method(queue, "onSchedule", async (id, deadline) => {
    assert.equal(committed, true);
    assert.equal(consumed, true);
    assert.equal(id, "5");
    assert.equal(deadline.getTime(), Math.min(after(10).getTime(), start.getTime()));
  });

  const near = await createBooking("4", "1");
  assert.equal(near.booking.payment_expires_at.getTime(), after(2).getTime());
  start = after(30);
  const later = await createBooking("4", "1");
  assert.equal(later.booking.payment_expires_at.getTime(), after(10).getTime());
  assert.equal(schedule.mock.callCount(), 2);
  start = after(0);
  await assert.rejects(createBooking("4", "1"), { statusCode: 409 });
  assert.equal(create.mock.callCount(), 2);

  start = after(2);
  allocation.mock.mockImplementationOnce(async () => { t.mock.timers.setTime(after(2).getTime()); return []; });
  await assert.rejects(createBooking("4", "1"), { statusCode: 409 });
  assert.equal(create.mock.callCount(), 2, "Crossing the start time during validation must not create a booking");
});

test("payment orders and checkout verification enforce the start-time cutoff for existing bookings", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: NOW });
  stubTransaction(t);
  const booking = { id: "1", provider_id: "2", customer_id: "3", booking_reference: "BN-test",
    status: "pending_payment", total_amount: "800.00", currency: "INR",
    payment_expires_at: after(10), slot_start_at: after(0),
    async update(values) { Object.assign(this, values); },
  };
  const payment = { id: "4", booking_id: "1", razorpay_order_id: "order_test", amount: 80000,
    currency: "INR", status: "created", razorpay_payment_id: null,
    async update(values) { Object.assign(this, values); },
  };
  let existingPayment = payment;
  t.mock.method(Provider, "findByPk", async () => ({ id: "2", status: "approved" }));
  t.mock.method(Booking, "findOne", async () => booking);
  t.mock.method(Payment, "findOne", async () => existingPayment);
  const createPayment = t.mock.method(Payment, "create", async (values) => {
    Object.assign(payment, values); existingPayment = payment; return payment;
  });
  const createOrder = t.mock.method(gateway.orders, "create", async () => ({ id: "order_test", amount: 80000, currency: "INR", receipt: "BN-test" }));
  t.mock.method(gateway.payments, "fetch", async () => ({ id: "pay_test", order_id: "order_test",
    amount: 80000, currency: "INR", status: "captured", method: "card", created_at: NOW / 1000 }));

  await assert.rejects(createPaymentOrder("3", "1"), { statusCode: 409 });
  assert.equal(createOrder.mock.callCount(), 0);
  booking.slot_start_at = after(2);
  const order = await createPaymentOrder("3", "1");
  assert.equal(order.reused, true);
  assert.equal(order.payment_expires_at.getTime(), after(2).getTime());

  existingPayment = null;
  createOrder.mock.mockImplementationOnce(async () => {
    t.mock.timers.setTime(after(2).getTime());
    return { id: "order_test", amount: 80000, currency: "INR", receipt: "BN-test" };
  });
  await assert.rejects(createPaymentOrder("3", "1"), { statusCode: 409 });
  assert.equal(createPayment.mock.callCount(), 1, "A durable attempt is reserved before contacting Razorpay");
  assert.equal(payment.razorpay_order_id, "order_test", "An order returned after expiry remains linked for reconciliation");
  assert.equal(payment.status, "created");

  existingPayment = payment;
  const checkout = { booking_id: "1", razorpay_order_id: "order_test", razorpay_payment_id: "pay_test",
    razorpay_signature: createHmac("sha256", process.env.RAZORPAY_KEY_SECRET)
      .update("order_test|pay_test").digest("hex") };
  const late = await verifyPayment("3", checkout);
  assert.equal(late.status, "requires_reconciliation");
  assert.equal(booking.status, "pending_payment");
  assert.equal(payment.status, "captured", "Late captured payments remain recorded");

  booking.status = "confirmed";
  assert.equal((await verifyPayment("3", checkout)).status, "confirmed", "Previously confirmed bookings stay idempotent");
});

test("expiration sweep finds legacy bookings whose appointment starts before their stored payment deadline", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: NOW });
  stubTransaction(t);
  const booking = { id: "1", provider_id: "2", status: "pending_payment",
    payment_expires_at: after(10), slot_start_at: after(0),
    async update(values) { Object.assign(this, values); },
  };
  t.mock.method(Booking, "findByPk", async () => booking);
  t.mock.method(Provider, "findByPk", async (id, options) => {
    assert.equal(options.lock, "UPDATE"); return { id, status: "suspended" };
  });
  t.mock.method(Booking, "findAll", async ({ where }) => {
    assert.equal(where.status, "pending_payment");
    assert.equal(where.payment_expires_at[Op.ne], null);
    assert.equal(where[Op.or][0].payment_expires_at[Op.lte].getTime(), NOW);
    assert.equal(where[Op.or][1].slot_start_at[Op.lte].getTime(), NOW);
    return [{ id: "1" }];
  });
  assert.equal((await expireOverdueBookings()).expired, 1);
  assert.equal(booking.status, "expired");
  booking.status = "confirmed";
  assert.equal((await expireBooking("1")).status, "already_processed");
  booking.status = "pending_payment"; booking.slot_start_at = after(2);
  const result = await expireBooking("1");
  assert.equal(result.status, "not_due");
  assert.equal(Date.parse(result.payment_expires_at), after(2).getTime());
});

test("unapproved providers cannot convert holds or create or reuse payment orders", async (t) => {
  stubTransaction(t);
  let providerStatus;
  t.mock.method(Provider, "findByPk", async (id, options) => {
    assert.equal(options.lock, "UPDATE");
    return { id, status: providerStatus };
  });
  t.mock.method(Hold, "findOne", async () => ({ id: "1", provider_id: "2" }));
  t.mock.method(Booking, "findOne", async ({ where }) => where.hold_id
    ? null : { id: "3", provider_id: "2", customer_id: "4", status: "pending_payment" });
  const createBookingRow = t.mock.method(Booking, "create", async () => assert.fail("Booking must not be created"));
  t.mock.method(Payment, "findOne", async () => ({ status: "created", razorpay_order_id: "order_existing" }));
  const createOrder = t.mock.method(gateway.orders, "create", async () => assert.fail("Order must not be created"));

  for (const status of ["suspended", "pending", "rejected"]) {
    providerStatus = status;
    await assert.rejects(createBooking("4", "1"), { statusCode: 409, message: "Provider unavailable" });
    await assert.rejects(createPaymentOrder("4", "3"), { statusCode: 409, message: "Provider unavailable" });
  }
  assert.equal(createBookingRow.mock.callCount(), 0);
  assert.equal(createOrder.mock.callCount(), 0);
});

test("checkout records captured money after approval is lost and preserves confirmed replay", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: NOW });
  stubTransaction(t);
  let providerStatus = "approved";
  let statusAtCapture;
  const booking = { id: "1", provider_id: "2", customer_id: "3", status: "pending_payment",
    payment_expires_at: after(10), slot_start_at: after(30),
    async update() { assert.fail("Pending booking must not be confirmed"); },
  };
  const payment = { id: "4", amount: 80000, currency: "INR", razorpay_order_id: "order_test",
    status: "created", razorpay_payment_id: null,
    async update(values, options) {
      assert.equal(options.transaction, transaction);
      Object.assign(this, values);
    },
  };
  t.mock.method(Provider, "findByPk", async (id, options) => {
    assert.equal(options.lock, "UPDATE");
    assert.equal(providerStatus, statusAtCapture, "Approval must be checked after gateway verification under lock");
    return { id, status: providerStatus };
  });
  t.mock.method(Booking, "findOne", async () => booking);
  t.mock.method(Payment, "findOne", async () => payment);
  t.mock.method(gateway.payments, "fetch", async () => {
    providerStatus = statusAtCapture;
    return { id: "pay_test", order_id: "order_test", amount: 80000, currency: "INR", status: "captured" };
  });
  const payload = { booking_id: "1", razorpay_order_id: "order_test", razorpay_payment_id: "pay_test",
    razorpay_signature: createHmac("sha256", process.env.RAZORPAY_KEY_SECRET)
      .update("order_test|pay_test").digest("hex") };
  for (const status of ["suspended", "pending", "rejected"]) {
    providerStatus = "approved"; statusAtCapture = status;
    payment.status = "created"; payment.razorpay_payment_id = null;
    const result = await verifyPayment("3", payload);
    assert.equal(result.status, "requires_reconciliation");
    assert.match(result.reason, /no longer approved/);
    assert.equal(payment.status, "captured");
    assert.equal(payment.razorpay_payment_id, "pay_test");
    assert.equal(booking.status, "pending_payment");
  }
  booking.status = "confirmed";
  assert.equal((await verifyPayment("3", payload)).status, "confirmed");
});

test("suspended providers still allow hold release and expiration cleanup", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: NOW });
  stubTransaction(t);
  const hold = { id: "1", provider_id: "2", status: "active", expires_at: after(5),
    get() { return { id: this.id, status: this.status, expires_at: this.expires_at }; },
    async update(values) { Object.assign(this, values); },
  };
  t.mock.method(Provider, "findByPk", async (id, options) => {
    assert.equal(options.lock, "UPDATE"); return { id, status: "suspended" };
  });
  t.mock.method(Hold, "findOne", async () => hold);
  t.mock.method(Hold, "findByPk", async () => hold);
  assert.equal((await releaseHold("3", "1")).status, "released");
  hold.status = "active"; hold.expires_at = after(-1);
  assert.equal((await expireHold("1")).status, "expired");
});

test("free bookings confirm atomically without payments or expiration jobs", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: NOW });
  let state, price, capacityType, failAt;
  const reset = () => {
    state = { booking: null, resources: [], hold: {
      id: "1", customer_id: "2", provider_id: "3", service_id: "4", quantity: 1,
      status: "active", expires_at: after(5), slot_start_at: after(30), slot_end_at: after(60),
    } };
    failAt = null;
  };
  const instance = (row, kind) => row && ({ ...row,
    get() { return { ...row }; },
    async update(values, options) {
      assert.equal(options.transaction, transaction);
      if (failAt === kind) throw new Error("Simulated write failure");
      Object.assign(row, values); Object.assign(this, values);
    },
  });
  t.mock.method(sequelize, "transaction", async (options, callback) => {
    assert.equal(options.isolationLevel, Transaction.ISOLATION_LEVELS.READ_COMMITTED);
    const snapshot = structuredClone(state);
    try { return await callback(transaction); }
    catch (error) { state = snapshot; throw error; }
  });
  t.mock.method(Provider, "findByPk", async (id, options) => {
    assert.equal(options.lock, "UPDATE"); return { id, status: "approved" };
  });
  t.mock.method(Hold, "findOne", async () => {
    state.hold.capacity_type = capacityType;
    return instance(state.hold, "hold");
  });
  t.mock.method(Service, "findByPk", async () => ({ id: "4", provider_id: "3", is_active: true, price }));
  t.mock.method(Booking, "findOne", async () => instance(state.booking, "booking"));
  const create = t.mock.method(Booking, "create", async (values, options) => {
    assert.equal(options.transaction, transaction);
    state.booking = { id: "5", ...values };
    return instance(state.booking, "booking");
  });
  t.mock.method(HoldResource, "findAll", async () => capacityType === "resource" ? [{ resource_id: "6" }] : []);
  t.mock.method(BookingResource, "bulkCreate", async (values, options) => {
    assert.equal(options.transaction, transaction);
    if (failAt === "resources") throw new Error("Simulated write failure");
    state.resources.push(...values);
  });
  t.mock.method(BookingResource, "findAll", async () => state.resources);
  t.mock.method(Payment, "findOne", async () => null);
  t.mock.method(Payment, "create", async () => assert.fail("Free bookings must not create payment attempts"));
  t.mock.method(gateway.orders, "create", async () => assert.fail("Free bookings must not contact Razorpay"));
  const schedule = t.mock.method(queue, "onSchedule", async () => assert.fail("Confirmed free bookings must not expire for non-payment"));

  await t.test("pooled and resource bookings confirm at zero price and remain idempotent", async () => {
    for (const type of ["pooled", "resource"]) {
      for (const zero of [0, "0.00"]) {
        reset(); price = zero; capacityType = type;
        const result = await createBooking("2", "1");
        assert.equal(result.booking.status, "confirmed");
        assert.equal(result.booking.total_amount, "0.00");
        assert.equal(result.booking.payment_expires_at, null);
        assert.equal(state.hold.status, "consumed");
        assert.deepEqual(result.booking.resource_ids, type === "resource" ? ["6"] : []);
        const writes = create.mock.callCount();
        const repeat = await createBooking("2", "1");
        assert.equal(repeat.reused, true);
        assert.equal(repeat.booking.id, result.booking.id);
        assert.equal(create.mock.callCount(), writes);
        await assert.rejects(createPaymentOrder("2", "5"), { statusCode: 409 });
      }
    }
    assert.equal(schedule.mock.callCount(), 0);
  });
  await t.test("resource or hold failures roll back free confirmation and keep the hold usable", async () => {
    for (const failure of ["resources", "hold"]) {
      reset(); price = "0.00"; capacityType = "resource"; failAt = failure;
      await assert.rejects(createBooking("2", "1"), /Simulated write failure/);
      assert.equal(state.booking, null);
      assert.deepEqual(state.resources, []);
      assert.equal(state.hold.status, "active");
    }
    assert.equal(schedule.mock.callCount(), 0);
  });
});
