const express = require("express");
const {
  getSubscriptionTypes,
  getSubscriptionStatus,
  upgradeSubscription,
  cancelSubscription,
  createPayment,
  verifyPayment
} = require("../controllers/subscriptionController");
const { protect } = require("../middleware/auth");

const router = express.Router();

// Expired users must still be able to purchase access
router.use(protect);

// Subscription routes
router.get("/", getSubscriptionTypes);
router.get("/status", getSubscriptionStatus);
router.post("/upgrade", upgradeSubscription);
router.post("/cancel", cancelSubscription);
router.post("/create-payment-order", createPayment);
router.post("/verify-payment", verifyPayment);

module.exports = router;
