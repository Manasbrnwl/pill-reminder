const Reminder = require("../models/Reminder");
const Medicine = require("../models/Medicine");
const User = require("../models/User");
const {
  scheduleReminder,
  cancelReminder,
  snoozeReminder: queueSnoozeReminder,
  scheduleUserReminders,
  scheduleRemindersInRange,
  scheduleNextRecurrence,
  dueTime,
  claimNextOccurrence
} = require("../../utils/queueService");

// A dose can be taken or snoozed from this long before it is due until this long after.
const TAKE_WINDOW_MS = 5 * 60000;

// "HH:mm:ss" of a stored wall-clock time, as the day lists report times.
const clockOf = (date) => date.toISOString().split("T")[1].split(".")[0];

const { addISTOffset } = require("../default/common");
const mongoose = require("mongoose");

// @desc    Get all reminders for a user
// @route   GET /api/reminders
// @access  Private
exports.getReminders = async (req, res) => {
  try {
    const { startDate, endDate, status } = req.query;
    const queryObj = { user: req.user.id };

    // Add date range filter if provided
    if (startDate || endDate) {
      queryObj.time = {};
      if (startDate) queryObj.time.$gte = new Date(startDate);
      if (endDate) queryObj.time.$lte = new Date(endDate);
    }

    // Add status filter if provided
    if (status && typeof status !== "string") return res.sendStatus(400);
    if (status) {
      queryObj.status = status;
    }

    // Execute query
    const reminders = await Reminder.find({
      ...queryObj,
      time: { $gt: new Date() }
    })
      .populate({
        path: "medicine",
        match: doc => ({ user: doc.user }),
        select: "name id category dosage instructions"
      })
      .sort({ time: 1 });

    res.json({
      success: true,
      count: reminders.length,
      data: reminders
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: "Server error",
      error: process.env.NODE_ENV === "development" ? error.message : undefined
    });
  }
};

// @desc    Get single reminder
// @route   GET /api/reminders/:id
// @access  Private
exports.getReminder = async (req, res) => {
  try {
    const reminder = await Reminder.findOne({ _id: req.params.id, user: req.user.id }).populate({
      path: "medicine",
      match: doc => ({ user: doc.user }),
      select: "name id category dosage instructions"
    });

    if (!reminder) {
      return res.status(404).json({
        success: false,
        message: "Reminder not found"
      });
    }

    res.json({
      success: true,
      data: reminder
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: "Server error",
      error: process.env.NODE_ENV === "development" ? error.message : undefined
    });
  }
};

// @desc    Create new reminder
// @route   POST /api/reminders
// @access  Private
exports.createReminder = async (req, res) => {
  try {
    const {
      medicine_name,
      medicine_dosage,
      medicine_instructions,
      medicine_category,
      scheduleStart,
      scheduleEnd,
      frequency,
      customTimes,
      repeat,
      daysOfWeek,
      daysOfMonth,
      repeatInterval,
      repeatUnit
    } = req.body;

    if (typeof medicine_name !== "string" || !medicine_name.trim()) return res.sendStatus(400);
    let medicine;
    const is_medicine = await Medicine.find({
      name: medicine_name,
      user: req.user.id
    });
    if (is_medicine.length === 0) {
      medicine = await Medicine.create({
        name: medicine_name,
        user: req.user.id,
        dosage: medicine_dosage,
        instructions: medicine_instructions,
        category: medicine_category
      });
    }

    if (frequency === "custom" && customTimes.length > 0) {
      await Promise.all(
        customTimes.map(async (time) => {
          let reminderData = await Reminder.create({
            medicine: is_medicine.length > 0 ? is_medicine[0].id : medicine.id,
            dosage: medicine_dosage,
            instructions: medicine_instructions,
            category: medicine_category,
            user: req.user.id,
            scheduleStart: scheduleStart || new Date(),
            scheduleEnd:
              new Date(new Date(scheduleEnd).setHours(23, 59, 59, 999)) || null,
            frequency,
            time: new Date(time),
            repeat: repeat || "none",
            daysOfWeek: daysOfWeek || [],
            daysOfMonth: daysOfMonth || [],
            repeatInterval: repeatInterval || 1,
            repeatUnit: repeatUnit || "days",
            active: true
          });
          scheduleReminder(
            reminderData._id.toString(),
            new Date(reminderData.time),
            1
          );
        })
      );
    } else {
      let reminderData = await Reminder.create({
        medicine: is_medicine.length > 0 ? is_medicine[0].id : medicine.id,
        dosage: medicine_dosage,
        instructions: medicine_instructions,
        category: medicine_category,
        user: req.user.id,
        scheduleStart: scheduleStart || new Date(),
        scheduleEnd:
          new Date(new Date(scheduleEnd).setHours(23, 59, 59, 999)) || null,
        frequency,
        time: addISTOffset(new Date()),
        repeat: repeat || "none",
        daysOfWeek: daysOfWeek || [],
        daysOfMonth: daysOfMonth || [],
        repeatInterval: repeatInterval || 1,
        repeatUnit: repeatUnit || "days",
        active: true
      });
      scheduleReminder(reminderData._id, new Date(reminderData.time), 1);
    }

    res.status(201).json({
      success: true,
      message: "All the reminders are set."
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: "Server error",
      error: process.env.NODE_ENV === "development" ? error.message : undefined
    });
  }
};

