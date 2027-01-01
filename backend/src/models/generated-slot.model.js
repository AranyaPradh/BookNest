
const { DataTypes } = require("sequelize");
const sequelize = require("../config/db");

const GeneratedSlot = sequelize.define(
  "GeneratedSlot",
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
      references: {
        model: "providers",
        key: "id",
      },
    },

    service_id: {
      type: DataTypes.BIGINT,
      allowNull: false,
      references: {
        model: "services",
        key: "id",
      },
    },

    slot_date: {
      type: DataTypes.DATEONLY,
      allowNull: false,
    },

    start_at: {
      type: DataTypes.DATE,
      allowNull: false,
    },

    end_at: {
      type: DataTypes.DATE,
      allowNull: false,
    },
  },
  {
    tableName: "generated_slots",
    timestamps: true,
    indexes: [
      {
        name: "unique_service_slot_start",
        unique: true,
        fields: ["service_id", "start_at"],
      },
      {
        name: "idx_generated_slots_provider_date",
        fields: ["provider_id", "slot_date"],
      },
      {
        name: "idx_generated_slots_service_date",
        fields: ["service_id", "slot_date"],
      },
    ],
  }
);

module.exports = GeneratedSlot;
