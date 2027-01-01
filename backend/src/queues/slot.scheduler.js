
require("dotenv").config();

const { slotQueue } = require("./slot.queue");

const SCHEDULER_ID = "booknest-daily-slot-refresh";

async function registerDailySlotScheduler() {
  await slotQueue.upsertJobScheduler(
    SCHEDULER_ID,
    {
      pattern: "0 5 0 * * *",
      tz: "Asia/Kolkata",
    },
    {
      name: "refresh-all-service-slots",
      data: {
        reason: "daily-booking-window-refresh",
      },
      opts: {
        attempts: 3,
        backoff: {
          type: "exponential",
          delay: 5000,
        },
      },
    }
  );

  console.log(
    "Daily slot scheduler registered:",
    SCHEDULER_ID
  );
}

if (require.main === module) {
  registerDailySlotScheduler()
    .catch((error) => {
      console.error(
        "Failed to register daily scheduler:",
        error
      );

      process.exitCode = 1;
    })
    .finally(async () => {
      await slotQueue.close();
    });
}

module.exports = {
  registerDailySlotScheduler,
};
