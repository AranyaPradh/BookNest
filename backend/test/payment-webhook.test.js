 const { test } = require("node:test");
const assert = require("node:assert/strict");
const { createHmac } = require("node:crypto");
const { UniqueConstraintError, Transaction, Op } = require("sequelize");

Object.assign(process.env, {
  NODE_ENV: "test", DB_HOST: "127.0.0.1", DB_NAME: "booknest_test",
  DB_USER: "test", DB_PASSWORD: "", JWT_ACCESS_SECRET: "webhook-test-secret-not-for-production",
  FRONTEND_ORIGIN: "http://localhost:5173", RAZORPAY_WEBHOOK_SECRET: "webhook-test-secret",
});

// These tests never contact Razorpay, Redis, or MySQL.
const gateway = { payments: { async fetch() { throw new Error("Unexpected gateway request"); } } };
const gatewayPath = require.resolve("../src/config/razorpay");
require.cache[gatewayPath] = { id: gatewayPath, filename: gatewayPath, loaded: true, exports: gateway };
for (const file of ["slot.queue", "hold.queue", "booking-expiration.queue"]) {
  const filename = require.resolve(`../src/queues/${file}`);
  require.cache[filename] = { id: filename, filename, loaded: true, exports: {} };
}

const app = require("../src/app");
const env = require("../src/config/env");
const sequelize = require("../src/config/db");
const Event = require("../src/models/payment-webhook-event.model");
const Booking = require("../src/models/booking.model");
const Payment = require("../src/models/payment.model");
const Provider = require("../src/models/provider.model");
const { receiveWebhookEvent } = require("../src/services/payment-webhook.service");
const { processWebhookEvent } = require("../src/services/payment-webhook.processor");
const { verifyPayment } = require("../src/services/payment.service");
const { startWorker } = require("../src/workers/payment-webhook.worker");

const payload = (event = "payment.captured") => ({
  event, payload: { payment: { entity: { id: "pay_test123", order_id: "order_test123" } } },
});
const signed = (body, eventId = "event_test123") => ({
  rawBody: Buffer.from(body), eventId,
  signature: createHmac("sha256", env.RAZORPAY_WEBHOOK_SECRET).update(body).digest("hex"),
});

