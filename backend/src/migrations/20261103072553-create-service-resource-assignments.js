

"use strict";

module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.createTable(
      "service_resource_assignments",
      {
        id: {
          type: Sequelize.BIGINT,
          primaryKey: true,
          autoIncrement: true,
          allowNull: false,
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
      "service_resource_assignments",
      ["service_id", "resource_id"],
      {
        name: "unique_service_resource",
        unique: true,
      }
    );

    await queryInterface.addIndex(
      "service_resource_assignments",
      ["resource_id"],
      {
        name: "idx_assignment_resource",
      }
    );
  },

  async down(queryInterface) {
    await queryInterface.dropTable(
      "service_resource_assignments"
    );
  },
};

