
"use strict";

module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.createTable("generated_slots", {
      id: {
        type: Sequelize.BIGINT,
        primaryKey: true,
        autoIncrement: true,
        allowNull: false,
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

      slot_date: {
        type: Sequelize.DATEONLY,
        allowNull: false,
      },

      start_at: {
        type: Sequelize.DATE,
        allowNull: false,
      },

      end_at: {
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
      "generated_slots",
      ["service_id", "start_at"],
      {
        name: "unique_service_slot_start",
        unique: true,
      }
    );

    await queryInterface.addIndex(
      "generated_slots",
      ["provider_id", "slot_date"],
      {
        name: "idx_generated_slots_provider_date",
      }
    );

    await queryInterface.addIndex(
      "generated_slots",
      ["service_id", "slot_date"],
      {
        name: "idx_generated_slots_service_date",
      }
    );
  },

  async down(queryInterface) {
    await queryInterface.dropTable("generated_slots");
  },
};

