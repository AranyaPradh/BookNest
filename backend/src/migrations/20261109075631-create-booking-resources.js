
"use strict";

module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.createTable(
      "booking_resources",
      {
        id: {
          type: Sequelize.BIGINT,
          primaryKey: true,
          autoIncrement: true,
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
          onDelete: "CASCADE",
        },

        resource_id: {
          type: Sequelize.BIGINT,
          allowNull: false,
          references: {
            model: "provider_resources",
            key: "id",
          },
          onUpdate: "CASCADE",
          onDelete: "RESTRICT",
        },

        createdAt: {
          type: Sequelize.DATE,
          allowNull: false,
        },

        updatedAt: {
          type: Sequelize.DATE,
          allowNull: false,
        },
      }
    );

    await queryInterface.addIndex(
      "booking_resources",
      ["booking_id", "resource_id"],
      {
        name: "uq_booking_resource",
        unique: true,
      }
    );

    await queryInterface.addIndex(
      "booking_resources",
      ["resource_id", "booking_id"],
      {
        name: "idx_booking_resources_resource",
      }
    );
  },

  async down(queryInterface) {
    await queryInterface.dropTable(
      "booking_resources"
    );
  },
};

