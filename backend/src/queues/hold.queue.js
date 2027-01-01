
const { Queue } = require("bullmq");

const {
  getQueueConnectionOptions,
  registerQueue,
} = require("../config/redis");

const HOLD_QUEUE_NAME = "hold-expiration";

const holdQueue = registerQueue(new Queue(HOLD_QUEUE_NAME, {
  connection: getQueueConnectionOptions(),
  defaultJobOptions: {
    attempts: 5,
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

const scheduleHoldExpiration = async (
  holdId,
  expiresAt
) => {
  const id = String(holdId);

  if (!/^[1-9]\d*$/.test(id)) {
    throw new Error("Invalid hold ID");
  }

  const expiration = new Date(
    expiresAt
  ).getTime();

  if (!Number.isFinite(expiration)) {
    throw new Error(
      "Invalid hold expiration time"
    );
  }

  const delay = Math.max(
    0,
    expiration - Date.now()
  );

  return holdQueue.add(
    "expire-slot-hold",
    {
      hold_id: id,
    },
    {
      jobId: `expire-hold-${id}`,
      delay,
    }
  );
};

module.exports = {
  HOLD_QUEUE_NAME,
  holdQueue,
  scheduleHoldExpiration,
};
