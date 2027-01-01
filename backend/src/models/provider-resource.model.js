
const { DataTypes } = require("sequelize");
const sequelize = require("../config/db");

const ProviderResource = sequelize.define(
  "ProviderResource",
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

    name: {
      type: DataTypes.STRING(150),
      allowNull: false,
    },

    resource_type: {
      type: DataTypes.ENUM(
        "staff",
        "room",
        "court",
        "equipment",
        "other"
      ),
      allowNull: false,
    },

    is_active: {
      type: DataTypes.BOOLEAN,
      allowNull: false,
      defaultValue: true,
    },
  },
  {
    tableName: "provider_resources",
    timestamps: true,
    indexes: [
      {
        fields: ["provider_id", "resource_type"],
      },
    ],
  }
);

module.exports = ProviderResource;
