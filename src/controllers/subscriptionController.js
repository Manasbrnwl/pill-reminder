const User = require("../models/User");
const { randomUUID } = require("node:crypto");
const { sendPushNotification } = require("../../utils/notifications");
const { addISTOffset } = require("../default/common");
const Razorpay = require("razorpay");
const {
  validatePaymentVerification
} = require("razorpay/dist/utils/razorpay-utils");
const Payment = require("../models/Payment");
require("dotenv").config();

const plans = [
  { id: "1", name: "Free", price: 0, duration: "15 days" },
  { id: "2", name: "Premium", price: 129, duration: "1 month", months: 1 },
  { id: "3", name: "Premium", price: 749, duration: "6 months", months: 6 },
  { id: "4", name: "Premium", price: 1299, duration: "1 year", months: 12 }
];

function quote(plan, user) {
  const points = user.streakCount ?? 0;
  if (!Number.isSafeInteger(points) || points < 0) throw Error("Invalid streak");
  return Math.max(0, plan.price * 100 - points * 50);
}

function gateway() {
  const key_id = process.env.RAZORPAY_KEY_ID;
  const key_secret = process.env.RAZORPAY_SECRET_KEY;
  if (!key_id || !key_secret) throw Error("Checkout disabled");
  return new Razorpay({ key_id, key_secret });
}

// Index creation is an explicit migration. Refuse checkout without replay protection.
async function requireIndexes() {
  const indexes = await Payment.collection.indexes();
  for (const field of ["orderId", "paymentId", "discountKey"]) {
    if (!indexes.some(i => i.unique && i.sparse && !i.partialFilterExpression &&
        Object.keys(i.key).length === 1 && i.key[field] === 1)) {
      throw Error("Payment migration required");
    }
  }
}

// Driver versions differ in what withTransaction returns. Only expose the
// final callback result after a successful commit, including on retries.
async function transaction(work) {
  let result;
  await Payment.db.transaction(async session => {
    result = await work(session);
  }, { readPreference: "primary", writeConcern: { w: "majority" } });
  return result;
}

const orderFormat = /^order_[a-zA-Z0-9]{1,64}$/;
const unavailable = res => res.status(503).json({
  success: false, valid: false, message: "Payment service unavailable"
});
const reject = res => res.status(400).json({ success: false, valid: false });

// @desc    Get subscription status
// @route   GET /api/subscription/status
// @access  Private
exports.getSubscriptionStatus = async (req, res) => {
  try {
    const user = await User.findById(req.user.id);
    if (!user) return res.sendStatus(404);
    if (!user.hasActiveSubscription()) user.subscription.status = "Expired";
    res.json({
      success: true,
      data: {
        subscription: user.subscription
      }
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: "Server error",
      error: process.env.NODE_ENV === "development" ? error.message : undefined
    });
  }
};

// A purchase can only be applied through verified checkout.
exports.upgradeSubscription = (req, res) => res.sendStatus(410);

exports.cancelSubscription = async (req, res) => {
  try {
    const user = await User.findOneAndUpdate({
      _id: req.user.id, "subscription.status": "Premium",
      "subscription.endDate": { $gt: new Date() }
    }, { $set: { "subscription.autoRenew": false } }, { new: true });
    if (!user) return res.sendStatus(409);
    return res.json({ success: true, data: { subscription: user.subscription } });
  } catch {
    return unavailable(res);
  }
};

exports.getSubscriptionTypes = async (req, res) => {
  try {
    const user = await User.findById(req.user.id);
    if (!user) return res.sendStatus(404);
    const subscriptionTypes = plans.map(plan => ({
      ...plan,
      ...(plan.months ? { discounted_price: quote(plan, user) / 100 } : {}),
      features: ["Access to all features", "Unlimited reminders", "Analytics", "View Dependents Analytics"]
    }));
    return res.json({ success: true, data: { subscriptionTypes } });
  } catch {
    return unavailable(res);
  }
};

function checkout(res, payment) {
  return res.json({
    id: payment.orderId, amount: payment.amountPaise, currency: payment.currency,
    receipt: payment.receipt, planId: payment.planId, key_id: process.env.RAZORPAY_KEY_ID
  });
}

