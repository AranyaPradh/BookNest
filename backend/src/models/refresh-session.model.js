const { DataTypes } = require("sequelize");
const sequelize = require("../config/db");

const RefreshSession = sequelize.define("RefreshSession", {
  id: { type: DataTypes.UUID, primaryKey: true, defaultValue: DataTypes.UUIDV4 },
  user_id: {
    type: DataTypes.BIGINT,
    allowNull: false,
    references: { model: "users", key: "id" },
    onDelete: "CASCADE"
  },
  family_id: { type: DataTypes.UUID, allowNull: false },
  token_hash: { type: DataTypes.CHAR(64), allowNull: false, unique: true },
  expires_at: { type: DataTypes.DATE, allowNull: false },
  revoked_at: { type: DataTypes.DATE, allowNull: true }
}, {
  tableName: "refresh_sessions",
  timestamps: true,
  underscored: true,
  indexes: [{ fields: ["user_id", "family_id"] }, { fields: ["expires_at"] }]
});

module.exports = RefreshSession;
