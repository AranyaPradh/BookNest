
"use strict";

module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.createTable(
      "slot_hold_resources",
      {
        id: {
          type: Sequelize.BIGINT,
          primaryKey: true,
          autoIncrement: true,
          allowNull: false,
        },

        hold_id: {
          type: Sequelize.BIGINT,
          allowNull: false,
          references: {
            model: "slot_holds",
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
      "slot_hold_resources",
      ["hold_id", "resource_id"],
      {
        name: "uq_slot_hold_resource",
        unique: true,
      }
    );

    await queryInterface.addIndex(
      "slot_hold_resources",
      ["resource_id", "hold_id"],
      {
        name: "idx_hold_resources_resource",
      }
    );

    // Both bookings and slot_holds exist now.
    // Complete the booking -> hold foreign key.
    await queryInterface.addConstraint(
      "bookings",
      {
        fields: ["hold_id"],
        type: "foreign key",
        name: "fk_bookings_hold_id",
        references: {
          table: "slot_holds",
          field: "id",
        },
        onUpdate: "CASCADE",
        onDelete: "RESTRICT",
      }
    );
  },

  async down(queryInterface) {
    // Remove this foreign key before
    // slot_holds is rolled back.
    await queryInterface.removeConstraint(
      "bookings",
      "fk_bookings_hold_id"
    );

    await queryInterface.dropTable(
      "slot_hold_resources"
    );
  },
};
