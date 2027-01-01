
const { Transaction } = require("sequelize");

const sequelize = require("../config/db");
const razorpay = require("../config/razorpay");
const crypto = require("node:crypto");
const { getPaymentDeadline } = require("../utils/booking-deadline");

const Provider = require("../models/provider.model");
const Booking = require("../models/booking.model");
const Payment = require("../models/payment.model");

const createError = (message, statusCode = 400) => {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
};

// ---------------------------------------------
// CONVERT INR DECIMAL AMOUNT TO PAISE
// ---------------------------------------------

const convertToPaise = (amount) => {
  const value = String(amount);

  if (!/^\d+(\.\d{1,2})?$/.test(value)) {
    throw createError(
      "Invalid booking amount",
      409
    );
  }

  const [rupees, fraction = ""] =
    value.split(".");

  const paise =
    BigInt(rupees) * 100n +
    BigInt(fraction.padEnd(2, "0"));

  if (
    paise <= 0n ||
    paise > BigInt(Number.MAX_SAFE_INTEGER)
  ) {
    throw createError(
      "Booking payment amount is out of range",
      409
    );
  }

  return Number(paise);
};

// ---------------------------------------------
// FORMAT PAYMENT ORDER RESPONSE
// ---------------------------------------------

const formatPaymentOrder = (
  payment,
  booking
) => {
  return {
    payment_id: String(payment.id),

    booking_id: String(booking.id),

    booking_reference:
      booking.booking_reference,

    razorpay_order_id:
      payment.razorpay_order_id,

    razorpay_key_id:
      process.env.RAZORPAY_KEY_ID,

    amount: Number(payment.amount),

    currency: payment.currency,

    status: payment.status,

    payment_expires_at: new Date(getPaymentDeadline(booking)),
  };
};

// ---------------------------------------------
// CREATE RAZORPAY PAYMENT ORDER
// ---------------------------------------------

