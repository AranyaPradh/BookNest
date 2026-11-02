"use strict";

module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.createTable("refresh_sessions", {
      id: { type: Sequelize.UUID, primaryKey: true, allowNull: false },
      user_id: {
        type: Sequelize.BIGINT,
        allowNull: false,
        references: { model: "users", key: "id" },
        onDelete: "CASCADE",
        onUpdate: "CASCADE"
      },
      family_id: { type: Sequelize.UUID, allowNull: false },
      token_hash: { type: Sequelize.CHAR(64), allowNull: false, unique: true },
      expires_at: { type: Sequelize.DATE, allowNull: false },
      revoked_at: { type: Sequelize.DATE, allowNull: true },
      created_at: { type: Sequelize.DATE, allowNull: false },
      updated_at: { type: Sequelize.DATE, allowNull: false }
    }, { engine: "InnoDB" });
    await queryInterface.addIndex("refresh_sessions", ["user_id", "family_id"]);
    await queryInterface.addIndex("refresh_sessions", ["expires_at"]);
  },

  async down(queryInterface) {
    await queryInterface.dropTable("refresh_sessions");
  }
};
