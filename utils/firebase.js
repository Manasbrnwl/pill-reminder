// firebase-admin 14 removed the namespaced API (admin.apps, admin.credential,
// admin.auth()), so use the modular entry points.
const { initializeApp, getApps, cert } = require("firebase-admin/app");
const { getAuth } = require("firebase-admin/auth");
const { getMessaging } = require("firebase-admin/messaging");
const logger = require("./logger");
require("dotenv").config();

// Keep the old admin-like shape so callers can still use .auth() and .messaging().
const wrap = (app) => ({
  app,
  auth: () => getAuth(app),
  messaging: () => getMessaging(app)
});

// Initialize Firebase Admin SDK
const initializeFirebase = () => {
  try {
    // Check if Firebase is already initialized
    const existing = getApps();
    if (existing.length) {
      return wrap(existing[0]);
    }

    // Initialize the app with service account credentials
    const app = initializeApp({
      credential: cert({
        projectId: process.env.FIREBASE_PROJECT_ID,
        clientEmail: process.env.FIREBASE_CLIENT_EMAIL,
        privateKey: process.env.FIREBASE_PRIVATE_KEY?.replace(/\\n/g, "\n")
      })
    });

    logger.info("Firebase Admin SDK initialized successfully");
    return wrap(app);
  } catch (error) {
    logger.error(`Firebase initialization error: ${error.message}`);
    throw error;
  }
};

// Get Firebase Admin instance
const getFirebaseAdmin = (() => {
  let firebaseAdmin = null;
  return () => {
    if (!firebaseAdmin) {
      firebaseAdmin = initializeFirebase();
    }
    return firebaseAdmin;
  };
})();

/**
 * Send FCM notification to a specific user
 * @param {string} fcmToken - User's FCM token
 * @param {object} notification - Notification data
 * @returns {Promise<boolean>} - Success status
 */
const sendFCMNotification = async (fcmToken, notification) => {
  try {
    if (!fcmToken) {
      logger.warn("No FCM token provided for notification");
      return false;
    }

    const admin = getFirebaseAdmin();

    const message = {
      token: fcmToken,
      data: {
        title: notification.title,
        body: notification.body,
        reminderId: notification.reminderId.toString(),
        type: notification.type
      }
    };

    const response = await admin.messaging().send(message);
    logger.info(`FCM notification sent successfully: ${response}`);
    return true;
  } catch (error) {
    logger.error(`FCM notification error: ${error.message}`);
    return false;
  }
};

module.exports = {
  getFirebaseAdmin,
  sendFCMNotification
};