// @desc    Update reminder
// @route   PUT /api/reminders/:id
// @access  Private
exports.updateReminder = async (req, res) => {
  try {
    const {
      medicine_name,
      medicine_dosage,
      medicine_category,
      medicine_instructions,
      scheduleStart,
      scheduleEnd,
      active,
      frequency,
      repeat,
      daysOfWeek,
      daysOfMonth,
      repeatInterval,
      repeatUnit
    } = req.body;

    let reminder = await Reminder.findOne({ _id: req.params.id, user: req.user.id });

    if (!reminder) {
      return res.status(404).json({
        success: false,
        message: "Reminder not found"
      });
    }

    let medicine = reminder.medicine;
    if (medicine_name !== undefined) {
      if (typeof medicine_name !== "string" || !medicine_name.trim()) return res.sendStatus(400);
      medicine = await Medicine.findOne({ name: medicine_name, user: req.user.id });
    }
    if (!medicine && medicine_name) {
      medicine = await Medicine.create({
        name: medicine_name,
        user: req.user.id,
        dosage: medicine_dosage,
        instructions: medicine_instructions,
        category: medicine_category
      });
    }

    // Calculate next time if frequency or times are updated
    let nextTime = reminder.time;

    // Update the reminder
    reminder = await Reminder.findOneAndUpdate(
      { _id: req.params.id, user: req.user.id },
      {
        medicine: medicine?._id || medicine,
        scheduleStart: scheduleStart || reminder.scheduleStart,
        scheduleEnd:
          scheduleEnd !== undefined ? scheduleEnd : reminder.scheduleEnd,
        active: active !== undefined ? active : reminder.active,
        frequency: frequency || reminder.frequency,
        time: nextTime,
        repeat: repeat || reminder.repeat,
        daysOfWeek: daysOfWeek !== undefined ? daysOfWeek : reminder.daysOfWeek,
        daysOfMonth:
          daysOfMonth !== undefined ? daysOfMonth : reminder.daysOfMonth,
        repeatInterval: repeatInterval || reminder.repeatInterval,
        repeatUnit: repeatUnit || reminder.repeatUnit
      },
      { new: true, runValidators: true }
    ).populate({
      path: "medicine",
      match: doc => ({ user: doc.user }),
      select: "name id category dosage instructions"
    });

    res.json({
      success: true,
      data: reminder
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: "Server error",
      error: process.env.NODE_ENV === "development" ? error.message : undefined
    });
  }
};

