
"use strict";

module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.createTable("slot_holds", {
      id: {
        type: Sequelize.BIGINT,
        primaryKey: true,
        autoIncrement: true,
        allowNull: false,
      },

      hold_token: {
        type: Sequelize.STRING(64),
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

      capacity_type: {
        type: Sequelize.ENUM("resource", "pooled"),
        allowNull: false,
      },

      status: {
        type: Sequelize.ENUM(
          "active",
          "consumed",
          "expired",
          "released"
        ),
        allowNull: false,
        defaultValue: "active",
      },

      expires_at: {
        type: Sequelize.DATE,
        allowNull: false,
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
      "slot_holds",
      ["customer_id", "status"],
      { name: "idx_holds_customer_status" }
    );

    await queryInterface.addIndex(
      "slot_holds",
      ["service_id", "slot_start_at", "slot_end_at"],
      { name: "idx_holds_service_time" }
    );

    await queryInterface.addIndex(
      "slot_holds",
      ["provider_id", "slot_start_at"],
      { name: "idx_holds_provider_time" }
    );

    await queryInterface.addIndex(
      "slot_holds",
      ["status", "expires_at"],
      { name: "idx_holds_status_expiry" }
    );
  },

  async down(queryInterface) {
    await queryInterface.dropTable("slot_holds");
  },
};

