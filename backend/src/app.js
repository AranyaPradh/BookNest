const express = require("express");
const cors = require("cors");
const helmet = require("helmet");
const cookieParser = require("cookie-parser");
const env = require("./config/env");
const path = require("node:path");

const authRoutes = require("./routes/auth.routes");
const providerRoutes = require("./routes/provider.routes");
const adminRoutes = require("./routes/admin.routes");
const serviceRoutes = require("./routes/service.routes");
const workingHoursRoutes = require("./routes/working-hours.routes");
const resourceRoutes = require("./routes/resource.routes");
const slotSettingRoutes = require("./routes/slot-setting.routes");
const serviceResourceRoutes = require(
  "./routes/service-resource.routes"
);
const availabilityBlockRoutes = require(
  "./routes/availability-block.routes"
);
const availabilityRoutes = require(
  "./routes/availability.routes"
);
const slotHoldRoutes = require(
  "./routes/slot-hold.routes"
);
const bookingRoutes = require("./routes/booking.routes");
const paymentRoutes = require("./routes/payment.routes");
const paymentWebhookRoutes = require("./routes/payment-webhook.routes");
const sequelize = require("./config/db");
const errorHandler = require("./middlewares/error.middleware");

const app = express();

app.use(helmet());
app.use(cors({ origin: env.FRONTEND_ORIGIN, credentials: true }));
app.use(cookieParser());
// Razorpay signatures require the original bytes, before JSON parsing or JWT authentication.
app.use("/api/v1/payments/webhook", paymentWebhookRoutes);
app.use(express.json());

// Health check API
app.get("/api/v1/health", (req, res) => {
  res.status(200).json({
    success: true,
    message: "BookNest API is running successfully"
  });
});

app.get("/api/v1/ready", async (req, res) => {
  try {
    await sequelize.authenticate();
    res.status(200).json({ success: true, message: "Database is ready" });
  } catch {
    res.status(503).json({ success: false, message: "Database unavailable" });
  }
});

app.use("/api/v1/auth", authRoutes);
app.use("/api/v1/providers", providerRoutes);
app.use("/api/v1/admin", adminRoutes);
app.use("/api/v1/provider/services", serviceRoutes);
app.use("/api/v1/provider/working-hours", workingHoursRoutes);
app.use("/api/v1/provider/resources", resourceRoutes);
app.use("/api/v1/provider/services", slotSettingRoutes);
app.use(
  "/api/v1/provider/services",
  serviceResourceRoutes
);
app.use("/api/v1/provider/availability-blocks", availabilityBlockRoutes);
app.use("/api/v1/availability", availabilityRoutes);
app.use(
  "/api/v1/holds",
  slotHoldRoutes
);
app.use("/api/v1/bookings", bookingRoutes);
app.use("/api/v1/payments", paymentRoutes);



if (process.env.NODE_ENV !== "production") {
  app.get("/razorpay-test", (req, res) => {
    // Preserve the opener relationship for Razorpay authentication popups.
    res.setHeader(
      "Cross-Origin-Opener-Policy",
      "same-origin-allow-popups"
    );

    // CSP exception for the local Razorpay demo only.
    // Never apply this policy globally.

    res.setHeader(
      "Content-Security-Policy",
      [
        "default-src 'self'",
        "script-src 'self' 'unsafe-inline' https://checkout.razorpay.com",
        "style-src 'self' 'unsafe-inline' https://checkout.razorpay.com",
        "connect-src 'self' https://api.razorpay.com https://checkout.razorpay.com",
        "frame-src https://api.razorpay.com https://checkout.razorpay.com",
        "img-src 'self' data: https://*.razorpay.com",
        "font-src 'self' data: https://*.razorpay.com",
      ].join("; ")
    );

    return res.sendFile(
      path.join(
        __dirname,
        "../public/razorpay-test.html"
      )
    );
  });
}




app.use((req, res) => {
  res.status(404).json({ success: false, message: "Route not found" });
});

app.use(errorHandler);

module.exports = app;
