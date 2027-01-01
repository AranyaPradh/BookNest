
require("dotenv").config();

const { Worker, UnrecoverableError } = require("bullmq");
const { Op } = require("sequelize");

const {
  getWorkerConnectionOptions,
  closeQueues,
} = require("../config/redis");
const sequelize = require("../config/db");
const { closeResources } = require("../utils/close-resources");

const ServiceSlotSetting = require(
  "../models/service-slot-setting.model"
);

const {
  SLOT_QUEUE_NAME,
  addSlotGenerationJob,
} = require("../queues/slot.queue");

const {
  generateServiceSlots,
} = require("../services/slot-generation.service");

const BATCH_SIZE = 200;

async function refreshAllServiceSlots() {
  let lastId = 0;
  let enqueued = 0;

  while (true) {
    const settings = await ServiceSlotSetting.findAll({
      where: {
        id: {
          [Op.gt]: lastId,
        },
      },
      attributes: ["id", "service_id"],
      order: [["id", "ASC"]],
      limit: BATCH_SIZE,
    });

    if (settings.length === 0) break;

    for (const setting of settings) {
      await addSlotGenerationJob(
        setting.service_id,
        "daily-refresh"
      );

      enqueued += 1;
    }

    lastId = settings[settings.length - 1].id;

    if (settings.length < BATCH_SIZE) break;
  }

  return {
    status: "queued",
    enqueued_services: enqueued,
  };
}

let workerStarted = false;
const worker = new Worker(
  SLOT_QUEUE_NAME,
  async (job) => {
    workerStarted = true;
    console.log(
      `[Slot Worker] Processing ${job.name}`,
      job.id
    );

    switch (job.name) {
      case "generate-service-slots": {
        const serviceId = job.data.service_id;

        if (
          !serviceId ||
          !/^[1-9]\d*$/.test(String(serviceId))
        ) {
          throw new UnrecoverableError(
            "Invalid service_id in job payload"
          );
        }

        return generateServiceSlots(serviceId);
      }

      case "refresh-all-service-slots":
        return refreshAllServiceSlots();

      default:
        throw new UnrecoverableError(
          `Unknown slot job type: ${job.name}`
        );
    }
  },
  {
    connection: getWorkerConnectionOptions(),
    concurrency: 2,
  }
);

worker.once("ready", () => { workerStarted = true; });

worker.on("completed", (job, result) => {
  console.log(
    `[Slot Worker] Completed job ${job.id}`,
    result
  );
});

worker.on("failed", (job, error) => {
  console.error(
    `[Slot Worker] Failed job ${job?.id}`,
    error.message
  );
});

worker.on("error", (error) => {
  console.error(
    "[Slot Worker] Redis/worker error:",
    error
  );
});

let shuttingDown = false;
async function shutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log("Shutting down slot worker...");

  try {
    await closeResources([() => worker.close(!workerStarted), closeQueues, () => sequelize.close()]);
    console.log("Slot worker stopped");
  } catch (error) {
    console.error("Worker shutdown error:", error);
    process.exit(1);
  }
}

process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);

console.log("BookNest slot worker started");


