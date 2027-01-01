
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
  HOLD_QUEUE_NAME,
  holdQueue,
} = require("../queues/hold.queue");

const {
  expireHold,
} = require("../services/slot-hold.service");

// --------------------------------------------
// WORKER CONFIGURATION
// --------------------------------------------

let workerStarted = false;
const worker = new Worker(
  HOLD_QUEUE_NAME,

  async (job) => {
    workerStarted = true;
    console.log(
      `[Hold Worker] Processing job ${job.id}`,
      {
        name: job.name,
        data: job.data,
      }
    );

    if (job.name !== "expire-slot-hold") {
      throw new UnrecoverableError(
        `Unknown hold job: ${job.name}`
      );
    }

    const holdId = String(
      job.data?.hold_id ?? ""
    );

    if (!/^[1-9]\d*$/.test(holdId)) {
      throw new UnrecoverableError(
        "Invalid hold_id"
      );
    }

    const result = await expireHold(holdId);

    return result;
  },

  {
    connection: getWorkerConnectionOptions(),
    concurrency: 5,
    autorun: true,
  }
);

// --------------------------------------------
// WORKER EVENTS
// --------------------------------------------

worker.on("ready", () => {
  workerStarted = true;
  console.log(
    "[Hold Worker] Connected to Redis and ready"
  );
});

worker.on("active", (job) => {
  console.log(
    `[Hold Worker] Job ${job.id} is active`
  );
});

worker.on("completed", (job, result) => {
  console.log(
    `[Hold Worker] Job ${job.id} completed`,
    result
  );
});

worker.on("failed", (job, error) => {
  console.error(
    `[Hold Worker] Job ${job?.id ?? "unknown"} failed`,
    {
      message: error.message,
      stack: error.stack,
    }
  );
});

worker.on("stalled", (jobId) => {
  console.warn(
    `[Hold Worker] Job ${jobId} stalled`
  );
});

worker.on("closing", () => {
  console.log(
    "[Hold Worker] Closing connections"
  );
});

worker.on("error", (error) => {
  console.error(
    "[Hold Worker] Redis/worker error:",
    error
  );
});

// --------------------------------------------
// STARTUP
// --------------------------------------------

async function startWorker() {
  try {
    console.log(
      `[Hold Worker] Starting queue: ${HOLD_QUEUE_NAME}`
    );

    await worker.waitUntilReady();
    if (isShuttingDown) return;

    console.log(
      "[Hold Worker] Initialization successful"
    );

    const counts = await holdQueue.getJobCounts(
      "waiting",
      "active",
      "delayed",
      "completed",
      "failed"
    );

    console.log(
      "[Hold Worker] Queue job counts:",
      counts
    );

    console.log(
      "[Hold Worker] Listening for hold expiration jobs"
    );
  } catch (error) {
    if (isShuttingDown) return;
    console.error(
      "[Hold Worker] Startup failed:",
      error
    );

    process.exitCode = 1;
    await shutdown();
  }
}

// --------------------------------------------
// GRACEFUL SHUTDOWN
// --------------------------------------------

let isShuttingDown = false;

async function shutdown() {
  if (isShuttingDown) return;

  isShuttingDown = true;

  console.log(
    "[Hold Worker] Shutting down..."
  );

  try {
    await closeResources([() => worker.close(!workerStarted), closeQueues, () => sequelize.close()]);

    console.log(
      "[Hold Worker] Shutdown completed"
    );
  } catch (error) {
    console.error(
      "[Hold Worker] Shutdown error:",
      error
    );

    process.exit(1);
  }
}

process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);

startWorker();