test("webhook HTTP receipt verifies original bytes, bypasses customer auth, and persists before ACK", async (t) => {
  let saved;
  let fail = false;
  t.mock.method(console, "error", () => {});
  t.mock.method(Event, "create", async (values) => {
    if (fail) throw new Error("Database unavailable");
    if (saved) throw new UniqueConstraintError();
    saved = values;
    return values;
  });
  t.mock.method(Event, "findOne", async () => saved);
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  try {
    const body = JSON.stringify(payload(), null, 2) + "\n";
    const request = signed(body);
    const post = (content = body, signature = request.signature) => fetch(
      `http://127.0.0.1:${server.address().port}/api/v1/payments/webhook`, {
        method: "POST", body: content, headers: {
          "Content-Type": "application/json", "X-Razorpay-Signature": signature,
          "X-Razorpay-Event-Id": request.eventId,
        },
      });
    let response = await post();
    assert.equal(response.status, 200);
    assert.equal((await response.json()).data.duplicate, false);
    assert.equal(saved.status, "pending");
    assert.deepEqual(saved.payload, payload());
    response = await post();
    assert.equal(response.status, 200);
    assert.equal((await response.json()).data.duplicate, true);
    response = await post(JSON.stringify(payload()));
    assert.equal(response.status, 400, "Changing whitespace invalidates the signature");
    await response.json();
    response = await post(body, "bad");
    assert.equal(response.status, 400);
    await response.json();
    fail = true;
    response = await post();
    assert.equal(response.status, 500, "Storage errors must not be acknowledged");
    await response.json();
  } finally {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});

test("receipt rejects malformed signed events and stores unsupported events as ignored", async (t) => {
  const create = t.mock.method(Event, "create", async (values) => values);
  for (const body of ["{", "null", "{}", JSON.stringify({ event: "payment.captured" })]) {
    await assert.rejects(receiveWebhookEvent(signed(body)), { statusCode: 400 });
  }
  await assert.rejects(receiveWebhookEvent(signed(JSON.stringify(payload()), "x".repeat(121))), { statusCode: 400 });
  assert.equal(create.mock.callCount(), 0);
  await receiveWebhookEvent(signed(JSON.stringify(payload("payment.authorized"))));
  assert.equal(create.mock.calls[0].arguments[0].status, "ignored");
  await receiveWebhookEvent(signed(JSON.stringify(payload("order.paid"))));
  assert.equal(create.mock.calls[1].arguments[0].status, "pending");
  t.mock.property(env, "RAZORPAY_WEBHOOK_SECRET", undefined);
  await assert.rejects(receiveWebhookEvent({}), { statusCode: 503 });
});

test("settlement is atomic and idempotent, retries failures, and preserves released capacity and refunds", async (t) => {
  let event, booking, payment, gatewayPayment, providerStatus;
  let failEventUpdate = false;
  let queue = Promise.resolve();
  let locks = [];
  const reset = () => {
    providerStatus = "approved";
    event = { id: "1", event_id: "event_test123", event_type: "payment.captured",
      status: "pending", attempts: 0, payload: payload() };
    booking = { id: "2", provider_id: "3", customer_id: "4", status: "pending_payment",
      slot_start_at: new Date(Date.now() + 3600000),
      payment_expires_at: new Date(Date.now() + 600000) };
    payment = { id: "5", booking_id: "2", razorpay_order_id: "order_test123",
      razorpay_payment_id: null, amount: "80000", currency: "INR", status: "created" };
    gatewayPayment = { id: "pay_test123", order_id: "order_test123", amount: 80000,
      currency: "INR", status: "captured", method: "card", created_at: 1700000000 };
    locks = [];
  };
  const instance = (row, kind) => ({ ...row, async update(values, options) {
    assert.ok(options.transaction);
    if (kind === "event" && failEventUpdate) throw new Error("Event write failed");
    Object.assign(row, values);
    Object.assign(this, values);
  } });
  const checkLock = (kind, options) => {
    if (options?.lock) { assert.equal(options.lock, "UPDATE"); locks.push(kind); }
  };
  t.mock.method(sequelize, "transaction", (options, callback) => {
    assert.equal(options.isolationLevel, Transaction.ISOLATION_LEVELS.READ_COMMITTED);
    const operation = queue.then(async () => {
      const snapshot = structuredClone({ event, booking, payment });
      try { return await callback({ LOCK: { UPDATE: "UPDATE" } }); }
      catch (error) { ({ event, booking, payment } = snapshot); throw error; }
    });
    queue = operation.catch(() => {});
    return operation;
  });
  t.mock.method(Event, "findOne", async () => instance(event, "event"));
  t.mock.method(Event, "findByPk", async (id, options) => {
    checkLock("event", options); return instance(event, "event");
  });
  t.mock.method(Event, "update", async (values, { where }) => {
    if (where.status.includes(event.status)) {
      assert.equal(values.attempts.val, "attempts + 1");
      Object.assign(event, { ...values, attempts: event.attempts + 1 });
    }
  });
  t.mock.method(Provider, "findByPk", async (id, options) => {
    checkLock("provider", options); return { id, status: providerStatus };
  });
  t.mock.method(Booking, "findByPk", async (id, options) => {
    checkLock("booking", options); return instance(booking, "booking");
  });
  t.mock.method(Booking, "findOne", async ({ lock, ...options }) => {
    checkLock("booking", { lock, ...options }); return instance(booking, "booking");
  });
  t.mock.method(Payment, "findOne", async (options) => {
    checkLock("payment", options); return instance(payment, "payment");
  });
  t.mock.method(Payment, "findByPk", async (id, options) => {
    checkLock("payment", options); return instance(payment, "payment");
  });
  const fetchPayment = t.mock.method(gateway.payments, "fetch", async () => gatewayPayment);

  await t.test("confirms without browser verification and safely repeats delivery", async () => {
    reset();
    assert.equal((await processWebhookEvent(event.event_id)).status, "confirmed");
    assert.deepEqual(locks, ["provider", "booking", "payment", "event"]);
    assert.equal(payment.status, "captured");
    assert.equal(booking.status, "confirmed");
    assert.equal(event.status, "processed");
    const calls = fetchPayment.mock.callCount();
    assert.equal((await processWebhookEvent(event.event_id)).duplicate, true);
    assert.equal(fetchPayment.mock.callCount(), calls);
  });
  await t.test("concurrent workers and order.paid do not double-confirm", async () => {
    reset();
    const results = await Promise.all([processWebhookEvent(event.event_id), processWebhookEvent(event.event_id)]);
    assert.equal(results.filter((result) => result.status === "confirmed").length, 1);
    assert.equal(event.attempts, 1);
    event = { ...event, id: "6", event_id: "event_second", event_type: "order.paid", status: "pending" };
    assert.equal((await processWebhookEvent(event.event_id)).status, "already_confirmed");
  });
  await t.test("failed settlement rolls back and then retries", async () => {
    reset(); failEventUpdate = true;
    await assert.rejects(processWebhookEvent(event.event_id), /Event write failed/);
    assert.equal(booking.status, "pending_payment");
    assert.equal(payment.status, "created");
    assert.equal(event.status, "failed");
    assert.equal(event.attempts, 1);
    failEventUpdate = false;
    assert.equal((await processWebhookEvent(event.event_id)).status, "confirmed");
    assert.equal(event.attempts, 2);
  });
  await t.test("mismatched gateway amounts never confirm", async () => {
    reset(); gatewayPayment.amount = 1;
    await assert.rejects(processWebhookEvent(event.event_id), /verification failed/);
    assert.equal(payment.status, "created");
    assert.equal(booking.status, "pending_payment");
  });
  await t.test("gateway outages remain retryable without changing the booking", async () => {
    reset();
    fetchPayment.mock.mockImplementationOnce(async () => { throw new Error("Gateway unavailable"); });
    await assert.rejects(processWebhookEvent(event.event_id), /Gateway unavailable/);
    assert.equal(event.status, "failed");
    assert.equal(event.attempts, 1);
    assert.equal(payment.status, "created");
    assert.equal(booking.status, "pending_payment");
    assert.equal((await processWebhookEvent(event.event_id)).status, "confirmed");
  });
  await t.test("expired, cancelled, and elapsed pending bookings require reconciliation", async () => {
    for (const status of ["expired", "cancelled", "pending_payment"]) {
      reset(); booking.status = status; booking.payment_expires_at = new Date(Date.now() - 1000);
      assert.equal((await processWebhookEvent(event.event_id)).status, "requires_reconciliation");
      assert.equal(booking.status, status);
      assert.equal(payment.status, "captured");
      assert.match(event.last_error, /expired or non-payable/);
    }
  });
  await t.test("an appointment that has started cannot be confirmed despite a later payment deadline", async () => {
    reset(); booking.slot_start_at = new Date(Date.now() - 1000);
    assert.equal((await processWebhookEvent(event.event_id)).status, "requires_reconciliation");
    assert.equal(booking.status, "pending_payment");
    assert.equal(payment.status, "captured");
    assert.equal(event.status, "processed");
  });
  await t.test("loss of provider approval records captured money without confirming pending bookings", async () => {
    for (const status of ["suspended", "pending", "rejected"]) {
      reset(); providerStatus = status;
      assert.equal((await processWebhookEvent(event.event_id)).status, "requires_reconciliation");
      assert.equal(payment.status, "captured");
      assert.equal(booking.status, "pending_payment");
      assert.equal(event.status, "processed");
      assert.match(event.last_error, /no longer approved/);
    }
    reset(); providerStatus = "suspended"; booking.status = "confirmed";
    payment.status = "captured"; payment.razorpay_payment_id = gatewayPayment.id;
    assert.equal((await processWebhookEvent(event.event_id)).status, "already_confirmed");
  });
  await t.test("delayed capture cannot downgrade a refund or confirm a refunded payment", async () => {
    for (const status of ["refunded", "partially_refunded"]) {
      reset(); payment.status = status; payment.razorpay_payment_id = gatewayPayment.id;
      assert.equal((await processWebhookEvent(event.event_id)).status, "requires_reconciliation");
      assert.equal(payment.status, status);
      assert.equal(booking.status, "pending_payment");
    }
    reset(); gatewayPayment.status = "refunded";
    assert.equal((await processWebhookEvent(event.event_id)).status, "requires_reconciliation");
    assert.equal(payment.status, "refunded");
  });
  await t.test("browser verification and webhook can race safely", async () => {
    reset();
    const signature = createHmac("sha256", process.env.RAZORPAY_KEY_SECRET || "test-key-secret")
      .update(`${payment.razorpay_order_id}|${gatewayPayment.id}`).digest("hex");
    // The service reads this key only for checkout signatures.
    const previousSecret = process.env.RAZORPAY_KEY_SECRET;
    process.env.RAZORPAY_KEY_SECRET = previousSecret || "test-key-secret";
    try {
      const results = await Promise.all([
        verifyPayment(booking.customer_id, { booking_id: booking.id,
          razorpay_order_id: payment.razorpay_order_id,
          razorpay_payment_id: gatewayPayment.id, razorpay_signature: signature }),
        processWebhookEvent(event.event_id),
      ]);
      assert.ok(results.every((result) => ["confirmed", "already_confirmed"].includes(result.status)));
      assert.equal(booking.status, "confirmed");
      assert.equal(payment.status, "captured");
      assert.equal(event.status, "processed");
    } finally {
      if (previousSecret === undefined) delete process.env.RAZORPAY_KEY_SECRET;
      else process.env.RAZORPAY_KEY_SECRET = previousSecret;
    }
  });
});

test("worker retries persisted failures and shutdown waits for the active batch", async (t) => {
  let finishLookup;
  let closed = false;
  t.mock.method(console, "log", () => {});
  t.mock.method(sequelize, "authenticate", async () => {});
  t.mock.method(sequelize, "close", async () => { closed = true; });
  t.mock.method(Event, "findAll", async (options) => {
    const filters = options.where[Op.or];
    assert.equal(filters[0].status, "pending");
    assert.equal(filters[1].status, "failed");
    assert.ok(filters[1].updatedAt[Op.lte] < new Date());
    assert.equal(options.limit, 20);
    return new Promise((resolve) => { finishLookup = resolve; });
  });
  const stop = await startWorker();
  const stopped = stop();
  assert.equal(closed, false);
  finishLookup([]);
  await stopped;
  assert.equal(closed, true);
});
