
"use strict";

module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.createTable(
      "provider_availability_blocks",
      {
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
          allowNull: true,
          references: {
            model: "services",
            key: "id",
          },
          onUpdate: "CASCADE",
          onDelete: "RESTRICT",
        },

        resource_id: {
          type: Sequelize.BIGINT,
          allowNull: true,
          references: {
            model: "provider_resources",
            key: "id",
          },
          onUpdate: "CASCADE",
          onDelete: "RESTRICT",
        },

        block_date: {
          type: Sequelize.DATEONLY,
          allowNull: false,
        },

        start_time: {
          type: Sequelize.TIME,
          allowNull: true,
        },

        end_time: {
          type: Sequelize.TIME,
          allowNull: true,
        },

        reason: {
          type: Sequelize.STRING(255),
          allowNull: true,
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
      "provider_availability_blocks",
      ["provider_id", "block_date"],
      {
        name: "idx_availability_blocks_provider_date",
      }
    );

    await queryInterface.addIndex(
      "provider_availability_blocks",
      ["service_id", "block_date"],
      {
        name: "idx_availability_blocks_service_date",
      }
    );

    await queryInterface.addIndex(
      "provider_availability_blocks",
      ["resource_id", "block_date"],
      {
        name: "idx_availability_blocks_resource_date",
      }
    );
  },

  async down(queryInterface) {
    await queryInterface.dropTable(
      "provider_availability_blocks"
    );
  },
};