exports.createPayment = async (req, res) => {
  const body = req.body || {};
  const plan = plans.find(p => p.months && p.id === body.planId);
  if (!plan || Object.keys(body).length !== 1) return reject(res);
  try {
    const client = gateway();
    await requireIndexes();
    // Verify transaction support before requesting an external order.
    const user = await transaction(session =>
      User.findById(req.user.id).session(session).exec());
    if (!user) return res.sendStatus(404);
    const amount = quote(plan, user);
    if (amount < 100) return res.sendStatus(409);
    const discountKey = amount < plan.price * 100
      ? String(user._id) + ":" + user.streakChange.getTime() : undefined;
    if (discountKey) {
      const prior = await Payment.findOne({ user: req.user.id, discountKey });
      if (prior) {
        if (prior.state !== "pending" || prior.planId !== plan.id ||
            prior.currency !== "INR" || prior.months !== plan.months ||
            prior.amountPaise !== amount) return res.sendStatus(409);
        return checkout(res, prior);
      }
    }
    const receipt = randomUUID();
    const order = await client.orders.create({ amount, currency: "INR", receipt });
    if (typeof order.id !== "string" || !orderFormat.test(order.id) ||
        order.amount !== amount || order.currency !== "INR" ||
        order.receipt !== receipt || order.status !== "created") return unavailable(res);
    const payment = await Payment.create({
      user: req.user.id, orderId: order.id, receipt, amountPaise: amount,
      amount: String(amount / 100), currency: "INR", planId: plan.id,
      plan: plan.duration, months: plan.months, state: "pending", discountKey
    });
    return checkout(res, payment);
  } catch (error) {
    return error.code === 11000 ? res.sendStatus(409) : unavailable(res);
  }
};

function matchesCapture(remote, order, paymentId) {
  return remote.id === paymentId && remote.order_id === order.orderId &&
    remote.status === "captured" && remote.captured === true &&
    remote.currency === order.currency && remote.amount === order.amountPaise &&
    remote.amount_refunded === 0 && remote.refund_status === null;
}

async function applyPurchase(order, paymentId) {
  return transaction(async session => {
    const now = new Date();
    const claimed = await Payment.findOneAndUpdate({
      _id: order._id, user: order.user, orderId: order.orderId, state: "pending",
      planId: order.planId, months: order.months, amountPaise: order.amountPaise,
      currency: order.currency, paymentId: { $exists: false }
    }, { $set: { state: "applied", paymentId, appliedAt: now } }, { session });
    if (!claimed) return null;
    const user = await User.findById(order.user).session(session).exec();
    if (!user) throw Error("Missing account");
    const sub = user.subscription;
    const active = user.hasActiveSubscription();
    const base = active ? sub.endDate.getTime() : now.getTime();
    if (!active || sub.status !== "Premium") sub.startDate = now;
    sub.status = "Premium";
    sub.endDate = new Date(base + order.months * 30 * 86400000);
    user.streakCount = 0;
    // Reminder timestamps still use the legacy shifted clock.
    user.streakChange = addISTOffset(now);
    await user.save({ session });
    return { token: user.fcmToken };
  });
}

exports.verifyPayment = async (req, res) => {
  const body = req.body || {};
  const { order_id, payment_id, signature } = body;
  if (Object.keys(body).length !== 3 ||
      typeof order_id !== "string" || !orderFormat.test(order_id) ||
      typeof payment_id !== "string" || !/^pay_[a-zA-Z0-9]{1,64}$/.test(payment_id) ||
      typeof signature !== "string" || !/^[a-f0-9]{64}$/.test(signature)) return reject(res);
  try {
    const client = gateway();
    const filter = { user: req.user.id, orderId: order_id };
    const order = await Payment.findOne(filter);
    if (!order || !plans.some(p => p.months && p.id === order.planId && p.months === order.months) ||
        order.currency !== "INR" || !Number.isSafeInteger(order.amountPaise) ||
        order.amountPaise < 100) return reject(res);
    const valid = validatePaymentVerification(
      { order_id: order.orderId, payment_id }, signature, process.env.RAZORPAY_SECRET_KEY
    );
    if (valid !== true) return reject(res);
    if (order.state === "applied" && order.paymentId === payment_id) {
      return res.json({ valid: true, alreadyApplied: true });
    }
    if (order.state !== "pending") return reject(res);
    await requireIndexes();
    const remote = await client.payments.fetch(payment_id);
    if (!matchesCapture(remote, order, payment_id)) return reject(res);
    const result = await applyPurchase(order, payment_id);
    if (!result) {
      const prior = await Payment.findOne({ ...filter, state: "applied", paymentId: payment_id });
      return prior ? res.json({ valid: true, alreadyApplied: true }) : reject(res);
    }
    if (result.token) {
      try {
        await sendPushNotification(result.token, {
          title: "Subscription Upgrade Confirmation",
          body: "Your premium subscription has been updated.", type: "subscription"
        });
      } catch {
        // Delivery failure must never retry a committed grant.
      }
    }
    return res.json({ valid: true });
  } catch (error) {
    return error.code === 11000 ? reject(res) : unavailable(res);
  }
};
