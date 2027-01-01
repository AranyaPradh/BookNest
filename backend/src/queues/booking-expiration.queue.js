
const { Queue } = require("bullmq");

const {
  getQueueConnectionOptions,
  registerQueue,
} = require("../config/redis");

const BOOKING_EXPIRATION_QUEUE_NAME =
  "booking-expiration";

const bookingExpirationQueue = registerQueue(new Queue(
  BOOKING_EXPIRATION_QUEUE_NAME,
  {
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
  }
));

// Schedule expiration for a pending-payment booking.
const scheduleBookingExpiration = async (
  bookingId,
  paymentExpiresAt
) => {
  const id = String(bookingId);

  if (!/^[1-9]\d*$/.test(id)) {
    throw new Error("Invalid booking ID");
  }

  const expirationTime = new Date(
    paymentExpiresAt
  ).getTime();

  if (!Number.isFinite(expirationTime)) {
    throw new Error(
      "Invalid payment expiration timestamp"
    );
  }

  const delay = Math.max(
    0,
    expirationTime - Date.now()
  );

  return bookingExpirationQueue.add(
    "expire-pending-booking",
    {
      booking_id: id,
    },
    {
      jobId: `expire-booking-${id}`,
      delay,
    }
  );
};

module.exports = {
  BOOKING_EXPIRATION_QUEUE_NAME,
  bookingExpirationQueue,
  scheduleBookingExpiration,
};
