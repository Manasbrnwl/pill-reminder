const winston = require("winston");
const path = require("path");

// Define log levels
const levels = {
  error: 0,
  warn: 1,
  info: 2,
  http: 3,
  debug: 4
};

// Define log colors
const colors = {
  error: "red",
  warn: "yellow",
  info: "green",
  http: "magenta",
  debug: "blue"
};

// Add colors to winston
winston.addColors(colors);

// Custom format
const format = winston.format.combine(
  winston.format.timestamp({ format: "YYYY-MM-DD HH:mm:ss:ms" }),
  winston.format.colorize({ all: true }),
  winston.format.printf(
    (info) => `${info.timestamp} ${info.level}: ${info.message}`
  )
);

// Define which transports the logger must use
// Vercel's filesystem is read-only and its logs come from stdout, so the
// log files are written only when running elsewhere.
const transports = [new winston.transports.Console()];
if (!process.env.VERCEL) {
  transports.push(
    new winston.transports.File({
      filename: path.join("logs", "error.log"),
      level: "error"
    }),
    new winston.transports.File({ filename: path.join("logs", "all.log") })
  );
}

// Create the logger
const logger = winston.createLogger({
  level: process.env.NODE_ENV === "development" ? "debug" : "info",
  levels,
  format,
  transports
});

module.exports = logger;
