
"use strict";

module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.addColumn(
      "bookings",
      "payment_expires_at",
      {
        type: Sequelize.DATE,
        allowNull: true,
        comment: "UTC deadline for pending payment",
      }
    );

    await queryInterface.addIndex(
      "bookings",
      ["status", "payment_expires_at"],
      {
        name: "idx_bookings_status_payment_expiry",
      }
    );
  },

  async down(queryInterface) {
    await queryInterface.removeIndex(
      "bookings",
      "idx_bookings_status_payment_expiry"
    );

    await queryInterface.removeColumn(
      "bookings",
      "payment_expires_at"
    );
  },
};

