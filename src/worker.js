// The long-running half of the backend: BullMQ workers that send each reminder
// at its time, and the hourly refresh that queues the next 48 hours.
// Runs as the Vercel daemon "reminder-worker" (see Dockerfile and vercel.json).
require("dotenv").config();

const connectDB = require("../config/db");
const logger = require("../utils/logger");
const { getFirebaseAdmin } = require("../utils/firebase");
const {
  initializeQueues,
  initializeReminders,
  startWorkers,
  stopWorkers
} = require("../utils/queueService");
const { scheduleHourly } = require("../utils/scheduleHourly");

let stopping = false;
let cancelHourly = () => {};

const main = async () => {
  getFirebaseAdmin();
  await connectDB();
  initializeQueues();
  startWorkers();

  const count = await initializeReminders();
  logger.info(`Worker ready: queued ${count} reminders for the next 2 days`);

  cancelHourly = scheduleHourly(async () => {
    const refreshCount = await initializeReminders();
    logger.info(`Hourly refresh: queued ${refreshCount} reminders`);
  });
};

// Vercel sends SIGTERM on a new production deploy or scale-down and waits
// 30 seconds: stop taking jobs, let the running ones finish, then exit.
const shutdown = async (signal) => {
  if (stopping) return;
  stopping = true;
  logger.info(`${signal} received: stopping workers`);
  cancelHourly();
  try {
    await stopWorkers();
  } catch (error) {
    logger.error(`Error while stopping workers: ${error.message}`);
  }
  process.exit(0);
};
process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));

process.on("unhandledRejection", (err) => {
  logger.error(`Unhandled rejection in worker: ${err?.message || err}`);
  process.exit(1);
});

main().catch((error) => {
  logger.error(`Worker failed to start: ${error.message}`);
  process.exit(1);
});