// @desc    Delete reminder
// @route   DELETE /api/reminders/:id
// @access  Private
exports.deleteReminder = async (req, res) => {
  try {
    const reminder = await Reminder.findOne({ _id: req.params.id, user: req.user.id });

    if (!reminder) {
      return res.status(404).json({
        success: false,
        message: "Reminder not found"
      });
    }

    cancelReminder(req.params.id);
    await reminder.deleteOne();

    res.json({
      success: true,
      data: {}
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: "Server error",
      error: process.env.NODE_ENV === "development" ? error.message : undefined
    });
  }
};

// @desc    Mark a medicine in a reminder as taken
// @route   PUT /api/reminders/:id/take
// @access  Private
exports.markMedicineAsTaken = async (req, res) => {
  try {
    const { id } = req.params;
    const reminder = await Reminder.findOne({ _id: id, user: req.user.id }).populate({
      path: "medicine",
      match: doc => ({ user: doc.user }),
      select: "name id category dosage instructions"
    });

    if (!reminder) {
      return res.status(404).json({
        success: false,
        message: "Reminder not found"
      });
    }

    if (reminder.status == "missed") {
      return res.status(400).json({
        success: false,
        message: "Reminder is missed"
      });
    }
    // Snoozing moves the window to the snoozed time
    const due = dueTime(reminder);
    if (
      new Date(due.getTime() + TAKE_WINDOW_MS) < addISTOffset(new Date())
    ) {
      reminder.status = "missed";
      reminder.missedAt = addISTOffset(new Date());
      await reminder.save();
      return res.status(400).json({
        success: false,
        message: "Reminder is missed"
      });
    }

    if (
      new Date(due.getTime() - TAKE_WINDOW_MS) > addISTOffset(new Date())
    ) {
      return res.status(400).json({
        success: false,
        message: "Reminder is not yet due"
      });
    }

    reminder.status = "taken";
    await reminder.save();

    // Taken before it rang: its job will now skip, so create the next
    // occurrence here. Once it has rung, the job already created it.
    if (
      reminder.repeat !== "none" &&
      reminder.scheduleEnd &&
      (await claimNextOccurrence(reminder._id))
    ) {
      await scheduleNextRecurrence(reminder);
    }

    res.json({
      success: true,
      data: reminder
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: "Server error",
      error: process.env.NODE_ENV === "development" ? error.message : undefined
    });
  }
};

// @desc    Mark a medicine in a reminder as missed
// @route   PUT /api/reminders/:id/miss
// @access  Private
exports.markMedicineAsMissed = async (req, res) => {
  try {
    const { id } = req.params;
    const reminder = await Reminder.findOne({ _id: id, user: req.user.id }).populate({
      path: "medicine",
      match: doc => ({ user: doc.user }),
      select: "name id category dosage instructions"
    });

    if (!reminder) {
      return res.status(404).json({
        success: false,
        message: "Reminder not found"
      });
    }

    reminder.status = "missed";
    await reminder.save();

    res.json({
      success: true,
      data: reminder
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: "Server error",
      error: process.env.NODE_ENV === "development" ? error.message : undefined
    });
  }
};

