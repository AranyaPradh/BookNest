const env = require("./src/config/env");
const app = require("./src/app.js");
const sequelize = require("./src/config/db.js");

let server;
let shuttingDown = false;

async function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`${signal}: shutting down`);
  const timeout = setTimeout(() => process.exit(1), 10000);
  timeout.unref();

  try {
    if (server) {
      await new Promise((resolve, reject) => {
        server.close((error) => error ? reject(error) : resolve());
      });
    }
    await sequelize.close();
    clearTimeout(timeout);
  } catch (error) {
    console.error("Shutdown failed:", error.message);
    process.exit(1);
  }
}

process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));

async function startServer() {
  try {
    await sequelize.authenticate();
    if (shuttingDown) return;

    console.log("MySQL connected successfully");

    server = app.listen(env.PORT, () => {
      console.log(`BookNest server running on port ${env.PORT}`);
    });
    server.on("error", (error) => {
      console.error("Server failed:", error.message);
      process.exitCode = 1;
      shutdown("Server error");
    });
  } catch (error) {
    console.error("Server startup failed:", error.message);
    process.exit(1);
  }
}

startServer();
