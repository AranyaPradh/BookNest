
"use strict";

module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.createTable("payments", {
      id: {
        type: Sequelize.BIGINT,
        autoIncrement: true,
        primaryKey: true,
        allowNull: false,
      },

      booking_id: {
        type: Sequelize.BIGINT,
        allowNull: false,
        references: {
          model: "bookings",
          key: "id",
        },
        onUpdate: "CASCADE",
        onDelete: "RESTRICT",
      },

      razorpay_order_id: {
        type: Sequelize.STRING(100),
        allowNull: false,
        unique: true,
      },

      razorpay_payment_id: {
        type: Sequelize.STRING(100),
        allowNull: true,
        unique: true,
      },

      amount: {
        type: Sequelize.BIGINT,
        allowNull: false,
        comment: "Payment amount in paise",
      },

      currency: {
        type: Sequelize.STRING(3),
        allowNull: false,
        defaultValue: "INR",
      },

      status: {
        type: Sequelize.ENUM(
          "created",
          "authorized",
          "captured",
          "failed",
          "refunded",
          "partially_refunded"
        ),
        allowNull: false,
        defaultValue: "created",
      },

      payment_method: {
        type: Sequelize.STRING(50),
        allowNull: true,
      },

      failure_reason: {
        type: Sequelize.TEXT,
        allowNull: true,
      },

      paid_at: {
        type: Sequelize.DATE,
        allowNull: true,
      },

      createdAt: {
        type: Sequelize.DATE,
        allowNull: false,
        defaultValue: Sequelize.literal(
          "CURRENT_TIMESTAMP"
        ),
      },

      updatedAt: {
        type: Sequelize.DATE,
        allowNull: false,
        defaultValue: Sequelize.literal(
          "CURRENT_TIMESTAMP"
        ),
      },
    });

    await queryInterface.addIndex(
      "payments",
      ["booking_id"],
      {
        name: "idx_payments_booking_id",
      }
    );

    await queryInterface.addIndex(
      "payments",
      ["status", "createdAt"],
      {
        name: "idx_payments_status_created",
      }
    );
  },

  async down(queryInterface) {
    await queryInterface.dropTable("payments");
  },
};

