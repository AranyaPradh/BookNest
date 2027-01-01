const { DataTypes } = require("sequelize");
const sequelize = require("../config/db");

const Provider = sequelize.define(
  "Provider",
  {
    id: {
      type: DataTypes.BIGINT,
      autoIncrement: true,
      primaryKey: true
    },

    owner_id: {
      type: DataTypes.BIGINT,
      allowNull: false,
      unique: true,
      references: {
        model: "users",
        key: "id"
      }
    },

    business_name: {
      type: DataTypes.STRING(150),
      allowNull: false
    },

    description: {
      type: DataTypes.TEXT,
      allowNull: true
    },

    phone: {
      type: DataTypes.STRING(20),
      allowNull: false
    },

    address: {
      type: DataTypes.TEXT,
      allowNull: false
    },

    timezone: {
      type: DataTypes.STRING(64),
      allowNull: false,
      defaultValue: "Asia/Kolkata",
      validate: {
        isIn: [["Asia/Kolkata"]]
      }
    },

    status: {
      type: DataTypes.ENUM(
        "pending",
        "approved",
        "rejected",
        "suspended"
      ),
      allowNull: false,
      defaultValue: "pending"
    }
  },
  {
    tableName: "providers",
    timestamps: true,
    underscored: true
  }
);

module.exports = Provider;
