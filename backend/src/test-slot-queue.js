
require("dotenv").config();

const {
  slotQueue,
  addSlotGenerationJob,
} = require("./queues/slot.queue");

async function test() {
  try {
    const job = await addSlotGenerationJob(2);

    console.log("Job added successfully!");
    console.log("Job ID:", job.id);
    console.log("Service ID:", job.data.service_id);
  } catch (error) {
    console.error("Queue test failed:", error);
    process.exitCode = 1;
  } finally {
    await slotQueue.close();
  }
}

test();
