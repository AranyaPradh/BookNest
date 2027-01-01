const { DataTypes } = require("sequelize");
const sequelize = require("../config/db");

const AdminRoleGrant = sequelize.define("AdminRoleGrant", {
  id: { type: DataTypes.BIGINT, autoIncrement: true, primaryKey: true },
  admin_user_id: {
    type: DataTypes.BIGINT, allowNull: false, references: { model: "users", key: "id" }
  },
  granted_by: {
    type: DataTypes.BIGINT, allowNull: true, references: { model: "users", key: "id" }
  },
  granted_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW }
}, {
  tableName: "admin_role_grants", timestamps: false,
  indexes: [{ fields: ["admin_user_id"] }, { fields: ["granted_by"] }]
});

module.exports = AdminRoleGrant;
