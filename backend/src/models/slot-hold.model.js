
const { DataTypes } = require("sequelize");
const sequelize = require("../config/db");

const SlotHold = sequelize.define(
  "SlotHold",
  {
    id: {
      type: DataTypes.BIGINT,
      primaryKey: true,
      autoIncrement: true,
      allowNull: false,
    },

    hold_token: {
      type: DataTypes.STRING(64),
      allowNull: false,
      unique: true,
    },

    customer_id: {
      type: DataTypes.BIGINT,
      allowNull: false,
    },

    provider_id: {
      type: DataTypes.BIGINT,
      allowNull: false,
    },

    service_id: {
      type: DataTypes.BIGINT,
      allowNull: false,
    },

    slot_start_at: {
      type: DataTypes.DATE,
      allowNull: false,
    },

    slot_end_at: {
      type: DataTypes.DATE,
      allowNull: false,
    },

    quantity: {
      type: DataTypes.INTEGER,
      allowNull: false,
      defaultValue: 1,
      validate: {
        min: 1,
      },
    },

    capacity_type: {
      type: DataTypes.ENUM("resource", "pooled"),
      allowNull: false,
    },

    status: {
      type: DataTypes.ENUM(
        "active",
        "consumed",
        "expired",
        "released"
      ),
      allowNull: false,
      defaultValue: "active",
    },

    expires_at: {
      type: DataTypes.DATE,
      allowNull: false,
    },
  },
  {
    tableName: "slot_holds",
    timestamps: true,
    indexes: [
      {
        name: "idx_holds_customer_status",
        fields: ["customer_id", "status"],
      },
      {
        name: "idx_holds_service_time",
        fields: ["service_id", "slot_start_at", "slot_end_at"],
      },
      {
        name: "idx_holds_provider_time",
        fields: ["provider_id", "slot_start_at"],
      },
      {
        name: "idx_holds_status_expiry",
        fields: ["status", "expires_at"],
      },
    ],
    validate: {
      validHoldRange() {
        if (
          this.slot_start_at &&
          this.slot_end_at &&
          new Date(this.slot_start_at) >=
            new Date(this.slot_end_at)
        ) {
          throw new Error(
            "slot_start_at must be earlier than slot_end_at"
          );
        }
      },
    },
  }
);

module.exports = SlotHold;
