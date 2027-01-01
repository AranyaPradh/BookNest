
const { DataTypes, Model } = require("sequelize");

const sequelize = require("../config/db");

class PaymentWebhookEvent extends Model {}

PaymentWebhookEvent.init(
  {
    id: {
      type: DataTypes.BIGINT,
      primaryKey: true,
      autoIncrement: true,
      allowNull: false,
    },

    event_id: {
      type: DataTypes.STRING(120),
      allowNull: false,
      unique: true,
    },

    event_type: {
      type: DataTypes.STRING(100),
      allowNull: false,
    },

    razorpay_payment_id: {
      type: DataTypes.STRING(100),
      allowNull: true,
    },

    razorpay_order_id: {
      type: DataTypes.STRING(100),
      allowNull: true,
    },

    payload: {
      type: DataTypes.JSON,
      allowNull: false,
    },

    status: {
      type: DataTypes.ENUM(
        "pending",
        "processing",
        "processed",
        "failed",
        "ignored"
      ),
      allowNull: false,
      defaultValue: "pending",
    },

    attempts: {
      type: DataTypes.INTEGER.UNSIGNED,
      allowNull: false,
      defaultValue: 0,
    },

    last_error: {
      type: DataTypes.TEXT,
      allowNull: true,
    },

    received_at: {
      type: DataTypes.DATE,
      allowNull: false,
      defaultValue: DataTypes.NOW,
    },

    processed_at: {
      type: DataTypes.DATE,
      allowNull: true,
    },
  },
  {
    sequelize,
    modelName: "PaymentWebhookEvent",
    tableName: "payment_webhook_events",
    timestamps: true,
    underscored: false,
  }
);

module.exports = PaymentWebhookEvent;
