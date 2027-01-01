
const crypto = require("node:crypto");
const { Op, Transaction } = require("sequelize");

const sequelize = require("../config/db");

const Provider = require("../models/provider.model");
const Service = require("../models/service.model");
const Booking = require("../models/booking.model");
const BookingResource = require(
  "../models/booking-resource.model"
);
const SlotHold = require("../models/slot-hold.model");
const SlotHoldResource = require(
  "../models/slot-hold-resource.model"
);

const {
  scheduleBookingExpiration,
} = require("../queues/booking-expiration.queue");

// ----------------------------------------------
// CONFIGURATION
// ----------------------------------------------

const PAYMENT_EXPIRATION_MINUTES = 10;

const BOOKING_STATUS = {
  PENDING_PAYMENT: "pending_payment",
  CONFIRMED: "confirmed",
  CANCELLED: "cancelled",
  EXPIRED: "expired",
  COMPLETED: "completed",
};

// ----------------------------------------------
// HELPER FUNCTIONS
// ----------------------------------------------

const createError = (message, statusCode = 400) => {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
};

const generateBookingReference = () => {
  return `BN-${crypto
    .randomBytes(12)
    .toString("hex")
    .toUpperCase()}`;
};

const serializeBooking = (
  booking,
  resourceIds = []
) => {
  const data = booking.get({ plain: true });

  return {
    ...data,
    resource_ids: resourceIds.map(String),
  };
};

// Calculate money using integer paise.
// Avoid floating-point precision errors.

const calculatePrice = (price, quantity) => {
  const value = String(price);

  if (!/^\d+(\.\d{1,2})?$/.test(value)) {
    throw createError(
      "Invalid service price configuration",
      409
    );
  }

  if (
    !Number.isInteger(quantity) ||
    quantity < 1
  ) {
    throw createError(
      "Invalid booking quantity",
      409
    );
  }

  const [whole, fraction = ""] =
    value.split(".");

  const unitPaise =
    BigInt(whole) * 100n +
    BigInt(fraction.padEnd(2, "0"));

  const totalPaise =
    unitPaise * BigInt(quantity);

  const formatPaise = (paise) => {
    return `${paise / 100n}.${String(
      paise % 100n
    ).padStart(2, "0")}`;
  };

  const unitPrice = formatPaise(unitPaise);
  const totalAmount = formatPaise(totalPaise);

  // Both columns are DECIMAL(12,2).
  const maxAmountPaise = 999999999999n;

  if (
    unitPaise > maxAmountPaise ||
    totalPaise > maxAmountPaise
  ) {
    throw createError(
      "Booking amount exceeds allowed limit",
      409
    );
  }

  return {
    unitPrice,
    totalAmount,
  };
};

const getAllocatedResourceIds = async (
  holdId,
  transaction
) => {
  const rows = await SlotHoldResource.findAll({
    where: {
      hold_id: holdId,
    },
    attributes: ["resource_id"],
    transaction,
  });

  return rows.map((row) =>
    String(row.resource_id)
  );
};

const getBookingResourceIds = async (
  bookingId,
  transaction = null
) => {
  const rows = await BookingResource.findAll({
    where: {
      booking_id: bookingId,
    },
    attributes: ["resource_id"],
    ...(transaction ? { transaction } : {}),
  });

  return rows.map((row) =>
    String(row.resource_id)
  );
};

const findExistingBooking = async (
  holdId,
  customerId,
  transaction
) => {
  return Booking.findOne({
    where: {
      hold_id: holdId,
      customer_id: customerId,
    },
    transaction,
  });
};

// ----------------------------------------------
// CREATE BOOKING FROM TEMPORARY HOLD
// ----------------------------------------------

