"use strict";

const statuses = "'created', 'authorized', 'captured', 'failed', 'refunded', 'partially_refunded'";

module.exports = {
  async up(queryInterface) {
    // Fail on duplicate bookings rather than deleting or merging financial records.
    await queryInterface.sequelize.query(`ALTER TABLE payments
      ADD UNIQUE KEY uq_payments_booking_id (booking_id),
      MODIFY COLUMN razorpay_order_id VARCHAR(100) NULL,
      MODIFY COLUMN status ENUM('creating', ${statuses}) NOT NULL DEFAULT 'created'`);
  },

  async down(queryInterface) {
    const [rows] = await queryInterface.sequelize.query(
      "SELECT id FROM payments WHERE razorpay_order_id IS NULL OR status = 'creating' LIMIT 1"
    );
    if (rows.length) throw new Error("Resolve pending payment order attempts before rolling back");
    await queryInterface.sequelize.query(`ALTER TABLE payments
      DROP INDEX uq_payments_booking_id,
      MODIFY COLUMN razorpay_order_id VARCHAR(100) NOT NULL,
      MODIFY COLUMN status ENUM(${statuses}) NOT NULL DEFAULT 'created'`);
  },
};
