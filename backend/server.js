const env = require("./src/config/env");
const app = require("./src/app.js");
const sequelize = require("./src/config/db.js");
const { closeQueues } = require("./src/config/redis");
const { closeResources } = require("./src/utils/close-resources");

let server;
let shuttingDown = false;

async function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`${signal}: shutting down`);
  try {
    await closeResources([
      () => server && new Promise((resolve, reject) => {
        server.close((error) => error ? reject(error) : resolve());
      }),
      closeQueues,
      () => sequelize.close(),
    ], 10000);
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
    if (shuttingDown) return;
    console.error("Server startup failed:", error.message);
    process.exitCode = 1;
    await shutdown("Startup failure");
  }
}

startServer();