// @desc    Snooze a reminder
// @route   PUT /api/reminders/:id/snooze
// @access  Private
exports.snoozeReminder = async (req, res) => {
  try {
    const minutes = req.body?.minutes ?? 15;
    if (!Number.isInteger(minutes) || minutes < 1 || minutes > 60) {
      return res.status(400).json({
        success: false,
        message: "Snooze for a whole number of minutes from 1 to 60"
      });
    }

    const reminder = await Reminder.findOne({ _id: req.params.id, user: req.user.id });

    if (!reminder) {
      return res.status(404).json({
        success: false,
        message: "Reminder not found"
      });
    }

    if (!["pending", "snoozed"].includes(reminder.status)) {
      return res.status(400).json({
        success: false,
        message: `Reminder is ${reminder.status}`
      });
    }

    // Same window as taking a dose: it opens 5 minutes before the dose is due
    // and closes 5 minutes after, when the dose counts as missed.
    const now = addISTOffset(new Date());
    const due = dueTime(reminder);
    if (due.getTime() - TAKE_WINDOW_MS > now.getTime()) {
      return res.status(400).json({
        success: false,
        message: "Reminder is not yet due"
      });
    }
    if (due.getTime() + TAKE_WINDOW_MS < now.getTime()) {
      await Reminder.updateOne(
        { _id: reminder._id, status: { $in: ["pending", "snoozed"] } },
        { status: "missed", missedAt: now }
      );
      return res.status(400).json({
        success: false,
        message: "Reminder is missed"
      });
    }

    const snoozedUntil = new Date(now.getTime() + minutes * 60000);
    const previous = { status: reminder.status, snoozedUntil: reminder.snoozedUntil };

    // Only an open dose can be snoozed, even if it changed since it was read
    const updatedReminder = await Reminder.findOneAndUpdate(
      { _id: reminder._id, user: req.user.id, status: { $in: ["pending", "snoozed"] } },
      { status: "snoozed", snoozedUntil },
      { new: true }
    ).populate({
      path: "medicine",
      match: doc => ({ user: doc.user }),
      select: "name id category dosage instructions"
    });

    if (!updatedReminder) {
      return res.status(409).json({
        success: false,
        message: "Reminder changed, refresh and try again"
      });
    }

    // Ring again at the snoozed time. If that can't be queued, put the dose
    // back as it was so it isn't left snoozed with nothing to wake it.
    const queued = await queueSnoozeReminder(updatedReminder._id.toString(), snoozedUntil);
    if (!queued) {
      await Reminder.updateOne(
        { _id: reminder._id, status: "snoozed", snoozedUntil },
        { $set: { status: previous.status, snoozedUntil: previous.snoozedUntil ?? null } }
      );
      return res.status(503).json({
        success: false,
        message: "Couldn't snooze the reminder, try again"
      });
    }

    res.json({
      success: true,
      data: updatedReminder
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: "Server error",
      error: process.env.NODE_ENV === "development" ? error.message : undefined
    });
  }
};

// @desc    Get reminders for a dependent
// @route   GET /api/reminders/dependent/:dependentId
// @access  Private
exports.getDependentReminders = async (req, res) => {
  try {
    const { dependentId } = req.params;
    const { date } = req.query;

    const today = new Date(date);
    const startOfDay = new Date(today.setHours(0, 0, 0, 0));
    const endOfDay = new Date(today.setHours(23, 59, 59, 999));

    // Execute query
    const reminders = await Reminder.find({
      user: dependentId,
      time: { $gte: startOfDay, $lte: endOfDay }
    })
      .populate({
        path: "medicine",
        match: doc => ({ user: doc.user }),
        select: "name category dosage instructions"
      })
      .sort({ time: 1 });

    // Format response with required fields
    const formattedReminders = reminders.map((reminder) => {
      return {
        reminder_id: reminder._id,
        time: clockOf(reminder.time),
        status: reminder.status,
        snoozed_until:
          reminder.status === "snoozed" && reminder.snoozedUntil
            ? clockOf(reminder.snoozedUntil)
            : null,
        medicine_name: reminder.medicine?.name || reminder.medicineName || "Unknown",
        medicine_category: reminder.medicine?.category || reminder.category || "Unknown"
      };
    });

    res.json({
      success: true,
      count: formattedReminders.length,
      data: formattedReminders
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: "Server error",
      error: process.env.NODE_ENV === "development" ? error.message : undefined
    });
  }
};

// @desc    Create reminder for a dependent
// @route   POST /api/reminders/dependent/:dependentId
// @access  Private
// Caregiver grants are read-only. No delegation of writes.
exports.createReminderForDependent = (req, res) => res.sendStatus(403);

