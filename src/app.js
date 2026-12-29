// The HTTP API on its own: no queue workers, no timers, no listen().
// Used by the Vercel function (api/index.js) and by the local server (src/index.js).
require("dotenv").config();

const express = require("express");
const cors = require("cors");
const helmet = require("helmet");
const rateLimit = require("express-rate-limit");
const morgan = require("morgan");
const connectDB = require("../config/db");
const { sanitizeRequest } = require("./middleware/sanitize");
const logger = require("../utils/logger");
const { getFirebaseAdmin } = require("../utils/firebase");

// Initialize Firebase Admin SDK
getFirebaseAdmin();

const app = express();

// On Vercel every request arrives through its proxy; trust one hop so the
// rate limiter keys on the caller's address, not the proxy's.
if (process.env.VERCEL) app.set("trust proxy", 1);

// Body parser
app.use(express.json());

// Enable CORS
app.use(cors());

// Set security headers
app.use(helmet());

// Prevent XSS attacks and HTTP parameter pollution (replaces xss-clean and hpp)
app.use(sanitizeRequest);

const limiter = rateLimit({
  windowMs: 10 * 60 * 1000, // 10 minutes
  max: 100 // limit each IP to 100 requests per windowMs
});
app.use(limiter);

// Dev logging middleware
if (process.env.NODE_ENV === "development") {
  app.use(morgan("dev"));
}

// Basic route
app.get("/", (req, res) => {
  res.send("Medicine Reminder API is running");
});

// Routes
app.get("/remote", (req, res) => {
  return res.json(process.env.REMOTE);
});
app.get("/subscription", (req, res) => {
  return res.json(process.env.SUBSCRIPTION_FLAG);
});

// Every API route needs the database. The connection is made once per
// process and reused; if it can't be made, answer 503 instead of crashing.
app.use("/api", async (req, res, next) => {
  try {
    await connectDB();
    next();
  } catch (error) {
    logger.error(`Database unavailable: ${error.message}`);
    res.status(503).json({ success: false, message: "Service temporarily unavailable" });
  }
});

app.use("/api/users", require("./routes/userRoutes"));
app.use("/api/medicines", require("./routes/medicineRoutes"));
app.use("/api/reminders", require("./routes/reminderRoutes"));
app.use("/api/subscription", require("./routes/subscriptionRoutes"));
app.use("/api/admin", require("./routes/adminRoutes"));

module.exports = app;
