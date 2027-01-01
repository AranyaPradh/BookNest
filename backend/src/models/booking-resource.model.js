
const { DataTypes } = require("sequelize");
const sequelize = require("../config/db");

const BookingResource = sequelize.define(
  "BookingResource",
  {
    id: {
      type: DataTypes.BIGINT,
      primaryKey: true,
      autoIncrement: true,
      allowNull: false,
    },

    booking_id: {
      type: DataTypes.BIGINT,
      allowNull: false,
    },

    resource_id: {
      type: DataTypes.BIGINT,
      allowNull: false,
    },
  },
  {
    tableName: "booking_resources",
    timestamps: true,
    indexes: [
      {
        name: "uq_booking_resource",
        unique: true,
        fields: ["booking_id", "resource_id"],
      },
      {
        name: "idx_booking_resources_resource",
        fields: ["resource_id", "booking_id"],
      },
    ],
  }
);

module.exports = BookingResource;
