
const { DataTypes } = require("sequelize");
const sequelize = require("../config/db");

const ServiceResourceAssignment = sequelize.define(
  "ServiceResourceAssignment",
  {
    id: {
      type: DataTypes.BIGINT,
      primaryKey: true,
      autoIncrement: true,
      allowNull: false,
    },

    service_id: {
      type: DataTypes.BIGINT,
      allowNull: false,
      references: {
        model: "services",
        key: "id",
      },
    },

    resource_id: {
      type: DataTypes.BIGINT,
      allowNull: false,
      references: {
        model: "provider_resources",
        key: "id",
      },
    },
  },
  {
    tableName: "service_resource_assignments",
    timestamps: true,
    indexes: [
      {
        name: "unique_service_resource",
        unique: true,
        fields: ["service_id", "resource_id"],
      },
      {
        name: "idx_assignment_resource",
        fields: ["resource_id"],
      },
    ],
  }
);

module.exports = ServiceResourceAssignment;
