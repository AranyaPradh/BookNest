
const { Op, Transaction } = require("sequelize");

const sequelize = require("../config/db");

const Provider = require("../models/provider.model");
const Booking = require("../models/booking.model");
const { getPaymentDeadline } = require("../utils/booking-deadline");

// --------------------------------------------
// CONFIGURATION
// --------------------------------------------

const BOOKING_STATUS = {
  PENDING_PAYMENT: "pending_payment",
  CONFIRMED: "confirmed",
  CANCELLED: "cancelled",
  EXPIRED: "expired",
  COMPLETED: "completed",
};

// --------------------------------------------
// HELPER FUNCTIONS
// --------------------------------------------

const createError = (message, statusCode = 400) => {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
};

// --------------------------------------------
// EXPIRE SINGLE BOOKING
// --------------------------------------------

const expireBooking = async (bookingId) => {
  const result = await sequelize.transaction(
    {
      isolationLevel:
        Transaction.ISOLATION_LEVELS.READ_COMMITTED,
    },
    async (transaction) => {
      // First read only determines the provider.
      // Avoid locking the booking before provider.
      const initialBooking = await Booking.findByPk(
        bookingId,
        {
          attributes: [
            "id",
            "provider_id",
          ],
          transaction,
        }
      );

      if (!initialBooking) {
        return {
          status: "not_found",
          booking_id: String(bookingId),
        };
      }

      // Use the same provider-first lock order
      // as slot holds and booking creation.
      const provider = await Provider.findByPk(
        initialBooking.provider_id,
        {
          transaction,
          lock: transaction.LOCK.UPDATE,
        }
      );

      if (!provider) {
        throw createError(
          "Booking provider not found",
          409
        );
      }

      // Reload booking after acquiring the
      // provider lock to get its latest status.
      const booking = await Booking.findByPk(
        bookingId,
        {
          transaction,
          lock: transaction.LOCK.UPDATE,
        }
      );

      if (!booking) {
        return {
          status: "not_found",
          booking_id: String(bookingId),
        };
      }

      // Idempotency: only pending-payment
      // bookings may expire.
      if (
        booking.status !==
        BOOKING_STATUS.PENDING_PAYMENT
      ) {
        return {
          status: "already_processed",
          booking_id: String(booking.id),
          booking_status: booking.status,
        };
      }

      const deadline =
        getPaymentDeadline(booking);

      // Null deadline requires reconciliation.
      // Do not guess an expiration timestamp.
      if (deadline === null) {
        console.warn(
          `[Booking Expiration] Booking ${booking.id} ` +
          "has no valid payment deadline"
        );

        return {
          status: "missing_deadline",
          booking_id: String(booking.id),
        };
      }

      const now = Date.now();

      if (deadline > now) {
        return {
          status: "not_due",
          booking_id: String(booking.id),
          payment_expires_at:
            new Date(deadline).toISOString(),
        };
      }

      // Expire when payment times out or the appointment starts.
      await booking.update(
        {
          status: BOOKING_STATUS.EXPIRED,
        },
        { transaction }
      );

      // Do NOT delete booking_resources.
      // Keeping allocations provides an audit
      // history; capacity calculations must
      // only count capacity-consuming statuses.
      return {
        status: "expired",
        booking_id: String(booking.id),
        booking_reference:
          booking.booking_reference,
        previous_status:
          BOOKING_STATUS.PENDING_PAYMENT,
        booking_status:
          BOOKING_STATUS.EXPIRED,
        payment_expires_at:
          new Date(deadline).toISOString(),
      };
    }
  );

  return result;
};

// --------------------------------------------
// EXPIRE ALL OVERDUE BOOKINGS
// --------------------------------------------

// Useful for recovering from Redis downtime
// or delayed jobs that were lost.
//
// Returns a summary so the worker can log
// how many bookings were reconciled.

const expireOverdueBookings = async ({
  batchSize = 100,
} = {}) => {
  if (
    !Number.isInteger(batchSize) ||
    batchSize < 1 ||
    batchSize > 500
  ) {
    throw createError(
      "batchSize must be between 1 and 500"
    );
  }

  const now = new Date();

  const overdueBookings = await Booking.findAll({
    where: {
      status:
        BOOKING_STATUS.PENDING_PAYMENT,
      payment_expires_at: {
        [Op.ne]: null,
      },
      [Op.or]: [
        { payment_expires_at: { [Op.lte]: now } },
        { slot_start_at: { [Op.lte]: now } },
      ],
    },
    attributes: ["id"],
    order: [
      ["payment_expires_at", "ASC"],
      ["id", "ASC"],
    ],
    limit: batchSize,
  });

  const summary = {
    scanned: overdueBookings.length,
    expired: 0,
    skipped: 0,
    failed: 0,
  };

  for (const booking of overdueBookings) {
    try {
      const result = await expireBooking(
        booking.id
      );

      if (result.status === "expired") {
        summary.expired += 1;
      } else {
        summary.skipped += 1;
      }
    } catch (error) {
      summary.failed += 1;

      console.error(
        `[Booking Expiration] Failed booking ${booking.id}:`,
        error
      );
    }
  }

  return summary;
};

// --------------------------------------------
// EXPORTS
// --------------------------------------------

module.exports = {
  BOOKING_STATUS,
  expireBooking,
  expireOverdueBookings,
};
