// Local and single-server use: the API and the reminder worker in one process.
// On Vercel the two run separately: api/index.js (functions) and src/worker.js (daemon).
const app = require("./app");
const connectDB = require("../config/db");
const { connectRedis } = require("../config/redis");
const logger = require("../utils/logger");
const {
  initializeQueues,
  initializeReminders,
  startWorkers
} = require("../utils/queueService");
const { scheduleHourly } = require("../utils/scheduleHourly");

const initializeApp = async () => {
  try {
    await connectDB();
    await connectRedis();
    initializeQueues();
    startWorkers();

    const count = await initializeReminders();
    logger.info(`Initialized ${count} reminders on startup`);

    // Refresh reminders at the top of every hour (this also covers the old
    // midnight refresh).
    scheduleHourly(async () => {
      const refreshCount = await initializeReminders();
      logger.info(`Hourly refresh: Initialized ${refreshCount} reminders`);
    });

    const PORT = process.env.PORT || 3000;
    app.listen(PORT, () => {
      logger.info(`Server running on port ${PORT}`);
    });
  } catch (error) {
    logger.error(`Application initialization failed: ${error.message}`);
    logger.error(`Error stack: ${error.stack}`);
    process.exit(1);
  }
};

// Handle unhandled promise rejections
process.on("unhandledRejection", (err) => {
  logger.error(`Error: ${err.message}`);
  process.exit(1);
});

initializeApp();