async function dashboard(res, userId, date, updateOwnStreak = false) {
  let today = new Date(date);
  const endOfDay = new Date(today.setHours(23, 59, 59, 999));

  // Get user info
  const user = await User.findById(userId);
  if (!user) {
    return res.status(404).json({
      success: false,
      message: "User not found"
    });
  }

  // Get reminder counts by status
  const reminderCountsByStatus = await Reminder.aggregate([
    {
      $match: {
        user: new mongoose.Types.ObjectId(userId),
        time: { $lte: endOfDay }
      }
    },
    {
      $group: {
        _id: "$status",
        count: { $sum: 1 }
      }
    }
  ]);

  // Format reminder counts
  const reminderCounts = {
    taken: 0,
    missed: 0,
    pending: 0,
    total: 0
  };

  reminderCountsByStatus.forEach((stat) => {
    if (stat._id === "taken") reminderCounts.taken = stat.count;
    else if (stat._id === "missed") reminderCounts.missed = stat.count;
    else if (stat._id === "pending") reminderCounts.pending = stat.count;
    reminderCounts.total += stat.count;
  });

  // Get most medicines reminders set
  const mostTakenMedicines = await Reminder.aggregate([
    {
      $match: {
        user: new mongoose.Types.ObjectId(userId)
        // status: "pending"
        // time: { $gte: startDate, $lte: endDate }
      }
    },
    {
      $group: {
        _id: "$medicine",
        count: { $sum: 1 }
      }
    },
    {
      $sort: { count: -1 }
    },
    {
      $limit: 5
    },
    {
      $lookup: {
        from: "medicines",
        localField: "_id",
        foreignField: "_id",
        as: "medicineDetails"
      }
    },
    {
      $unwind: "$medicineDetails"
    },
    { $match: { "medicineDetails.user": new mongoose.Types.ObjectId(userId) } },
    {
      $project: {
        _id: 0,
        count: 1,
        name: "$medicineDetails.name",
        category: "$medicineDetails.category"
      }
    }
  ]);

  // Calculate streak points
  // A day is counted in streak if all reminders for that day were taken

  // Group reminders by date
  const remindersByDate = await Reminder.aggregate([
    {
      $match: {
        user: new mongoose.Types.ObjectId(userId),
        time: { $gte: new Date(user.streakChange) } // Filter from last streak update
      }
    },
    {
      $project: {
        date: { $dateToString: { format: "%Y-%m-%d", date: "$time" } },
        status: 1,
        allTaken: { $eq: ["$status", "taken"] }
      }
    },
    {
      $group: {
        _id: "$date",
        allRemindersForDayTaken: { $min: "$allTaken" }, // if any reminder has not all taken → false
        reminderCount: { $sum: 1 }
      }
    },
    {
      $match: {
        allRemindersForDayTaken: true // only keep days where all reminders were taken
      }
    },
    {
      $sort: { _id: 1 } // chronological order
    }
  ]);

  // Calculate current streak
  let streakCount = 0;
  today = new Date().toISOString().split("T")[0];

  // Create a set of dates with all reminders taken
  const completedDates = new Set();
  remindersByDate.forEach((day) => {
    if (day.allRemindersForDayTaken && day.reminderCount > 0) {
      completedDates.add(day._id);
    }
  });

  streakCount = completedDates.size;

  // Update user's streak count if the new count is higher than the existing one
  if (updateOwnStreak && (!user.streakCount || streakCount > user.streakCount)) {
    await User.updateOne({ _id: userId, streakChange: user.streakChange }, { $max: { streakCount } });
  }

  return {
    data: {
      user: {
        name: user.name,
        email: user.email
      },
      reminderCounts,
      streakPoints: streakCount,
      mostTakenMedicines
    }
  };
}

// @desc    Get dashboard stats for a user
// @route   GET /api/reminders/dashboard
// @access  Private
exports.getDashboardStats = async (req, res) => {
  try {
    const userId = req.user.id;
    const { date } = req.query;

    const data = await dashboard(res, userId, date, true);
    return res.json({
      status: true,
      data: data.data
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: "Server error",
      error: process.env.NODE_ENV === "development" ? error.message : undefined
    });
  }
};