const createBooking = async (
  customerId,
  holdId
) => {
  // Important:
  // The transaction must finish before we
  // enqueue an expiration job in Redis.

  const result = await sequelize.transaction(
    {
      isolationLevel:
        Transaction.ISOLATION_LEVELS.READ_COMMITTED,
    },
    async (transaction) => {
      // Initial read determines which provider
      // row needs to be locked.

      const initialHold = await SlotHold.findOne({
        where: {
          id: holdId,
          customer_id: customerId,
        },
        transaction,
      });

      if (!initialHold) {
        throw createError(
          "Temporary hold not found",
          404
        );
      }

      // Lock provider first.
      // Other capacity-changing operations
      // must follow the same locking order.

      const provider = await Provider.findByPk(
        initialHold.provider_id,
        {
          transaction,
          lock: transaction.LOCK.UPDATE,
        }
      );

      if (!provider) {
        throw createError(
          "Provider not found",
          404
        );
      }

      // Reload and lock the hold after
      // acquiring the provider lock.

      const hold = await SlotHold.findOne({
        where: {
          id: holdId,
          customer_id: customerId,
        },
        transaction,
        lock: transaction.LOCK.UPDATE,
      });

      if (!hold) {
        throw createError(
          "Temporary hold not found",
          404
        );
      }

      // --------------------------------------
      // IDEMPOTENCY CHECK
      // --------------------------------------

      const existingBooking =
        await findExistingBooking(
          hold.id,
          customerId,
          transaction
        );

      if (existingBooking) {
        const resourceIds =
          await getBookingResourceIds(
            existingBooking.id,
            transaction
          );

        return {
          booking: serializeBooking(
            existingBooking,
            resourceIds
          ),
          reused: true,
        };
      }

      // --------------------------------------
      // HOLD VALIDATION
      // --------------------------------------

      if (provider.status !== "approved") {
        throw createError("Provider unavailable", 409);
      }

      if (hold.status !== "active") {
        throw createError(
          `Hold cannot be used because it is ${hold.status}`,
          409
        );
      }

      const now = new Date();

      const holdExpiresAt = new Date(
        hold.expires_at
      );

      if (
        !Number.isFinite(
          holdExpiresAt.getTime()
        ) ||
        holdExpiresAt.getTime() <=
          now.getTime()
      ) {
        // Reject the expired hold.
        // The hold worker is responsible for
        // persisting its expired status.
        throw createError(
          "Temporary hold has expired",
          409
        );
      }

      const appointmentStart = new Date(
        hold.slot_start_at
      );

      const appointmentEnd = new Date(
        hold.slot_end_at
      );

      if (
        !Number.isFinite(
          appointmentStart.getTime()
        ) ||
        !Number.isFinite(
          appointmentEnd.getTime()
        ) ||
        appointmentStart.getTime() <=
          now.getTime() ||
        appointmentEnd.getTime() <=
          appointmentStart.getTime()
      ) {
        throw createError(
          "Invalid or past appointment time",
          409
        );
      }

      if (
        String(hold.provider_id) !==
        String(provider.id)
      ) {
        throw createError(
          "Invalid hold provider",
          409
        );
      }

      // --------------------------------------
      // SERVICE VALIDATION
      // --------------------------------------

      const service = await Service.findByPk(
        hold.service_id,
        { transaction }
      );

      if (
        !service ||
        !service.is_active ||
        String(service.provider_id) !==
          String(provider.id)
      ) {
        throw createError(
          "Service unavailable",
          409
        );
      }

      const quantity = Number(
        hold.quantity
      );

      if (quantity !== 1) {
        throw createError(
          "Unsupported hold quantity",
          409
        );
      }

      if (
        !["resource", "pooled"].includes(
          hold.capacity_type
        )
      ) {
        throw createError(
          "Invalid hold capacity type",
          409
        );
      }

      // --------------------------------------
      // SERVER-SIDE PRICE CALCULATION
      // --------------------------------------

      const {
        unitPrice,
        totalAmount,
      } = calculatePrice(
        service.price,
        quantity
      );

      // --------------------------------------
      // RESOURCE ALLOCATION VALIDATION
      // --------------------------------------

      const resourceIds =
        await getAllocatedResourceIds(
          hold.id,
          transaction
        );

      if (
        hold.capacity_type === "resource" &&
        resourceIds.length !== quantity
      ) {
        throw createError(
          "Hold has an invalid resource allocation",
          409
        );
      }

      if (
        hold.capacity_type === "pooled" &&
        resourceIds.length !== 0
      ) {
        throw createError(
          "Pooled hold has unexpected allocations",
          409
        );
      }

      // --------------------------------------
      // PAYMENT DEADLINE
      // --------------------------------------

      const paymentDeadlineNow = Date.now();
      if (appointmentStart.getTime() <= paymentDeadlineNow ||
          holdExpiresAt.getTime() <= paymentDeadlineNow) {
        throw createError("Temporary hold or appointment has expired", 409);
      }

      const requiresPayment = totalAmount !== "0.00";
      const paymentExpiresAt = requiresPayment ? new Date(Math.min(
        paymentDeadlineNow + PAYMENT_EXPIRATION_MINUTES * 60 * 1000,
        appointmentStart.getTime()
      )) : null;

      // --------------------------------------
      // CREATE BOOKING
      // --------------------------------------

      const booking = await Booking.create(
        {
          booking_reference:
            generateBookingReference(),

          customer_id: customerId,
          provider_id: hold.provider_id,
          service_id: hold.service_id,

          hold_id: hold.id,

          slot_start_at:
            hold.slot_start_at,

          slot_end_at:
            hold.slot_end_at,

          quantity,
          unit_price: unitPrice,
          total_amount: totalAmount,

          currency: "INR",
          capacity_type:
            hold.capacity_type,

          status: requiresPayment
            ? BOOKING_STATUS.PENDING_PAYMENT
            : BOOKING_STATUS.CONFIRMED,

          payment_expires_at:
            paymentExpiresAt,
        },
        { transaction }
      );

      // --------------------------------------
      // TRANSFER ALLOCATED RESOURCES
      // --------------------------------------

      if (resourceIds.length > 0) {
        await BookingResource.bulkCreate(
          resourceIds.map((resourceId) => ({
            booking_id: booking.id,
            resource_id: resourceId,
          })),
          { transaction }
        );
      }

      // --------------------------------------
      // CONSUME HOLD
      // --------------------------------------

      await hold.update(
        {
          status: "consumed",
        },
        { transaction }
      );

      // The booking and its resources become
      // permanent records together.
      // Any failure rolls back the transaction.

      return {
        booking: serializeBooking(
          booking,
          resourceIds
        ),
        reused: false,
      };
    }
  );

  // ------------------------------------------
  // SCHEDULE EXPIRATION AFTER COMMIT
  // ------------------------------------------

  if (
    !result.reused &&
    result.booking.status ===
      BOOKING_STATUS.PENDING_PAYMENT
  ) {
    try {
      await scheduleBookingExpiration(
        result.booking.id,
        result.booking.payment_expires_at
      );

      console.log(
        `[Booking] Expiration scheduled for booking ${result.booking.id}`
      );
    } catch (error) {
      // The booking has already committed
      // successfully to MySQL.
      //
      // Do not report transaction failure.
      // Database reconciliation will recover
      // overdue pending-payment bookings.

      console.error(
        `[Booking] Failed to schedule expiration for booking ${result.booking.id}:`,
        error
      );
    }
  }

  return result;
};

