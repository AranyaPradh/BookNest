
const { DataTypes } = require("sequelize");
const sequelize = require("../config/db");

const ProviderAvailabilityBlock = sequelize.define(
  "ProviderAvailabilityBlock",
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

    service_id: {
      type: DataTypes.BIGINT,
      allowNull: true,
    },

    resource_id: {
      type: DataTypes.BIGINT,
      allowNull: true,
    },

    block_date: {
      type: DataTypes.DATEONLY,
      allowNull: false,
    },

    start_time: {
      type: DataTypes.TIME,
      allowNull: true,
    },

    end_time: {
      type: DataTypes.TIME,
      allowNull: true,
    },

    reason: {
      type: DataTypes.STRING(255),
      allowNull: true,
    },
  },
  {
    tableName: "provider_availability_blocks",
    timestamps: true,
    indexes: [
      {
        name: "idx_availability_blocks_provider_date",
        fields: ["provider_id", "block_date"],
      },
      {
        name: "idx_availability_blocks_service_date",
        fields: ["service_id", "block_date"],
      },
      {
        name: "idx_availability_blocks_resource_date",
        fields: ["resource_id", "block_date"],
      },
    ],
  }
);

module.exports = ProviderAvailabilityBlock;
