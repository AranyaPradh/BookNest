const getPaymentDeadline = (booking) => {
  if (!booking.payment_expires_at || !booking.slot_start_at) return null;

  const deadline = Math.min(
    new Date(booking.payment_expires_at).getTime(),
    new Date(booking.slot_start_at).getTime()
  );
  return Number.isFinite(deadline) ? deadline : null;
};

module.exports = { getPaymentDeadline };
