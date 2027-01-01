
const { Queue } = require("bullmq");
const { getQueueConnectionOptions, registerQueue } = require("../config/redis");

const SLOT_QUEUE_NAME = "slot-generation";

const slotQueue = registerQueue(new Queue(SLOT_QUEUE_NAME, {
  connection: getQueueConnectionOptions(),
  defaultJobOptions: {
    attempts: 3,
    backoff: {
      type: "exponential",
      delay: 2000,
    },
    removeOnComplete: {
      age: 86400,
      count: 1000,
    },
    removeOnFail: {
      age: 604800,
      count: 5000,
    },
  },
}));

const addSlotGenerationJob = async (
  serviceId,
  reason = "manual"
) => {
  const id = String(serviceId);

  if (!/^[1-9]\d*$/.test(id)) {
    throw new Error("Invalid service ID");
  }

  return slotQueue.add(
    "generate-service-slots",
    {
      service_id: id,
      reason,
    },
    {
      // Coalesce repeated updates to the same service.
      // If a job is active, keep another pass queued
      // so the newest committed state is processed.
      deduplication: {
        id: `slot-regeneration-${id}`,
        keepLastIfActive: true,
      },
    }
  );
};

module.exports = {
  SLOT_QUEUE_NAME,
  slotQueue,
  addSlotGenerationJob,
};
