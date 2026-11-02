const errorHandler = (error, req, res, next) => {
  if (res.headersSent) return next(error);

  const status = error.statusCode || error.status;
  const statusCode = Number.isInteger(status) && status >= 400 && status < 600
    ? status
    : 500;

  if (statusCode >= 500) console.error(error);

  let message = statusCode >= 500 ? "Internal server error" : error.message;
  if (error.type === "entity.parse.failed") message = "Invalid JSON body";
  if (error.type === "entity.too.large") message = "Request body too large";

  res.status(statusCode).json({ success: false, message });
};

module.exports = errorHandler;
