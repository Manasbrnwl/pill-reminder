const User = require("../models/User");
const jwt = require("jsonwebtoken");
const { generateAndSaveOTP, verifyOTP } = require("../../utils/otp");
const { getFirebaseAdmin } = require("../../utils/firebase");

// Generate JWT token
const generateToken = (id) => {
  return jwt.sign({ id, sessionVersion: 2 }, process.env.JWT_SECRET, {
    jwtid: require("node:crypto").randomUUID(),
    expiresIn: "30d"
  });
};

// @desc    Register a new user
// @route   POST /api/users
// @access  Public
exports.registerUser = async (req, res) => {
  try {
    const { name, email, password, phone, notificationPreferences } = req.body;

    if (typeof email !== "string" || !email.trim() || typeof password !== "string" || !password) {
      return res.status(400).json({ success: false, message: "Email and password required" });
    }

    // Check if user already exists
    const userExists = await User.findOne({ email });
    if (userExists) {
      return res.status(400).json({
        success: false,
        message: "User already exists"
      });
    }

    // Create user
    const user = await User.create({
      name,
      email,
      password,
      phone,
      notificationPreferences: notificationPreferences || undefined
    });

    const token = generateToken(user._id);
    user.jwtToken = token;
    await user.save();

    if (user) {
      res.status(201).json({
        success: true,
        data: {
          _id: user._id,
          name: user.name,
          email: user.email,
          phone: user.phone,
          role: user.role,
          notificationPreferences: user.notificationPreferences,
          token
        }
      });
    } else {
      res.status(400).json({
        success: false,
        message: "Invalid user data"
      });
    }
  } catch (error) {
    res.status(500).json({
      success: false,
      message: "Server error",
      error: process.env.NODE_ENV === "development" ? error.message : undefined
    });
  }
};

