"use strict";

module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.createTable("admin_role_grants", {
      id: { type: Sequelize.BIGINT, autoIncrement: true, primaryKey: true, allowNull: false },
      admin_user_id: {
        type: Sequelize.BIGINT, allowNull: false,
        references: { model: "users", key: "id" }, onDelete: "RESTRICT", onUpdate: "CASCADE"
      },
      // NULL identifies the trusted, first-admin bootstrap command.
      granted_by: {
        type: Sequelize.BIGINT, allowNull: true,
        references: { model: "users", key: "id" }, onDelete: "RESTRICT", onUpdate: "CASCADE"
      },
      granted_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.literal("CURRENT_TIMESTAMP") }
    });
    await queryInterface.addIndex("admin_role_grants", ["admin_user_id"]);
    await queryInterface.addIndex("admin_role_grants", ["granted_by"]);
  },
  async down(queryInterface) {
    await queryInterface.dropTable("admin_role_grants");
  }
};
