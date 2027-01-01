
const { DataTypes } = require("sequelize");
const sequelize = require("../config/db");

const ProviderWorkingHour = sequelize.define(
  "ProviderWorkingHour",
  {
    id: {
      type: DataTypes.BIGINT,
      primaryKey: true,
      autoIncrement: true,
      allowNull: false,
    },

    provider_id: {
      type: DataTypes.BIGINT,
      allowNull: false,
    },

    day_of_week: {
      type: DataTypes.TINYINT.UNSIGNED,
      allowNull: false,
      validate: {
        min: 0,
        max: 6,
      },
    },

    start_time: {
      type: DataTypes.TIME,
      allowNull: false,
    },

    end_time: {
      type: DataTypes.TIME,
      allowNull: false,
    },

    is_active: {
      type: DataTypes.BOOLEAN,
      allowNull: false,
      defaultValue: true,
    },
  },
  {
    tableName: "provider_working_hours",
    timestamps: true,
    indexes: [
      {
        fields: ["provider_id", "day_of_week"],
      },
    ],
  }
);

module.exports = ProviderWorkingHour;