// @desc    Login user
// @route   POST /api/users/login
// @access  Public
exports.loginUser = async (req, res) => {
  try {
    const { email, password } = req.body;

    if (typeof email !== "string" || !email.trim() || typeof password !== "string" || !password) {
      return res.status(400).json({ success: false, message: "Email and password required" });
    }

    // Check for user
    const user = await User.findOne({ email, firebaseUid: null })
      .select("+password");
    if (!user || user.firebaseUid) {
      return res.status(401).json({
        success: false,
        message: "Invalid credentials"
      });
    }

    // Check password
    const isMatch = await user.matchPassword(password);
    if (!isMatch) {
      return res.status(401).json({
        success: false,
        message: "Invalid credentials"
      });
    }

    const token = generateToken(user._id);
    user.jwtToken = token;
    await user.save();

    res.json({
      success: true,
      data: {
        _id: user._id,
        name: user.name,
        email: user.email,
        phone: user.phone || "",
        role: user.role,
        parent: user.caregiver || null,
        dependents: await dependentsOf(user._id),
        notificationPreferences: user.notificationPreferences,
        token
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

// @desc    Get user profile
// @route   GET /api/users/profile
// @access  Private
exports.getUserProfile = async (req, res) => {
  try {
    // req.user comes from the auth middleware
    const user = await User.findById(req.user.id)
      .populate("caregiver", "name email");
    if (user) {
      res.json({
        success: true,
        data: {
          _id: user._id,
          name: user.name,
          email: user.email || "",
          phone: user.phone || "",
          role: user.role,
          parent: user.caregiver || null,
          dependents: await dependentsOf(user._id),
          subscription: {
            status: user.hasActiveSubscription() ? user.subscription.status : "Expired",
            end: user.subscription.endDate
          },
          notificationPreferences: user.notificationPreferences,
          createdAt: user.createdAt
        }
      });
    } else {
      res.status(404).json({
        success: false,
        message: "User not found"
      });
    }
  } catch (error) {
    res.status(500).json({
      success: false,
      message: "Server error",
      error: process.env.NODE_ENV === "development" ? error.message : undefined
    });
  }
};

// @desc    Update user profile
// @route   PUT /api/users/profile
// @access  Private
exports.updateUserProfile = async (req, res) => {
  try {
    const user = await User.findById(req.user.id);

    if (user) {
      if (user.firebaseUid && req.body.password) {
        return res.status(403).json({ message: "Use the identity provider" });
      }
      user.name = req.body.name || user.name;
      if (req.body.email && req.body.email !== user.email) {
        // Changing the recovery address needs a separate verified flow.
        return res.status(403).json({ message: "Email change requires verification" });
      }
      user.phone = req.body.phone || user.phone;

      if (req.body.notificationPreferences) {
        user.notificationPreferences = {
          ...user.notificationPreferences,
          ...req.body.notificationPreferences
        };
      }

      if (req.body.password) {
        user.password = req.body.password;
      }

      const updatedUser = await user.save();

      res.json({
        success: true,
        data: {
          _id: updatedUser._id,
          name: updatedUser.name,
          email: updatedUser.email,
          phone: updatedUser.phone,
          role: updatedUser.role,
          notificationPreferences: updatedUser.notificationPreferences,
          token: req.user.jwtToken
        }
      });
    } else {
      res.status(404).json({
        success: false,
        message: "User not found"
      });
    }
  } catch (error) {
    res.status(500).json({
      success: false,
      message: "Server error",
      error: process.env.NODE_ENV === "development" ? error.message : undefined
    });
  }
};

function dependentsOf(caregiver) {
  return User.find({ caregiver }).select("_id name email phone");
}

const validId = id => typeof id === "string" && /^[a-f0-9]{24}$/i.test(id);
const handle = action => async (req, res) => {
  try {
    return await action(req, res);
  } catch {
    return res.status(500).json({ success: false, message: "Server error" });
  }
};

// One pending invitation per dependent, with no disclosure of account existence.
exports.linkDependent = handle(async (req, res) => {
  const email = req.body?.dependentEmail;
  if (typeof email !== "string" || !email.trim()) return res.sendStatus(400);
  await User.updateOne({
    email: email.trim(), _id: { $ne: req.user.id }, caregiver: null,
    $or: [{ invitation: null }, { "invitation.expires": { $lte: new Date() } }]
  }, { $set: { invitation: {
    caregiver: req.user.id,
    id: require("node:crypto").randomUUID(),
    expires: new Date(Date.now() + 86400000)
  } } });
  return res.status(202).json({ success: true, message: "Request received" });
});

exports.getInvitation = handle(async (req, res) => {
  const invite = req.user.invitation;
  if (!invite?.id || !(invite.expires > new Date())) return res.sendStatus(404);
  const sender = await User.findById(invite.caregiver).select("_id name email");
  if (!sender) return res.sendStatus(404);
  return res.json({ id: invite.id, expires: invite.expires, sender });
});

exports.respondInvitation = handle(async (req, res) => {
  const { id, accept } = req.body || {};
  const invite = req.user.invitation;
  if (typeof accept !== "boolean" || typeof id !== "string" || !id ||
      invite?.id !== id || !invite.caregiver) return res.sendStatus(400);
  const update = { $unset: { invitation: 1 } };
  if (accept) {
    if (!await User.exists({ _id: invite.caregiver })) return res.sendStatus(409);
    update.$set = { caregiver: invite.caregiver };
  }
  const changed = await User.findOneAndUpdate({
    _id: req.user.id, caregiver: null, "invitation.id": id,
    "invitation.caregiver": invite.caregiver, "invitation.expires": { $gt: new Date() }
  }, update);
  return res.sendStatus(changed ? 204 : 409);
});

exports.revokeCaregiver = handle(async (req, res) => {
  await User.updateOne({ _id: req.user.id }, { $unset: { caregiver: 1, invitation: 1 } });
  return res.sendStatus(204);
});

exports.unlinkDependent = handle(async (req, res) => {
  const { dependentId } = req.params;
  if (!validId(dependentId)) return res.sendStatus(400);
  await User.updateOne({
    _id: dependentId,
    $or: [{ caregiver: req.user.id }, { "invitation.caregiver": req.user.id }]
  }, { $unset: { caregiver: 1, invitation: 1 } });
  return res.sendStatus(204);
});

exports.getDependents = handle(async (req, res) => {
  const data = await dependentsOf(req.user.id);
  return res.json({ success: true, count: data.length, data });
});

// @desc    Request OTP via email
// @route   POST /api/users/request-otp-email
// @access  Public
exports.requestOTP = async (req, res) => {
  try {
    const { email, isLogin, purpose } = req.body;
    const requested = purpose ?? ([0, "0"].includes(isLogin) ? "login" :
      [1, "1"].includes(isLogin) ? "reset" : null);
    if (typeof email !== "string" || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
        !["login", "reset"].includes(requested)) {
      return res.status(400).json({ message: "Email and OTP purpose required" });
    }
    const result = await generateAndSaveOTP(email, requested);

    if (!result.success) {
      return res.status(400).json({
        success: false,
        message: result.message
      });
    }
    res.json({
      success: true,
      message: result.message,
      data: {
        userId: result.userId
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

// @desc    Verify OTP and login
// @route   POST /api/users/verify-otp
// @access  Public
exports.verifyOTPAndLogin = async (req, res) => {
  try {
    const { userId, otp } = req.body;

    if (!userId || !otp) {
      return res.status(400).json({
        success: false,
        message: "Please provide userId and OTP"
      });
    }

    const result = await verifyOTP(userId, otp, "login");

    if (!result.success) {
      return res.status(400).json({
        success: false,
        message: result.message
      });
    }

    // OTP verification successful, create token and log user in
    const user = result.user;

    const token = generateToken(user._id);
    user.jwtToken = token;
    await user.save();

    res.json({
      success: true,
      data: {
        _id: user._id,
        name: user.name,
        email: user.email,
        phone: user.phone || "",
        role: user.role,
        parent: user.caregiver || null,
        dependents: await dependentsOf(user._id),
        notificationPreferences: user.notificationPreferences,
        token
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

// @desc    Update user's FCM token
// @route   PUT /api/users/fcm-token
// @access  Private
exports.updateFCMToken = async (req, res) => {
  try {
    const { fcmToken } = req.body;

    if (!fcmToken) {
      return res.status(400).json({
        success: false,
        message: "FCM token is required"
      });
    }

    const user = await User.findByIdAndUpdate(
      req.user.id,
      { fcmToken },
      { new: true }
    );

    if (!user) {
      return res.status(404).json({
        success: false,
        message: "User not found"
      });
    }

    res.json({
      success: true,
      message: "FCM token updated successfully"
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: "Server error",
      error: process.env.NODE_ENV === "development" ? error.message : undefined
    });
  }
};

// @desc    Logout user
// @route   PUT /api/users/logout
// @access  Private
exports.logoutUser = async (req, res) => {
  await User.updateOne(
    { _id: req.user.id, jwtToken: req.user.jwtToken },
    { $unset: { jwtToken: 1, fcmToken: 1 } }
  );
  res.json({ message: "Logout successful" });
};

// @desc    Login user with Google or Apple
// @route   POST /api/users/login/google
// @access
exports.loginGoogleUser = async (req, res) => {
  try {
    const { fcmToken, idToken } = req.body;
    if (typeof idToken !== "string" || !idToken || typeof fcmToken !== "string" || !fcmToken) {
      return res.status(400).json({
        success: false,
        message: "Google ID token and FCM token are required"
      });
    }
    const admin = getFirebaseAdmin();
    const decodedToken = await admin.auth().verifyIdToken(idToken);
    const { user_id, email, name } = decodedToken;

    if (typeof user_id !== "string" || !user_id || typeof email !== "string" ||
        !email || decodedToken.email_verified !== true) {
      return res.status(401).json({ message: "Verified identity required" });
    }
    let user = await User.findOne({ email });
    if (user && user.firebaseUid !== user_id) {
      return res.status(401).json({ message: "Identity mismatch" });
    }
    if (!user) {
      user = await User.create({
        firebaseUid: user_id,
        name,
        email,
        password: require("node:crypto").randomBytes(32).toString("hex")
      });
    }
    const token = generateToken(user._id);
    user.jwtToken = token;
    user.fcmToken = fcmToken;
    await user.save();
    res.json({
      success: true,
      data: {
        _id: user._id,
        name: user.name,
        email: user.email,
        phone: user.phone || "",
        role: user.role,
        parent: user.caregiver || null,
        dependents: await dependentsOf(user._id),
        notificationPreferences: user.notificationPreferences,
        token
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

// @desc    delete user
// @route   DELETE /api/users
// @access  Private
exports.deleteUser = async (req, res) => {
  try {
    const user = await User.findByIdAndDelete(req.user.id);
    if (!user) {
      return res.status(404).json({ message: "User not found" });
    }
    res.status(200).json({ message: "User deleted successfully" });
  } catch (error) {
    res.status(400).json({ message: error.message });
  }
};

//@desc    Forgot password
//@route   POST /api/users/forgot-password
//@access  Public
exports.forgotPassword = async (req, res) => {
  try {
    const { userId, password, otp, fcmToken } = req.body;
    if (typeof password !== "string" || password.length < 6) {
      return res.status(400).json({ message: "Invalid password" });
    }
    const result = await verifyOTP(userId, otp, "reset");
    if (!result.success) {
      return res.status(400).json({
        success: false,
        message: result.message
      });
    }
    const user = result.user;
    user.password = password;
    const token = generateToken(user._id);
    user.jwtToken = token;
    user.fcmToken = fcmToken;
    await user.save();
    res.json({
      success: true,
      data: {
        _id: user._id,
        name: user.name,
        email: user.email,
        phone: user.phone || "",
        role: user.role,
        parent: user.caregiver || null,
        dependents: await dependentsOf(user._id),
        notificationPreferences: user.notificationPreferences,
        token
      }
    });
  } catch (error) {
    res.status(500).json({ message: "Server error" });
  }
};
