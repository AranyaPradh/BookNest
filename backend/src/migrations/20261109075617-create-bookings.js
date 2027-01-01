
"use strict";

module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.createTable("bookings", {
      id: {
        type: Sequelize.BIGINT,
        primaryKey: true,
        autoIncrement: true,
        allowNull: false,
      },

      booking_reference: {
        type: Sequelize.STRING(40),
        allowNull: false,
        unique: true,
      },

      customer_id: {
        type: Sequelize.BIGINT,
        allowNull: false,
        references: {
          model: "users",
          key: "id",
        },
        onUpdate: "CASCADE",
        onDelete: "RESTRICT",
      },

      provider_id: {
        type: Sequelize.BIGINT,
        allowNull: false,
        references: {
          model: "providers",
          key: "id",
        },
        onUpdate: "CASCADE",
        onDelete: "RESTRICT",
      },

      service_id: {
        type: Sequelize.BIGINT,
        allowNull: false,
        references: {
          model: "services",
          key: "id",
        },
        onUpdate: "CASCADE",
        onDelete: "RESTRICT",
      },

      // Foreign key added in migration 4,
      // after slot_holds has been created.
      hold_id: {
        type: Sequelize.BIGINT,
        allowNull: true,
        unique: true,
      },

      slot_start_at: {
        type: Sequelize.DATE,
        allowNull: false,
      },

      slot_end_at: {
        type: Sequelize.DATE,
        allowNull: false,
      },

      quantity: {
        type: Sequelize.INTEGER,
        allowNull: false,
        defaultValue: 1,
      },

      unit_price: {
        type: Sequelize.DECIMAL(12, 2),
        allowNull: false,
      },

      total_amount: {
        type: Sequelize.DECIMAL(12, 2),
        allowNull: false,
      },

      currency: {
        type: Sequelize.STRING(3),
        allowNull: false,
        defaultValue: "INR",
      },

      capacity_type: {
        type: Sequelize.ENUM("resource", "pooled"),
        allowNull: false,
      },

      status: {
        type: Sequelize.ENUM(
          "pending_payment",
          "confirmed",
          "cancelled",
          "expired",
          "completed"
        ),
        allowNull: false,
        defaultValue: "pending_payment",
      },

      createdAt: {
        type: Sequelize.DATE,
        allowNull: false,
      },

      updatedAt: {
        type: Sequelize.DATE,
        allowNull: false,
      },
    });

    await queryInterface.addIndex(
      "bookings",
      ["customer_id", "status"],
      { name: "idx_bookings_customer_status" }
    );

    await queryInterface.addIndex(
      "bookings",
      ["provider_id", "slot_start_at"],
      { name: "idx_bookings_provider_time" }
    );

    await queryInterface.addIndex(
      "bookings",
      ["service_id", "slot_start_at", "slot_end_at"],
      { name: "idx_bookings_service_time" }
    );
  },

  async down(queryInterface) {
    await queryInterface.dropTable("bookings");
  },
};
