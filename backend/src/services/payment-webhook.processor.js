
"use strict";

const { Transaction, literal } = require("sequelize");

const sequelize = require("../config/db");
const razorpay = require("../config/razorpay");
const { getPaymentDeadline } = require("../utils/booking-deadline");

const Booking = require("../models/booking.model");
const Payment = require("../models/payment.model");
const Provider = require("../models/provider.model");
const PaymentWebhookEvent = require(
  "../models/payment-webhook-event.model"
);

const processWebhookEvent = async (eventId) => {
  const event = await PaymentWebhookEvent.findOne({
    where: { event_id: eventId },
  });

  if (!event) {
    throw new Error("Webhook event not found");
  }

  if (
    event.status === "processed" ||
    event.status === "ignored"
  ) {
    return {
      status: event.status,
      duplicate: true,
    };
  }

  if (!["payment.captured", "order.paid"].includes(event.event_type)) {
    await event.update({
      status: "ignored",
      processed_at: new Date(),
    });

    return {
      status: "ignored",
      event_type: event.event_type,
    };
  }

  try {
    const entity =
      event.payload?.payload?.payment?.entity;

    if (!entity?.id || !entity?.order_id) {
      throw new Error(
        "Missing payment details in webhook"
      );
    }

    const paymentRecord = await Payment.findOne({
      where: {
        razorpay_order_id: entity.order_id,
      },
    });

    if (!paymentRecord) {
      throw new Error(
        "Razorpay order not found in BookNest"
      );
    }

    // External API call happens outside the
    // MySQL transaction.

    const gatewayPayment =
      await razorpay.payments.fetch(entity.id);

    if (
      !["captured", "refunded"].includes(gatewayPayment.status) ||
      gatewayPayment.id !== entity.id ||
      gatewayPayment.order_id !==
        paymentRecord.razorpay_order_id ||
      String(gatewayPayment.amount) !==
        String(paymentRecord.amount) ||
      gatewayPayment.currency !==
        paymentRecord.currency
    ) {
      throw new Error(
        "Gateway payment verification failed"
      );
    }

    // Get provider ID without locking.
    // The actual booking will be reloaded
    // after acquiring the provider lock.

    const initialBooking = await Booking.findByPk(
      paymentRecord.booking_id
    );

    if (!initialBooking) {
      throw new Error("Booking not found");
    }

    return await sequelize.transaction(
      {
        isolationLevel:
          Transaction.ISOLATION_LEVELS.READ_COMMITTED,
      },
      async (transaction) => {
        // Follow BookNest's provider-first
        // lock ordering.

        const provider = await Provider.findByPk(
          initialBooking.provider_id,
          {
            transaction,
            lock: transaction.LOCK.UPDATE,
          }
        );

        if (!provider) {
          throw new Error("Provider not found");
        }

        const booking = await Booking.findByPk(
          initialBooking.id,
          {
            transaction,
            lock: transaction.LOCK.UPDATE,
          }
        );

        const payment = await Payment.findByPk(
          paymentRecord.id,
          {
            transaction,
            lock: transaction.LOCK.UPDATE,
          }
        );

        const lockedEvent =
          await PaymentWebhookEvent.findByPk(
            event.id,
            {
              transaction,
              lock: transaction.LOCK.UPDATE,
            }
          );

        if (!booking || !payment || !lockedEvent) {
          throw new Error(
            "Booking, payment or webhook event missing"
          );
        }

        if (
          lockedEvent.status === "processed" ||
          lockedEvent.status === "ignored"
        ) {
          return {
            status: lockedEvent.status,
            duplicate: true,
          };
        }

        if (
          String(booking.provider_id) !== String(initialBooking.provider_id) ||
          String(payment.booking_id) !== String(booking.id) ||
          payment.razorpay_order_id !== gatewayPayment.order_id ||
          String(payment.amount) !== String(gatewayPayment.amount) ||
          payment.currency !== gatewayPayment.currency
        ) {
          throw new Error("Locked payment details do not match the gateway payment");
        }

        // Prevent another gateway payment
        // from replacing an existing one.

        if (
          payment.razorpay_payment_id &&
          payment.razorpay_payment_id !==
            gatewayPayment.id
        ) {
          throw new Error(
            "Different payment already linked"
          );
        }

        // Delayed capture events must never undo a refund.
        const refunded = ["refunded", "partially_refunded"].includes(payment.status) ||
          gatewayPayment.status === "refunded" || Number(gatewayPayment.amount_refunded) > 0;
        const paymentStatus = payment.status === "refunded" || gatewayPayment.status === "refunded"
          ? "refunded"
          : refunded ? "partially_refunded" : "captured";

        if (payment.status !== paymentStatus || !payment.razorpay_payment_id) {
          await payment.update(
            {
              razorpay_payment_id: gatewayPayment.id,
              status: paymentStatus,
              payment_method: gatewayPayment.method ?? null,
              paid_at: gatewayPayment.created_at
                ? new Date(gatewayPayment.created_at * 1000)
                : new Date(),
            },
            { transaction }
          );
        }

        const deadline = getPaymentDeadline(booking);

        const canConfirm =
          !refunded &&
          provider.status === "approved" &&
          booking.status === "pending_payment" &&
          deadline !== null &&
          deadline > Date.now();

        let resultStatus;
        let reconciliationReason = null;

        if (canConfirm) {
          await booking.update(
            { status: "confirmed" },
            { transaction }
          );

          resultStatus = "confirmed";
        } else if (!refunded && booking.status === "confirmed") {
          // Frontend verification may have
          // confirmed this booking already.

          resultStatus = "already_confirmed";
        } else {
          // Money captured but booking is no
          // longer payable. Never revive it.

          resultStatus = "requires_reconciliation";

          reconciliationReason = refunded
            ? "Refunded payment requires booking reconciliation"
            : provider.status !== "approved"
              ? "Captured payment for a provider that is no longer approved"
              : "Captured payment for expired or non-payable booking";
        }

        await lockedEvent.update(
          {
            status: "processed",
            attempts: lockedEvent.attempts + 1,
            last_error: reconciliationReason,
            processed_at: new Date(),
          },
          { transaction }
        );

        return {
          status: resultStatus,
          booking_id: String(booking.id),
          payment_id: String(payment.id),
          event_id: eventId,
        };
      }
    );
  } catch (error) {
    // Preserve the event for future retries.

    try {
      await PaymentWebhookEvent.update(
        {
          status: "failed",
          attempts: literal("attempts + 1"),
          last_error: error.message,
        },
        {
          where: {
            event_id: eventId,
            status: ["pending", "failed"],
          },
        }
      );
    } catch (updateError) {
      console.error(
        "[Webhook] Failed to save processing error:",
        updateError
      );
    }

    throw error;
  }
};

module.exports = {
  processWebhookEvent,
};
