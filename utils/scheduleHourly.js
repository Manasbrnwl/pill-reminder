const logger = require("./logger");

// Run task at the start of each hour. Returns a function that stops it.
// (node-schedule was removed: its cron-parser dependency is vulnerable.)
const scheduleHourly = (task) => {
  let interval;
  const run = () =>
    task().catch((error) => logger.error(`Scheduled refresh failed: ${error.message}`));
  const nextHour = new Date();
  nextHour.setMinutes(60, 0, 0);
  const timeout = setTimeout(() => {
    run();
    interval = setInterval(run, 60 * 60 * 1000);
  }, nextHour.getTime() - Date.now());
  return () => {
    clearTimeout(timeout);
    clearInterval(interval);
  };
};

module.exports = { scheduleHourly };
