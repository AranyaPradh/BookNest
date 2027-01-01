
const { DataTypes } = require("sequelize");
const sequelize = require("../config/db");

const Booking = sequelize.define(
  "Booking",
  {
    id: {
      type: DataTypes.BIGINT,
      primaryKey: true,
      autoIncrement: true,
      allowNull: false,
    },

    booking_reference: {
      type: DataTypes.STRING(40),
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

    hold_id: {
      type: DataTypes.BIGINT,
      allowNull: true,
      unique: true,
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

    unit_price: {
      type: DataTypes.DECIMAL(12, 2),
      allowNull: false,
    },

    total_amount: {
      type: DataTypes.DECIMAL(12, 2),
      allowNull: false,
    },

    currency: {
      type: DataTypes.STRING(3),
      allowNull: false,
      defaultValue: "INR",
    },

    capacity_type: {
      type: DataTypes.ENUM("resource", "pooled"),
      allowNull: false,
    },

    payment_expires_at: {
      type: DataTypes.DATE,
      allowNull: true,
    },

    status: {
      type: DataTypes.ENUM(
        "pending_payment",
        "confirmed",
        "cancelled",
        "expired",
        "completed"
      ),
      allowNull: false,
      defaultValue: "pending_payment",
    },
  },
  {
    tableName: "bookings",
    timestamps: true,
    indexes: [
      {
        name: "idx_bookings_customer_status",
        fields: ["customer_id", "status"],
      },
      {
        name: "idx_bookings_provider_time",
        fields: ["provider_id", "slot_start_at"],
      },
      {
        name: "idx_bookings_service_time",
        fields: ["service_id", "slot_start_at", "slot_end_at"],
      },
    ],
    validate: {
      validAppointmentRange() {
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

module.exports = Booking;
