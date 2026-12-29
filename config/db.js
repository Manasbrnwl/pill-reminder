const mongoose = require("mongoose");

// One connection per process, reused by every request in a warm function.
// Callers decide what a failure means: the server exits, a request gets a 503.
let connecting = null;

const connectDB = () => {
  if (mongoose.connection.readyState === 1) return Promise.resolve(mongoose.connection);
  if (!connecting) {
    connecting = mongoose
      .connect(process.env.MONGODB_URI, { serverSelectionTimeoutMS: 10000 })
      .then((conn) => {
        console.log(`MongoDB Connected: ${conn.connection.host}`);
        return conn.connection;
      })
      .catch((error) => {
        connecting = null;
        console.error(`MongoDB connection failed: ${error.message}`);
        throw error;
      });
  }
  return connecting;
};

module.exports = connectDB;
