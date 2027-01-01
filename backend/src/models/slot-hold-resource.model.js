
const { DataTypes } = require("sequelize");
const sequelize = require("../config/db");

const SlotHoldResource = sequelize.define(
  "SlotHoldResource",
  {
    id: {
      type: DataTypes.BIGINT,
      primaryKey: true,
      autoIncrement: true,
      allowNull: false,
    },

    hold_id: {
      type: DataTypes.BIGINT,
      allowNull: false,
    },

    resource_id: {
      type: DataTypes.BIGINT,
      allowNull: false,
    },
  },
  {
    tableName: "slot_hold_resources",
    timestamps: true,
    indexes: [
      {
        name: "uq_slot_hold_resource",
        unique: true,
        fields: ["hold_id", "resource_id"],
      },
      {
        name: "idx_hold_resources_resource",
        fields: ["resource_id", "hold_id"],
      },
    ],
  }
);

module.exports = SlotHoldResource;
