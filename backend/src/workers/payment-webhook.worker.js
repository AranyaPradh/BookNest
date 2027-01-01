"use strict";

require("dotenv").config();
const { Op } = require("sequelize");
const sequelize = require("../config/db");
const PaymentWebhookEvent = require("../models/payment-webhook-event.model");
const { processWebhookEvent } = require("../services/payment-webhook.processor");

const POLL_INTERVAL_MS = 15000;
const RETRY_DELAY_MS = 60000;
const BATCH_SIZE = 20;

// The MySQL inbox survives process restarts and does not depend on Redis delivery.
const processPendingEvents = async () => {
  const events = await PaymentWebhookEvent.findAll({
    where: {
      [Op.or]: [
        { status: "pending" },
        { status: "failed", updatedAt: { [Op.lte]: new Date(Date.now() - RETRY_DELAY_MS) } },
      ],
    },
    attributes: ["event_id"],
    order: [["received_at", "ASC"], ["id", "ASC"]],
    limit: BATCH_SIZE,
  });

  for (const event of events) {
    try {
      const result = await processWebhookEvent(event.event_id);
      if (result.status === "requires_reconciliation") {
        console.error("[Webhook Worker] Manual reconciliation required:", result);
      }
    } catch (error) {
      console.error("[Webhook Worker] Failed:", event.event_id, error.message);
    }
  }
};

const startWorker = async () => {
  await sequelize.authenticate();
  let stopping = false;
  let activePoll;
  let timer;

  const poll = () => {
    if (stopping) return;
    activePoll = processPendingEvents().catch((error) => {
      console.error("[Webhook Worker] Polling failed:", error.message);
    }).finally(() => {
      // Schedule only after completion so polls cannot overlap.
      if (!stopping) timer = setTimeout(poll, POLL_INTERVAL_MS);
    });
  };

  const shutdown = async () => {
    if (stopping) return;
    stopping = true;
    clearTimeout(timer);
    const deadline = setTimeout(() => process.exit(1), 30000);
    deadline.unref();
    try {
      await activePoll;
      await sequelize.close();
    } catch (error) {
      console.error("[Webhook Worker] Shutdown failed:", error.message);
      process.exitCode = 1;
    } finally {
      clearTimeout(deadline);
      process.removeListener("SIGINT", shutdown);
      process.removeListener("SIGTERM", shutdown);
    }
  };

  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);
  console.log("[Webhook Worker] Started");
  poll();
  return shutdown;
};

if (require.main === module) {
  startWorker().catch(async (error) => {
    console.error("[Webhook Worker] Startup failed:", error.message);
    process.exitCode = 1;
    await sequelize.close();
  });
}

module.exports = { startWorker, processPendingEvents };
