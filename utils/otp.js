const { randomInt } = require("node:crypto");
const bcrypt = require("bcrypt");
const User = require("../src/models/User");
const { sendEmailNotification } = require("./notifications");

const invalid = () => ({ success: false, message: "Invalid or unavailable code" });
const purposes = ["login", "reset"];
const clearCode = { $unset: { otp: 1, otpExpiry: 1, otpPurpose: 1 } };

// A conditional reset followed by an atomic reservation. No resend, restart,
// or second worker can replenish a live account window.
async function reserve(filter, counter, limit) {
  const now = new Date();
  const until = counter + "Until";
  await User.updateOne({
    ...filter,
    $or: [{ [until]: null }, { [until]: { $lte: now } }]
  }, { $set: { [counter]: 0, [until]: new Date(now.getTime() + 15 * 60000) } });
  return User.findOneAndUpdate({
    ...filter, [until]: { $gt: now }, [counter]: { $lt: limit }
  }, { $inc: { [counter]: 1 } }, { new: true }).select("+otp");
}

exports.generateAndSaveOTP = async (email, purpose) => {
  if (typeof email !== "string" || !purposes.includes(purpose)) return invalid();
  const user = await reserve({ email, firebaseUid: null }, "otpSends", 3);
  if (!user) return invalid();
  const code = String(randomInt(100000, 1000000));
  // Query updates bypass the document save hook. Store only the bcrypt hash.
  const otp = await bcrypt.hash(code, 10);
  const identity = { _id: user._id, email, firebaseUid: null };
  const saved = await User.findOneAndUpdate(identity, {
    $set: { otp, otpPurpose: purpose, otpExpiry: new Date(Date.now() + 600000) }
  });
  if (!saved) return invalid();
  const label = purpose === "login" ? "Login" : "Password reset";
  const sent = await sendEmailNotification(email, label + " OTP",
    label + " code: " + code + ". It expires in 10 minutes.").catch(() => false);
  if (!sent) {
    await User.updateOne({ ...identity, otp }, clearCode);
    return invalid();
  }
  return { success: true, message: "Code sent", userId: user._id };
};

exports.verifyOTP = async (userId, code, purpose) => {
  if (typeof userId !== "string" || !/^[a-f0-9]{24}$/i.test(userId) ||
      typeof code !== "string" || !/^\d{6}$/.test(code) ||
      !purposes.includes(purpose)) return invalid();
  const filter = { _id: userId, firebaseUid: null, otpPurpose: purpose };
  const user = await reserve({ ...filter, otpExpiry: { $gt: new Date() } }, "otpAttempts", 5);
  if (!user?.otp || !await user.matchOTP(code)) return invalid();
  const verified = await User.findOneAndUpdate({
    ...filter, email: user.email, otp: user.otp, otpExpiry: { $gt: new Date() }
  }, clearCode, { new: true });
  return verified ? { success: true, user: verified } : invalid();
};
