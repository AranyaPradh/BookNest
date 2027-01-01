
require("dotenv").config();

const {
  Worker,
  UnrecoverableError,
} = require("bullmq");

const {
  getWorkerConnectionOptions,
  closeQueues,
} = require("../config/redis");
const sequelize = require("../config/db");
const { closeResources } = require("../utils/close-resources");

const {
  BOOKING_EXPIRATION_QUEUE_NAME,
} = require("../queues/booking-expiration.queue");

const {
  expireBooking,
  expireOverdueBookings,
} = require("../services/booking-expiration.service");

// --------------------------------------------
// CONFIGURATION
// --------------------------------------------

const RECONCILIATION_INTERVAL_MS = 60 * 1000;
const RECONCILIATION_BATCH_SIZE = 100;

// --------------------------------------------
// WORKER
// --------------------------------------------

let workerStarted = false;
const worker = new Worker(
  BOOKING_EXPIRATION_QUEUE_NAME,
  async (job) => {
    workerStarted = true;
    if (job.name !== "expire-pending-booking") {
      throw new UnrecoverableError(
        `Unknown booking expiration job: ${job.name}`
      );
    }

    const bookingId = String(
      job.data?.booking_id ?? ""
    );

    if (!/^[1-9]\d*$/.test(bookingId)) {
      throw new UnrecoverableError(
        "Invalid booking_id"
      );
    }

    console.log(
      `[Booking Expiration] Processing booking ${bookingId}`
    );

    return expireBooking(bookingId);
  },
  {
    connection: getWorkerConnectionOptions(),
    concurrency: 5,
  }
);

// --------------------------------------------
// WORKER EVENTS
// --------------------------------------------

worker.on("ready", () => {
  workerStarted = true;
  console.log(
    "[Booking Expiration] Worker connected to Redis"
  );
});

worker.on("active", (job) => {
  console.log(
    `[Booking Expiration] Job ${job.id} started`
  );
});

worker.on("completed", (job, result) => {
  console.log(
    `[Booking Expiration] Job ${job.id} completed`,
    result
  );
});

worker.on("failed", (job, error) => {
  console.error(
    `[Booking Expiration] Job ${job?.id ?? "unknown"} failed:`,
    error
  );
});

worker.on("error", (error) => {
  console.error(
    "[Booking Expiration] Worker error:",
    error
  );
});

// --------------------------------------------
// DATABASE RECONCILIATION
// --------------------------------------------

// The database is the source of truth.
// This sweep can expire overdue bookings
// whose delayed jobs were lost during
// Redis downtime.

let reconciliationRunning = false;
let reconciliationTask;

async function reconcileOverdueBookings() {
  if (reconciliationRunning) {
    return;
  }

  reconciliationRunning = true;

  try {
    const result = await expireOverdueBookings({
      batchSize: RECONCILIATION_BATCH_SIZE,
    });

    if (
      result.scanned > 0 ||
      result.failed > 0
    ) {
      console.log(
        "[Booking Expiration] Reconciliation result:",
        result
      );
    }
  } catch (error) {
    console.error(
      "[Booking Expiration] Reconciliation failed:",
      error
    );
  } finally {
    reconciliationRunning = false;
  }
}

// --------------------------------------------
// STARTUP
// --------------------------------------------

let reconciliationTimer = null;
let shuttingDown = false;

function startWorker() {
  console.log("[Booking Expiration] Starting database recovery and Redis worker");

  // Recovery depends only on MySQL; BullMQ reconnects to Redis independently.
  reconciliationTask = reconcileOverdueBookings();
  reconciliationTimer = setInterval(() => {
    if (!shuttingDown && !reconciliationRunning) {
      reconciliationTask = reconcileOverdueBookings();
    }
  }, RECONCILIATION_INTERVAL_MS);
}

// --------------------------------------------
// GRACEFUL SHUTDOWN
// --------------------------------------------

async function shutdown() {
  if (shuttingDown) {
    return;
  }

  shuttingDown = true;

  console.log(
    "[Booking Expiration] Shutting down..."
  );

  if (reconciliationTimer) {
    clearInterval(reconciliationTimer);
    reconciliationTimer = null;
  }

  try {
    await closeResources([
      () => worker.close(!workerStarted),
      () => reconciliationTask,
      closeQueues,
      () => sequelize.close(),
    ]);

    console.log(
      "[Booking Expiration] Shutdown complete"
    );
  } catch (error) {
    console.error(
      "[Booking Expiration] Shutdown failed:",
      error
    );

    process.exit(1);
  }
}

process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);

startWorker();
