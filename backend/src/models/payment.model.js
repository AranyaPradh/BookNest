
const { DataTypes, Model } = require("sequelize");

const sequelize = require("../config/db");

class Payment extends Model {}

Payment.init(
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
      unique: "uq_payments_booking_id",
      references: {
        model: "bookings",
        key: "id",
      },
    },

    razorpay_order_id: {
      type: DataTypes.STRING(100),
      allowNull: true,
      unique: true,
    },

    razorpay_payment_id: {
      type: DataTypes.STRING(100),
      allowNull: true,
      unique: true,
    },

    amount: {
      type: DataTypes.BIGINT,
      allowNull: false,
      validate: {
        min: 1,
      },
    },

    currency: {
      type: DataTypes.STRING(3),
      allowNull: false,
      defaultValue: "INR",
    },

    status: {
      type: DataTypes.ENUM(
        "creating",
        "created",
        "authorized",
        "captured",
        "failed",
        "refunded",
        "partially_refunded"
      ),
      allowNull: false,
      defaultValue: "created",
    },

    payment_method: {
      type: DataTypes.STRING(50),
      allowNull: true,
    },

    failure_reason: {
      type: DataTypes.TEXT,
      allowNull: true,
    },

    paid_at: {
      type: DataTypes.DATE,
      allowNull: true,
    },
  },
  {
    sequelize,
    modelName: "Payment",
    tableName: "payments",
    timestamps: true,
    underscored: false,

    indexes: [
      {
        name: "idx_payments_booking_id",
        fields: ["booking_id"],
      },
      {
        name: "idx_payments_status_created",
        fields: ["status", "createdAt"],
      },
    ],
  }
);

module.exports = Payment;
