// Close in dependency order, attempting every resource even when one close fails.
const closeResources = async (closers, timeoutMs = 30000) => {
  const timeout = setTimeout(() => process.exit(1), timeoutMs);
  timeout.unref();
  const errors = [];
  try {
    for (const close of closers) {
      try { await close(); }
      catch (error) { errors.push(error); }
    }
    if (errors.length) throw new AggregateError(errors, "Resource shutdown failed");
  } finally {
    clearTimeout(timeout);
  }
};

module.exports = { closeResources };