const createPaymentOrder = async (customerId, bookingId) => {
  // Each transaction locks provider, booking, then payment. No gateway calls occur here.
  const withLockedBooking = (callback) => sequelize.transaction({
    isolationLevel: Transaction.ISOLATION_LEVELS.READ_COMMITTED,
  }, async (transaction) => {
    const where = { id: bookingId, customer_id: customerId };
    const initialBooking = await Booking.findOne({ where, transaction });
    if (!initialBooking) throw createError("Booking not found", 404);

    const provider = await Provider.findByPk(initialBooking.provider_id, {
      transaction, lock: transaction.LOCK.UPDATE,
    });
    if (!provider) throw createError("Booking provider not found", 409);

    const booking = await Booking.findOne({
      where, transaction, lock: transaction.LOCK.UPDATE,
    });
    if (!booking) throw createError("Booking not found", 404);
    const payment = await Payment.findOne({
      where: { booking_id: booking.id }, transaction, lock: transaction.LOCK.UPDATE,
    });
    return callback({ transaction, provider, booking, payment });
  });

  const assertPayable = (provider, booking) => {
    if (provider.status !== "approved") throw createError("Provider unavailable", 409);
    if (booking.status !== "pending_payment") {
      throw createError("Booking is not awaiting payment", 409);
    }
    const deadline = getPaymentDeadline(booking);
    if (deadline === null || deadline <= Date.now()) {
      throw createError("Booking payment deadline has passed", 409);
    }
  };

  const prepared = await withLockedBooking(async ({ transaction, provider, booking, payment }) => {
    // Unresolved attempts may still be recovered after expiry, solely to link the order.
    if (!payment || payment.razorpay_order_id) assertPayable(provider, booking);
    if (payment?.razorpay_order_id) {
      if (!["created", "authorized"].includes(payment.status)) {
        throw createError("Existing payment requires reconciliation", 409);
      }
      return { response: { ...formatPaymentOrder(payment, booking), reused: true } };
    }
    if (payment && payment.status !== "creating") {
      throw createError("Existing payment requires reconciliation", 409);
    }
    const amount = convertToPaise(booking.total_amount);
    if (booking.currency !== "INR") throw createError("Unsupported payment currency", 409);
    if (payment && (String(payment.amount) !== String(amount) || payment.currency !== booking.currency)) {
      throw createError("Payment attempt no longer matches the booking", 409);
    }

    const attempt = payment || await Payment.create({
      booking_id: booking.id, razorpay_order_id: null,
      amount, currency: booking.currency, status: "creating",
    }, { transaction });
    return {
      paymentId: String(attempt.id), amount, currency: booking.currency,
      receipt: booking.booking_reference, create: !payment,
    };
  });
  if (prepared.response) return prepared.response;

  let order;
  try {
    if (prepared.create) {
      order = await razorpay.orders.create({
        amount: prepared.amount, currency: prepared.currency, receipt: prepared.receipt,
        partial_payment: false,
        notes: { booking_id: String(bookingId), booking_reference: prepared.receipt },
      });
    } else {
      // Recover a response lost to a timeout or process crash. Never blindly recreate it.
      const result = await razorpay.orders.all({ receipt: prepared.receipt, count: 100 });
      const matches = result.items?.filter((item) => item.receipt === prepared.receipt);
      if (!matches || matches.length !== 1) {
        throw createError("Payment order is still being created or requires reconciliation; retry later", 409);
      }
      order = matches[0];
    }
  } catch (error) {
    if (error.statusCode === 409) throw error;
    // Keep the durable attempt: a timeout does not prove Razorpay rejected creation.
    throw createError("Payment order could not be resolved; retry to recover the existing attempt", 502);
  }

  if (typeof order?.id !== "string" || !/^order_[A-Za-z0-9]{1,94}$/.test(order.id) ||
      order.receipt !== prepared.receipt ||
      String(order.amount) !== String(prepared.amount) || order.currency !== prepared.currency) {
    throw createError("Invalid Razorpay order response; payment attempt requires reconciliation", 502);
  }

  // Persist a valid external order even if the booking expired or provider was suspended
  // while the request was in flight, but never return it for checkout in that case.
  const finalized = await withLockedBooking(async ({ transaction, provider, booking, payment }) => {
    if (!payment || String(payment.id) !== prepared.paymentId ||
        String(payment.amount) !== String(prepared.amount) || payment.currency !== prepared.currency ||
        (payment.razorpay_order_id && payment.razorpay_order_id !== order.id)) {
      throw createError("Payment attempt requires reconciliation", 409);
    }
    if (!payment.razorpay_order_id) {
      // A paid order still needs its captured payment reconciled before resolving the attempt.
      await payment.update({
        razorpay_order_id: order.id,
        status: order.status === "paid" ? "creating" : "created",
      }, { transaction });
    }
    if (order.status === "paid") {
      return { error: createError("Paid order requires payment reconciliation", 409) };
    }
    try {
      assertPayable(provider, booking);
      if (!["created", "authorized"].includes(payment.status)) {
        throw createError("Existing payment requires reconciliation", 409);
      }
    } catch (error) {
      return { error };
    }
    return { response: { ...formatPaymentOrder(payment, booking), reused: !prepared.create } };
  });
  if (finalized.error) throw finalized.error;
  return finalized.response;
};


