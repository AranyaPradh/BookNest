
"use strict";

module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.createTable("provider_resources", {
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

      name: {
        type: Sequelize.STRING(150),
        allowNull: false,
      },

      resource_type: {
        type: Sequelize.ENUM(
          "staff",
          "room",
          "court",
          "equipment",
          "other"
        ),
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
    });

    await queryInterface.addIndex(
      "provider_resources",
      ["provider_id", "resource_type"],
      {
        name: "idx_provider_resources_type",
      }
    );
  },

  async down(queryInterface) {
    await queryInterface.dropTable("provider_resources");
  },
};

