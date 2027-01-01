
"use strict";

module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.createTable(
      "payment_webhook_events",
      {
        id: {
          type: Sequelize.BIGINT,
          autoIncrement: true,
          primaryKey: true,
          allowNull: false,
        },

        event_id: {
          type: Sequelize.STRING(120),
          allowNull: false,
          unique: true,
        },

        event_type: {
          type: Sequelize.STRING(100),
          allowNull: false,
        },

        razorpay_payment_id: {
          type: Sequelize.STRING(100),
          allowNull: true,
        },

        razorpay_order_id: {
          type: Sequelize.STRING(100),
          allowNull: true,
        },

        payload: {
          type: Sequelize.JSON,
          allowNull: false,
        },

        status: {
          type: Sequelize.ENUM(
            "pending",
            "processing",
            "processed",
            "failed",
            "ignored"
          ),
          allowNull: false,
          defaultValue: "pending",
        },

        attempts: {
          type: Sequelize.INTEGER.UNSIGNED,
          allowNull: false,
          defaultValue: 0,
        },

        last_error: {
          type: Sequelize.TEXT,
          allowNull: true,
        },

        received_at: {
          type: Sequelize.DATE,
          allowNull: false,
          defaultValue: Sequelize.literal(
            "CURRENT_TIMESTAMP"
          ),
        },

        processed_at: {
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
      }
    );

    await queryInterface.addIndex(
      "payment_webhook_events",
      ["status", "received_at"],
      {
        name: "idx_webhook_status_received",
      }
    );

    await queryInterface.addIndex(
      "payment_webhook_events",
      ["razorpay_order_id"],
      {
        name: "idx_webhook_razorpay_order",
      }
    );
  },

  async down(queryInterface) {
    await queryInterface.dropTable(
      "payment_webhook_events"
    );

    // Remove the ENUM type automatically
    // managed by MySQL when the table drops.
  },
};