const verifyPayment = async (
  customerId,
  payload
) => {
  const {
    booking_id: bookingId,
    razorpay_order_id: orderId,
    razorpay_payment_id: paymentId,
    razorpay_signature: signature,
  } = payload;

  // ----------------------------------------
  // 1. LOAD PAYMENT ORDER FROM OUR DATABASE
  // ----------------------------------------

  const initialPayment = await Payment.findOne({
    where: {
      booking_id: bookingId,
      razorpay_order_id: orderId,
    },
  });

  if (!initialPayment) {
    throw createError(
      "Payment order not found",
      404
    );
  }

  // ----------------------------------------
  // 2. VERIFY CHECKOUT SIGNATURE
  // ----------------------------------------

  // IMPORTANT:
  // Use the Razorpay order ID stored in our
  // database, not an untrusted client value.

  const message =
    `${initialPayment.razorpay_order_id}|${paymentId}`;

  const expectedSignature = crypto
    .createHmac(
      "sha256",
      process.env.RAZORPAY_KEY_SECRET
    )
    .update(message)
    .digest("hex");

  const expectedBuffer = Buffer.from(
    expectedSignature,
    "hex"
  );

  const suppliedBuffer = Buffer.from(
    signature,
    "hex"
  );

  if (
    suppliedBuffer.length !==
      expectedBuffer.length ||
    !crypto.timingSafeEqual(
      expectedBuffer,
      suppliedBuffer
    )
  ) {
    throw createError(
      "Invalid payment signature",
      400
    );
  }

  // ----------------------------------------
  // 3. FETCH PAYMENT FROM RAZORPAY
  // ----------------------------------------

  const razorpayPayment =
    await razorpay.payments.fetch(paymentId);

  if (
    razorpayPayment.order_id !== orderId ||
    String(razorpayPayment.amount) !==
      String(initialPayment.amount) ||
    razorpayPayment.currency !==
      initialPayment.currency
  ) {
    throw createError(
      "Payment details do not match the order",
      409
    );
  }

  if (razorpayPayment.status !== "captured") {
    throw createError(
      "Payment is not captured yet",
      409
    );
  }

  // ----------------------------------------
  // 4. UPDATE DATABASE TRANSACTIONALLY
  // ----------------------------------------

  return sequelize.transaction(
    {
      isolationLevel:
        Transaction.ISOLATION_LEVELS.READ_COMMITTED,
    },
    async (transaction) => {
      const initialBooking =
        await Booking.findOne({
          where: {
            id: bookingId,
            customer_id: customerId,
          },
          transaction,
        });

      if (!initialBooking) {
        throw createError(
          "Booking not found",
          404
        );
      }

      // Follow provider-first lock order.
      const provider = await Provider.findByPk(
        initialBooking.provider_id,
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

      const booking = await Booking.findOne({
        where: {
          id: bookingId,
          customer_id: customerId,
        },
        transaction,
        lock: transaction.LOCK.UPDATE,
      });

      const payment = await Payment.findOne({
        where: {
          booking_id: bookingId,
          razorpay_order_id: orderId,
        },
        transaction,
        lock: transaction.LOCK.UPDATE,
      });

      if (!booking || !payment) {
        throw createError(
          "Booking or payment not found",
          404
        );
      }

      if (
        payment.razorpay_payment_id &&
        payment.razorpay_payment_id !== paymentId
      ) {
        throw createError(
          "Another payment is already linked to this order",
          409
        );
      }

      // A delayed checkout callback must not undo a refund.
      if (["refunded", "partially_refunded"].includes(payment.status) ||
          Number(razorpayPayment.amount_refunded) > 0) {
        throw createError("Refunded payment requires reconciliation", 409);
      }

      // Idempotent success for repeated callbacks.
      if (
        booking.status === "confirmed" &&
        payment.status === "captured" &&
        payment.razorpay_payment_id === paymentId
      ) {
        return {
          status: "confirmed",
          booking_id: String(booking.id),
          booking_reference:
            booking.booking_reference,
          payment_id: String(payment.id),
          reused: true,
        };
      }

      // Save the verified captured payment even
      // when booking confirmation is no longer
      // possible, so it can be reconciled/refunded.
      if (payment.status !== "captured") {
        await payment.update(
          {
            status: "captured",
            razorpay_payment_id: paymentId,
            payment_method:
              razorpayPayment.method ?? null,
            paid_at: razorpayPayment.created_at
              ? new Date(
                  razorpayPayment.created_at * 1000
                )
              : new Date(),
          },
          { transaction }
        );
      }

      const expiresAt = getPaymentDeadline(booking);

      if (
        provider.status !== "approved" ||
        booking.status !== "pending_payment" ||
        expiresAt === null ||
        expiresAt <= Date.now()
      ) {
        // Do not confirm capacity that may
        // already have been released.
        return {
          status: "requires_reconciliation",
          booking_id: String(booking.id),
          booking_status: booking.status,
          payment_id: String(payment.id),
          reason: provider.status !== "approved"
            ? "Payment captured but provider is no longer approved"
            : "Payment captured but booking is no longer payable",
          reused: false,
        };
      }

      await booking.update(
        { status: "confirmed" },
        { transaction }
      );

      return {
        status: "confirmed",
        booking_id: String(booking.id),
        booking_reference:
          booking.booking_reference,
        payment_id: String(payment.id),
        reused: false,
      };
    }
  );
};


module.exports = {
  createPaymentOrder,
  verifyPayment,
};