// @desc    Get dashboard stats for a dependent
// @route   GET /api/reminders/dashboard/dependent/:dependentId
// @access  Private
exports.getDependentDashboardStats = async (req, res) => {
  try {
    const { dependentId } = req.params;
    const { date } = req.query;

    const data = await dashboard(res, dependentId, date);
    res.json({
      success: true,
      data: data.data
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: "Server error",
      error: process.env.NODE_ENV === "development" ? error.message : undefined
    });
  }
};

// @desc    Schedule reminders within a date range
// @route   POST /api/reminders/schedule
// @access  Private
exports.scheduleRemindersInDateRange = async (req, res) => {
  try {
    const { startDate, endDate, userId } = req.body;

    // Validate date inputs
    if (!startDate || !endDate) {
      return res.status(400).json({
        success: false,
        message: "Start date and end date are required"
      });
    }

    // Parse dates
    const start = new Date(startDate);
    const end = new Date(endDate);

    // Validate date range
    if (isNaN(start.getTime()) || isNaN(end.getTime())) {
      return res.status(400).json({
        success: false,
        message:
          "Invalid date format. Please use ISO format (YYYY-MM-DDTHH:mm:ss.sssZ)"
      });
    }

    if (start > end) {
      return res.status(400).json({
        success: false,
        message: "Start date must be before end date"
      });
    }

    // Optional user ID to filter reminders (admin functionality)
    const targetUserId =
      userId && req.user.role === "admin"
        ? userId
        : userId
        ? userId === req.user.id
          ? userId
          : null
        : req.user.id;

    if (typeof targetUserId !== "string" || !/^[a-f0-9]{24}$/i.test(targetUserId)) {
      return res.status(403).json({
        success: false,
        message: "You are not authorized to schedule reminders for other users"
      });
    }

    // Schedule reminders in the date range using the queue service
    const count = await scheduleRemindersInRange(
      start,
      end,
      targetUserId
    );

    res.json({
      success: true,
      message: `Scheduled ${count} reminders within the specified date range`,
      count
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: "Server error",
      error: process.env.NODE_ENV === "development" ? error.message : undefined
    });
  }
};

// @desc    Schedule all active reminders for the authenticated user
// @route   POST /api/reminders/schedule/user
// @access  Private
exports.scheduleAllUserReminders = async (req, res) => {
  try {
    // Get user ID from the authenticated user
    const userId = req.user.id;

    // Schedule all active reminders for this user
    const count = await scheduleUserReminders(userId);

    res.json({
      success: true,
      message: `Scheduled ${count} reminders for user`,
      count
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: "Server error",
      error: process.env.NODE_ENV === "development" ? error.message : undefined
    });
  }
};

// @desc    Get all reminders with medicine details
// @route   GET /api/reminders/with-medicine-details
// @access  Private
exports.getRemindersWithMedicineDetails = async (req, res) => {
  try {
    const { status, date } = req.query;

    const today = new Date(date);
    const startOfDay = new Date(today.setHours(0, 0, 0, 0));
    const endOfDay = new Date(today.setHours(23, 59, 59, 999));

    // Execute query
    const reminders = await Reminder.find({
      user: req.user.id,
      time: { $gte: startOfDay, $lte: endOfDay }
    })
      .populate({
        path: "medicine",
        match: doc => ({ user: doc.user }),
        select: "name category dosage instructions"
      })
      .sort({ time: 1 });

    // Format response with required fields
    const formattedReminders = reminders.map((reminder) => {
      return {
        reminder_id: reminder._id,
        time: clockOf(reminder.time),
        status: reminder.status,
        snoozed_until:
          reminder.status === "snoozed" && reminder.snoozedUntil
            ? clockOf(reminder.snoozedUntil)
            : null,
        medicine_name: reminder.medicine?.name || reminder.medicineName || "Unknown",
        medicine_category: reminder.medicine?.category || reminder.category || "Unknown"
      };
    });

    res.json({
      success: true,
      count: formattedReminders.length,
      data: formattedReminders
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: "Server error",
      error: process.env.NODE_ENV === "development" ? error.message : undefined
    });
  }
};
