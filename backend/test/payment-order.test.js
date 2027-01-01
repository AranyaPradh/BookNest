const { test } = require("node:test");
const assert = require("node:assert/strict");
const { Transaction } = require("sequelize");

Object.assign(process.env, {
  NODE_ENV: "test", DB_HOST: "127.0.0.1", DB_NAME: "booknest_test", DB_USER: "test",
  DB_PASSWORD: "", JWT_ACCESS_SECRET: "payment-order-test-secret-not-for-production",
});
const gateway = { orders: { async create() {}, async all() {} } };
const filename = require.resolve("../src/config/razorpay");
require.cache[filename] = { id: filename, filename, loaded: true, exports: gateway };

const sequelize = require("../src/config/db");
const Provider = require("../src/models/provider.model");
const Booking = require("../src/models/booking.model");
const Payment = require("../src/models/payment.model");
const { createPaymentOrder } = require("../src/services/payment.service");

test("payment order creation uses short transactions and durable recovery without duplicate gateway creates", async (t) => {
  let state, remoteOrders, providerStatus, inTransaction, failPersist;
  let transactionQueue = Promise.resolve();
  const reset = () => {
    state = { payment: null, booking: { id: "1", customer_id: "2", provider_id: "3",
      booking_reference: "BN-test", total_amount: "800.00", currency: "INR", status: "pending_payment",
      payment_expires_at: new Date(Date.now() + 600000), slot_start_at: new Date(Date.now() + 3600000) } };
    remoteOrders = []; providerStatus = "approved"; inTransaction = false; failPersist = false;
  };
  const instance = (row) => row && ({ ...row, async update(values, { transaction }) {
    assert.ok(inTransaction && transaction);
    if (failPersist) throw new Error("Database write failed");
    Object.assign(row, values); Object.assign(this, values);
  } });
  t.mock.method(sequelize, "transaction", (options, callback) => {
    assert.equal(options.isolationLevel, Transaction.ISOLATION_LEVELS.READ_COMMITTED);
    const operation = transactionQueue.then(async () => {
      const snapshot = structuredClone(state);
      inTransaction = true;
      try { return await callback({ LOCK: { UPDATE: "UPDATE" } }); }
      catch (error) { state = snapshot; throw error; }
      finally { inTransaction = false; }
    });
    transactionQueue = operation.catch(() => {});
    return operation;
  });
  let locks;
  t.mock.method(Provider, "findByPk", async (id, options) => {
    assert.equal(options.lock, "UPDATE"); locks = ["provider"];
    return { id, status: providerStatus };
  });
  t.mock.method(Booking, "findOne", async (options) => {
    if (options.lock) { assert.deepEqual(locks, ["provider"]); locks.push("booking"); }
    return instance(state.booking);
  });
  t.mock.method(Payment, "findOne", async (options) => {
    assert.equal(options.lock, "UPDATE");
    assert.deepEqual(locks, ["provider", "booking"]);
    return instance(state.payment);
  });
  t.mock.method(Payment, "create", async (values, { transaction }) => {
    assert.ok(inTransaction && transaction);
    assert.equal(state.payment, null, "Only one attempt may be reserved");
    state.payment = { id: "4", ...values };
    return instance(state.payment);
  });
  const makeOrder = () => {
    assert.equal(inTransaction, false, "No gateway call may run inside a transaction");
    assert.equal(state.payment.status, "creating", "The attempt must be committed before the gateway request");
    const order = { id: "order_test123", receipt: "BN-test", amount: 80000, currency: "INR", status: "created" };
    remoteOrders.push(order);
    return order;
  };
  const create = t.mock.method(gateway.orders, "create", async () => makeOrder());
  const lookup = t.mock.method(gateway.orders, "all", async (options) => {
    assert.equal(inTransaction, false);
    assert.deepEqual(options, { receipt: "BN-test", count: 100 });
    return { items: remoteOrders };
  });

  await t.test("concurrent requests reserve once; subsequent requests reuse the order", async () => {
    reset();
    let notifyStarted, releaseRequest;
    const started = new Promise((resolve) => { notifyStarted = resolve; });
    const released = new Promise((resolve) => { releaseRequest = resolve; });
    create.mock.mockImplementationOnce(async () => {
      assert.equal(inTransaction, false); notifyStarted();
      await released;
      return makeOrder();
    });
    const before = create.mock.callCount();
    const first = createPaymentOrder("2", "1");
    await started;
    await assert.rejects(createPaymentOrder("2", "1"), { statusCode: 409 });
    releaseRequest();
    const result = await first;
    assert.equal(result.reused, false);
    assert.equal(result.razorpay_order_id, "order_test123");
    assert.equal(create.mock.callCount(), before + 1);
    assert.equal((await createPaymentOrder("2", "1")).reused, true);
    assert.equal(create.mock.callCount(), before + 1);
  });
  await t.test("a timeout after remote creation recovers the same order by receipt", async () => {
    reset();
    create.mock.mockImplementationOnce(async () => { makeOrder(); throw new Error("Timeout"); });
    const before = create.mock.callCount();
    await assert.rejects(createPaymentOrder("2", "1"), { statusCode: 502 });
    assert.equal(state.payment.status, "creating");
    assert.equal(state.payment.razorpay_order_id, null);
    assert.equal((await createPaymentOrder("2", "1")).razorpay_order_id, remoteOrders[0].id);
    assert.equal(create.mock.callCount(), before + 1);
    assert.equal(state.payment.status, "created");
  });
  await t.test("unknown outcomes and multiple matching orders never trigger another create", async () => {
    reset();
    create.mock.mockImplementationOnce(async () => { throw new Error("Connection lost"); });
    const before = create.mock.callCount();
    await assert.rejects(createPaymentOrder("2", "1"), { statusCode: 502 });
    await assert.rejects(createPaymentOrder("2", "1"), { statusCode: 409 });
    remoteOrders = [
      { id: "order_one", receipt: "BN-test" }, { id: "order_two", receipt: "BN-test" },
    ];
    await assert.rejects(createPaymentOrder("2", "1"), { statusCode: 409 });
    assert.equal(create.mock.callCount(), before + 1);
    assert.equal(state.payment.status, "creating");
  });
  await t.test("a database failure after gateway success is recoverable", async () => {
    reset();
    create.mock.mockImplementationOnce(async () => { const order = makeOrder(); failPersist = true; return order; });
    const before = create.mock.callCount();
    await assert.rejects(createPaymentOrder("2", "1"), /Database write failed/);
    assert.equal(state.payment.status, "creating");
    assert.equal(state.payment.razorpay_order_id, null);
    failPersist = false;
    assert.equal((await createPaymentOrder("2", "1")).razorpay_order_id, "order_test123");
    assert.equal(create.mock.callCount(), before + 1);
  });
  await t.test("expiry and suspension during the gateway call persist the order but block checkout", async () => {
    for (const change of ["expired", "suspended"]) {
      reset();
      create.mock.mockImplementationOnce(async () => {
        const order = makeOrder();
        if (change === "expired") state.booking.payment_expires_at = new Date(Date.now() - 1);
        else providerStatus = "suspended";
        return order;
      });
      await assert.rejects(createPaymentOrder("2", "1"), { statusCode: 409 });
      assert.equal(state.payment.razorpay_order_id, "order_test123");
      assert.equal(state.payment.status, "created");
    }
  });
  await t.test("an unresolved order can be linked after expiry without reopening checkout", async () => {
    reset();
    create.mock.mockImplementationOnce(async () => { makeOrder(); throw new Error("Timeout"); });
    await assert.rejects(createPaymentOrder("2", "1"), { statusCode: 502 });
    state.booking.status = "expired";
    const before = create.mock.callCount();
    await assert.rejects(createPaymentOrder("2", "1"), { statusCode: 409 });
    assert.equal(state.payment.razorpay_order_id, "order_test123");
    assert.equal(state.booking.status, "expired");
    assert.equal(create.mock.callCount(), before);
  });
  await t.test("mismatched gateway responses leave an unresolved attempt instead of enabling checkout", async () => {
    reset();
    create.mock.mockImplementationOnce(async () => ({ ...makeOrder(), amount: 1 }));
    await assert.rejects(createPaymentOrder("2", "1"), { statusCode: 502 });
    assert.equal(state.payment.status, "creating");
    assert.equal(state.payment.razorpay_order_id, null);
    assert.equal((await createPaymentOrder("2", "1")).amount, 80000);
  });
  await t.test("already paid recovered orders are persisted for reconciliation without checkout", async () => {
    reset();
    create.mock.mockImplementationOnce(async () => { const order = makeOrder(); order.status = "paid"; throw new Error("Timeout"); });
    await assert.rejects(createPaymentOrder("2", "1"), { statusCode: 502 });
    await assert.rejects(createPaymentOrder("2", "1"), { statusCode: 409 });
    assert.equal(state.payment.razorpay_order_id, "order_test123");
    await assert.rejects(createPaymentOrder("2", "1"), { statusCode: 409 });
    assert.ok(lookup.mock.callCount() > 0);
  });
});
