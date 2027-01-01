
const host = process.env.REDIS_HOST || "127.0.0.1";
const port = Number(process.env.REDIS_PORT || 6379);
const queues = new Set();
let closingQueues;

// Pass options so BullMQ owns the clients and closes them with each queue/worker.
const getQueueConnectionOptions = () => {
  return {
    host,
    port,
    maxRetriesPerRequest: 1,
    connectTimeout: 5000,
  };
};

const getWorkerConnectionOptions = () => {
  return {
    host,
    port,
    maxRetriesPerRequest: null,
  };
};

const registerQueue = (queue) => {
  queues.add(queue);
  queue.on("error", (error) => console.error(`[Queue ${queue.name}]`, error.message));
  return queue;
};

const closeQueues = () => {
  if (!closingQueues) {
    closingQueues = Promise.allSettled([...queues].map((queue) => Promise.resolve().then(() => queue.close()))).then((results) => {
      const errors = results.filter((result) => result.status === "rejected").map((result) => result.reason);
      if (errors.length) throw new AggregateError(errors, "Queue shutdown failed");
    });
  }
  return closingQueues;
};

module.exports = {
  getQueueConnectionOptions,
  getWorkerConnectionOptions,
  registerQueue,
  closeQueues,
};
