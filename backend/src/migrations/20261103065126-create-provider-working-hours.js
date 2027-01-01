
"use strict";

module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.createTable(
      "provider_working_hours",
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

        day_of_week: {
          type: Sequelize.TINYINT.UNSIGNED,
          allowNull: false,
        },

        start_time: {
          type: Sequelize.TIME,
          allowNull: false,
        },

        end_time: {
          type: Sequelize.TIME,
          allowNull: false,
        },

        is_active: {
          type: Sequelize.BOOLEAN,
          allowNull: false,
          defaultValue: true,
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
      "provider_working_hours",
      ["provider_id", "day_of_week"],
      {
        name: "idx_provider_working_hours_day",
      }
    );
  },

  async down(queryInterface) {
    await queryInterface.dropTable(
      "provider_working_hours"
    );
  },
};