// ----------------------------------------------
// GET SINGLE CUSTOMER BOOKING
// ----------------------------------------------

const getBooking = async (
  customerId,
  bookingId
) => {
  const booking = await Booking.findOne({
    where: {
      id: bookingId,
      customer_id: customerId,
    },
  });

  if (!booking) {
    throw createError(
      "Booking not found",
      404
    );
  }

  const resourceIds =
    await getBookingResourceIds(
      booking.id
    );

  return serializeBooking(
    booking,
    resourceIds
  );
};

// ----------------------------------------------
// GET CUSTOMER BOOKING HISTORY
// ----------------------------------------------

const getMyBookings = async (
  customerId,
  query
) => {
  const page = Number(query.page ?? 1);
  const limit = Number(query.limit ?? 10);

  const where = {
    customer_id: customerId,
  };

  if (query.status) {
    where.status = query.status;
  }

  const { count, rows } =
    await Booking.findAndCountAll({
      where,

      order: [
        ["createdAt", "DESC"],
        ["id", "DESC"],
      ],

      limit,
      offset: (page - 1) * limit,
    });

  const allocations = rows.length ? await BookingResource.findAll({
    where: { booking_id: { [Op.in]: rows.map((booking) => booking.id) } },
    attributes: ["booking_id", "resource_id"],
    order: [["id", "ASC"]],
  }) : [];
  const resourceIdsByBooking = new Map();
  for (const allocation of allocations) {
    const key = String(allocation.booking_id);
    if (!resourceIdsByBooking.has(key)) resourceIdsByBooking.set(key, []);
    resourceIdsByBooking.get(key).push(allocation.resource_id);
  }

  return {
    bookings: rows.map((booking) =>
      serializeBooking(booking, resourceIdsByBooking.get(String(booking.id)) || [])
    ),

    pagination: {
      page,
      limit,
      total: count,
      total_pages: Math.ceil(
        count / limit
      ),
    },
  };
};

// ----------------------------------------------
// EXPORTS
// ----------------------------------------------

module.exports = {
  createBooking,
  getBooking,
  getMyBookings,
};

