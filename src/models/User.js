const mongoose = require("mongoose");
const bcrypt = require("bcrypt");
const { addHoursToDate } = require("../default/common");

const UserSchema = new mongoose.Schema(
  {
    firebaseUid: {
      type: String,
      unique: true,
      sparse: true
    },
    name: {
      type: String,
      required: [true, "Please add a name"]
    },
    email: {
      type: String,
      required: [true, "Please add an email"],
      unique: true,
      match: [
        /^\w+([\.-]?\w+)*@\w+([\.-]?\w+)*(\.\w{2,3})+$/,
        "Please add a valid email"
      ]
    },
    password: {
      type: String,
      required: [true, "Please add a password"],
      minlength: 6,
      select: false
    },
    phone: {
      type: String,
      match: [
        /^(\+91)?[6-9]\d{9}$/,
        "Please add a valid phone number in E.164 format (e.g., +919876543210)"
      ]
    },
    role: {
      type: String,
      enum: ["user", "admin"],
      default: "user"
    },
    jwtToken: {
      type: String,
      select: false,
      default: null
    },
    // FCM token for push notifications
    fcmToken: {
      type: String,
      default: null
    },
    // Subscription fields
    subscription: {
      status: {
        type: String,
        enum: ["Free", "Premium", "Expired"],
        default: "Free"
      },
      startDate: {
        type: Date,
        default: Date.now
      },
      endDate: {
        type: Date,
        default: () => {
          return addHoursToDate(24 * 15);
        }
      },
      autoRenew: {
        type: Boolean,
        default: false
      },
      paymentMethod: {
        type: String,
        enum: ["none", "card", "upi", "netbanking"],
        default: "none"
      }
    },
    // The dependent owns the grant. Legacy parent/dependents are never consulted.
    caregiver: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
    invitation: {
      caregiver: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
      expires: Date,
      id: String
    },
    otpPurpose: { type: String, enum: ["login", "reset"], select: false },
    otpAttempts: { type: Number, select: false },
    otpAttemptsUntil: { type: Date, select: false },
    otpSends: { type: Number, select: false },
    otpSendsUntil: { type: Date, select: false },
    notificationPreferences: {
      email: {
        type: Boolean,
        default: false
      },
      push: {
        type: Boolean,
        default: true
      },
      sms: {
        type: Boolean,
        default: false
      }
    },
    // Streak count - days in a row all reminders were taken
    streakCount: {
      type: Number,
      default: 0
    },
    streakChange: {
      type: Date,
      default: () => {
        const now = new Date();
        const istOffset = 5.5 * 60 * 60 * 1000;
        return new Date(now.getTime() + istOffset);
      }
    },
    // OTP fields for OTP-based login
    otp: {
      type: String,
      select: false
    },
    otpExpiry: {
      type: Date,
      select: false
    },
    createdAt: {
      type: Date,
      default: () => {
        const now = new Date();
        const istOffset = 5.5 * 60 * 60 * 1000;
        return new Date(now.getTime() + istOffset);
      }
    }
  },
  {
    toJSON: { virtuals: true },
    toObject: { virtuals: true }
  }
);

// Encrypt password using bcrypt
// Mongoose 9 no longer passes next() to pre hooks; the returned promise is awaited.
UserSchema.pre("save", async function () {
  // Only hash password if it's modified (or new)
  if (this.isModified("password") && this.password) {
    const salt = await bcrypt.genSalt(10);
    this.password = await bcrypt.hash(this.password, salt);
  }

  // Hash OTP if it's modified
  if (this.isModified("otp") && this.otp) {
    const salt = await bcrypt.genSalt(10);
    this.otp = await bcrypt.hash(this.otp, salt);
  }

  // Derive expiry on reads. An unrelated stale save must not undo a renewal.
});

// Match user entered password to hashed password in database
UserSchema.methods.matchPassword = async function (enteredPassword) {
  return await bcrypt.compare(enteredPassword, this.password);
};

// Match OTP
UserSchema.methods.matchOTP = async function (enteredOTP) {
  return await bcrypt.compare(enteredOTP, this.otp);
};

// Check if OTP is expired
UserSchema.methods.isOTPExpired = function () {
  return Date.now() > this.otpExpiry;
};

// Check if subscription is active
UserSchema.methods.hasActiveSubscription = function () {
  return (
    (this.subscription.status === "Premium" ||
      this.subscription.status === "Free") &&
    this.subscription.endDate > new Date()
  );
};

module.exports = mongoose.model("User", UserSchema);
