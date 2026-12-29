const mongoose = require("mongoose");

const PaymentSchema = new mongoose.Schema(
  {
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true
    },
    // Legacy rows have no provider IDs and are never eligible for fulfillment.
    orderId: { type: String, required: true, immutable: true },
    paymentId: String,
    receipt: { type: String, required: true, immutable: true },
    planId: { type: String, required: true, immutable: true },
    months: { type: Number, required: true, immutable: true },
    amountPaise: { type: Number, required: true, immutable: true },
    currency: { type: String, enum: ["INR"], required: true, immutable: true },
    discountKey: { type: String, immutable: true },
    state: { type: String, enum: ["pending", "applied"], required: true },
    appliedAt: Date,
    // Rupee string retained for the existing admin view.
    amount: {
      type: String,
      required: true
    },
    plan: {
      type: String,
      required: false
    },
    createdAt: { type: Date, default: Date.now }
  },
  {
    autoIndex: false,
    toJSON: { virtuals: true },
    toObject: { virtuals: true }
  }
);

PaymentSchema.index({ user: 1 });
for (const field of ["orderId", "paymentId", "discountKey"]) {
  PaymentSchema.index({ [field]: 1 }, { unique: true, sparse: true });
}

module.exports = mongoose.model("Payment", PaymentSchema);
