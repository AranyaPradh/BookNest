const { createHmac, timingSafeEqual } = require("node:crypto");
const { UniqueConstraintError } = require("sequelize");
const env = require("../config/env");
const PaymentWebhookEvent = require("../models/payment-webhook-event.model");

const fail = (message, statusCode) => {
  const error = new Error(message);
  error.statusCode = statusCode;
  throw error;
};

const receiveWebhookEvent = async ({ rawBody, signature, eventId }) => {
  if (!env.RAZORPAY_WEBHOOK_SECRET) {
    fail("Payment webhooks are not configured", 503);
  }
  if (!Buffer.isBuffer(rawBody) || typeof eventId !== "string" ||
      !/^[A-Za-z0-9_-]{1,120}$/.test(eventId)) {
    fail("Invalid webhook body or event ID", 400);
  }
  if (typeof signature !== "string" || !/^[a-f0-9]{64}$/i.test(signature)) {
    fail("Invalid webhook signature", 400);
  }

  const expected = createHmac("sha256", env.RAZORPAY_WEBHOOK_SECRET)
    .update(rawBody).digest();
  if (!timingSafeEqual(expected, Buffer.from(signature, "hex"))) {
    fail("Invalid webhook signature", 400);
  }

  let payload;
  try {
    payload = JSON.parse(rawBody.toString("utf8"));
  } catch {
    fail("Invalid webhook JSON", 400);
  }
  if (!payload || typeof payload.event !== "string" ||
      !/^[a-z][a-z0-9_.]{0,99}$/.test(payload.event)) {
    fail("Invalid webhook event", 400);
  }

  const supported = ["payment.captured", "order.paid"].includes(payload.event);
  const payment = payload.payload?.payment?.entity;
  if (supported && (!payment ||
      typeof payment.id !== "string" || !/^pay_[A-Za-z0-9]{1,96}$/.test(payment.id) ||
      typeof payment.order_id !== "string" || !/^order_[A-Za-z0-9]{1,94}$/.test(payment.order_id))) {
    fail("Missing or invalid webhook payment details", 400);
  }

  try {
    await PaymentWebhookEvent.create({
      event_id: eventId,
      event_type: payload.event,
      razorpay_payment_id: supported ? payment.id : null,
      razorpay_order_id: supported ? payment.order_id : null,
      payload,
      status: supported ? "pending" : "ignored",
      received_at: new Date(),
      processed_at: supported ? null : new Date(),
    });
  } catch (error) {
    if (!(error instanceof UniqueConstraintError)) throw error;
    // Only acknowledge a duplicate if its durable inbox row exists.
    const existing = await PaymentWebhookEvent.findOne({ where: { event_id: eventId } });
    if (!existing) throw error;
    return { event_id: eventId, duplicate: true };
  }
  return { event_id: eventId, duplicate: false };
};

module.exports = { receiveWebhookEvent };
