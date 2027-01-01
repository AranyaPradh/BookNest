
const { DataTypes } = require("sequelize");
const sequelize = require("../config/db");

const ServiceSlotSetting = sequelize.define(
  "ServiceSlotSetting",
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
      unique: true,
      references: {
        model: "services",
        key: "id",
      },
    },

    slot_interval_minutes: {
      type: DataTypes.INTEGER.UNSIGNED,
      allowNull: false,
      defaultValue: 30,
    },

    booking_window_days: {
      type: DataTypes.INTEGER.UNSIGNED,
      allowNull: false,
      defaultValue: 30,
    },

    capacity_type: {
      type: DataTypes.ENUM("resource", "pooled"),
      allowNull: false,
      defaultValue: "resource",
    },

    default_capacity: {
      type: DataTypes.INTEGER.UNSIGNED,
      allowNull: false,
      defaultValue: 1,
    },

    min_advance_minutes: {
      type: DataTypes.INTEGER.UNSIGNED,
      allowNull: false,
      defaultValue: 7,
    },

    is_booking_enabled: {
      type: DataTypes.BOOLEAN,
      allowNull: false,
      defaultValue: true,
    },
  },
  {
    tableName: "service_slot_settings",
    timestamps: true,
  }
);

module.exports = ServiceSlotSetting;
