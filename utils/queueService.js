// BullMQ replaces Bull: Bull pins cron-parser 4.x, which has an unpatched DoS advisory.
const { Queue, Worker } = require("bullmq");
const logger = require("./logger");
const Reminder = require("../src/models/Reminder");
const { sendPushNotification } = require("./notifications");
const { sendReminderSMS, sendMissedDoseSMS } = require("./smsNotification");
const {
  getCurrentDateTime,
  addHoursToDate,
  addISTOffset
} = require("../src/default/common");

// Redis connection configuration using URL (TLS options from redisOptions)
const connection = require("../config/redisOptions")(process.env.REDIS_URL).bull;

// BullMQ stores data in a different layout than Bull, so use its own key
// prefix instead of reading Bull's "bull:*" keys.
const queueOptions = { connection, prefix: "bullmq" };

const workerOptions = {
  connection: { ...connection, maxRetriesPerRequest: null },
  prefix: "bullmq",
  lockDuration: 30000,
  stalledInterval: 30000,
  maxStalledCount: 1,
  limiter: {
    max: 1000,
    duration: 5000
  }
};

// Create queues for different types of jobs
let reminderQueue, missedDoseQueue;
let reminderWorker, missedDoseWorker;

// Initialize queues
const initializeQueues = () => {
  if (reminderQueue && missedDoseQueue) return true;
  try {
    reminderQueue = new Queue("medication-reminders", queueOptions);
    missedDoseQueue = new Queue("missed-dose-checks", queueOptions);

    [reminderQueue, missedDoseQueue].forEach((queue) => {
      queue.on("error", (error) => {
        logger.error(`Queue ${queue.name} error: ${error.message}`);
      });
    });

    logger.info("BullMQ queues initialized successfully");
    return true;
  } catch (error) {
    logger.error(`Failed to initialize BullMQ queues: ${error.message}`);
    return false;
  }
};

// In BullMQ, processing and job events live on a Worker, not the Queue.
const startWorker = (name, processor) => {
  const worker = new Worker(name, processor, workerOptions);
  worker.on("error", (error) => {
    logger.error(`Worker ${name} error: ${error.message}`);
  });
  worker.on("failed", (job, error) => {
    logger.error(`Job ${job?.id} in queue ${name} failed: ${error.message}`);
  });
  worker.on("stalled", (jobId) => {
    logger.warn(`Job ${jobId} in queue ${name} has stalled`);
  });
  return worker;
};

// Initialize queues immediately
initializeQueues();

// When a dose is due: the snoozed time once snoozed, otherwise its own time.
// Like reminder.time, it is India wall-clock time stored as UTC.
const dueTime = (reminder) =>
  new Date(reminder.status === "snoozed" && reminder.snoozedUntil
    ? reminder.snoozedUntil
    : reminder.time);

// The next occurrence of a repeating reminder is created exactly once: by the
// first notification, or by taking the dose before it rings. Reminders that
// rang before this field existed count as already scheduled.
// One job per dose and due time. Adding the same job again (the hourly
// refresh, a restart, a schedule request) finds it already queued and adds
// nothing, so a dose rings once. A snooze or a new time gives a new ID.
const reminderJobId = (reminderId, time) => `reminder-${reminderId}-${new Date(time).getTime()}`;
const missedCheckJobId = (reminderId, due) => `missed-${reminderId}-${new Date(due).getTime()}`;

const claimNextOccurrence = async (reminderId) => {
  const result = await Reminder.updateOne(
    { _id: reminderId, nextScheduled: { $ne: true }, notificationSent: { $ne: true } },
    { $set: { nextScheduled: true } }
  );
  return result.modifiedCount === 1;
};

// Process reminder notifications
const processReminderJob = async (job) => {
  try {
    const { reminderId } = job.data;
    logger.info(`Processing reminder job for reminder: ${reminderId}`);

    // Fetch the reminder with all necessary data
    const reminder = await Reminder.findById(reminderId)
      .populate({
        path: "medicine",
        match: doc => ({ user: doc.user?._id || doc.user }),
        select: "name id category dosage instructions"
      })
      .populate("user");

    if (!reminder) {
      logger.warn(`Reminder ${reminderId} not found, skipping notification`);
      return { success: false, reason: "reminder_not_found" };
    }

    // An open dose whose medicine was deleted before deleting took its doses
    // with it: remove it, as a delete now does, instead of ringing for
    // "undefined" and showing as "Unknown".
    if (!reminder.medicine && ["pending", "snoozed"].includes(reminder.status)) {
      await Reminder.deleteOne({ _id: reminder._id, status: { $in: ["pending", "snoozed"] } });
      logger.info(`Reminder ${reminderId} has no medicine, removed`);
      return { success: false, reason: "medicine_deleted" };
    }

    // Only pending and snoozed doses ring
    if (!reminder.active || !["pending", "snoozed"].includes(reminder.status)) {
      logger.info(
        `Reminder ${reminderId} is no longer active or pending, skipping`
      );
      return { success: false, reason: "reminder_inactive_or_completed" };
    }

    // A job queued for the original time can still fire after a snooze moved
    // the dose later; the job for the snoozed time sends that notification.
    if (dueTime(reminder).getTime() - addISTOffset(new Date()).getTime() > 60 * 1000) {
      logger.info(`Reminder ${reminderId} is snoozed until later, skipping early job`);
      return { success: false, reason: "snoozed_until_later" };
    }

    // Send once per due time, even when the same dose was queued twice
    // (jobs added before job IDs, or two workers picking up copies).
    const due = dueTime(reminder);
    const claimed = await Reminder.updateOne(
      { _id: reminder._id, notifiedFor: { $ne: due } },
      { $set: { notifiedFor: due } }
    );
    if (claimed.modifiedCount !== 1) {
      logger.info(`Reminder ${reminderId} was already sent for ${due.toISOString()}, skipping`);
      return { success: false, reason: "already_notified" };
    }

    const firstRing = await claimNextOccurrence(reminder._id);

    // Send notifications
    await sendNotifications(reminder);

    // Schedule missed dose check
    await scheduleMissedDoseCheck(reminder);

    // Schedule next occurrence if it's a recurring reminder
    if (firstRing && reminder.repeat !== "none" && reminder.scheduleEnd) {
      await scheduleNextRecurrence(reminder);
    }

    return { success: true };
  } catch (error) {
    logger.error(`Error processing reminder job: ${error.message}`);
    return { success: false, error: error.message };
  }
};

// Process missed dose checks
const processMissedDoseJob = async (job) => {
  try {
    const { reminderId } = job.data;
    logger.info(
      `[MissedDoseCheck] Processing check for reminder ${reminderId} (Job ID: ${job.id})`
    );

    // Reload reminder to get current status
    const reminder = await Reminder.findById(reminderId)
      .populate({
        path: "medicine",
        match: doc => ({ user: doc.user?._id || doc.user }),
        select: "name id category dosage instructions"
      })
      .populate("user");

    if (!reminder) {
      logger.warn(
        `[MissedDoseCheck] Reminder ${reminderId} not found, skipping check`
      );
      return { success: false, reason: "reminder_not_found" };
    }

    // A check queued before a snooze can fire while the snoozed dose is still
    // takeable; the check queued for the snoozed time decides it.
    const closes = dueTime(reminder).getTime() + 5 * 60 * 1000;
    if (closes - addISTOffset(new Date()).getTime() > 30 * 1000) {
      logger.info(`[MissedDoseCheck] Reminder ${reminderId} is still takeable, skipping`);
      return { success: false, reason: "not_closed_yet" };
    }

    // Check if the dose is still open
    const hasPendingMedicines = ["pending", "snoozed"].includes(reminder.status);
    if (hasPendingMedicines) {
      // Mark reminder as missed
      const updatedReminder = await Reminder.findOneAndUpdate(
        { _id: reminderId, user: reminder.user._id, status: { $in: ["pending", "snoozed"] }, active: true },
        {
          status: "missed",
          missedAt: addISTOffset(new Date())
        },
        { new: true }
      );

      if (!updatedReminder) return { success: false, reason: "no_longer_pending" };

      const notification = {
        title: "Missed Dose Alert",
        body: `You have automatically missed your dose of ${reminder.medicine?.name}`,
        type: "missed"
      };

      // Send push notification to user
      if (reminder.user.fcmToken) {
        await sendPushNotification(reminder.user.fcmToken, notification);
        logger.info(`Push notification sent to user ${reminder.user._id}`);
      }

      // Notify parent if exists and not already notified
      if (reminder.user?.caregiver && !reminder.parentNotified) {
        await notifyParent(reminder);
      }
    } else {
      logger.info(
        `[MissedDoseCheck] Reminder ${reminderId} is no longer pending (status: ${reminder.status}), skipping missed mark`
      );
    }

    return { success: true };
  } catch (error) {
    logger.error(`[MissedDoseCheck] Error processing check: ${error.message}`);
    return { success: false, error: error.message };
  }
};

// Workers start only in the long-running process (src/worker.js locally, the
// Vercel daemon in production). The API functions load this module to add
// jobs and must never consume them.
const startWorkers = () => {
  if (reminderWorker) return;
  reminderWorker = startWorker("medication-reminders", processReminderJob);
  missedDoseWorker = startWorker("missed-dose-checks", processMissedDoseJob);
  logger.info("BullMQ workers started");
};

// Stop taking jobs and let the ones in progress finish.
const stopWorkers = async () => {
  await Promise.all([reminderWorker, missedDoseWorker].filter(Boolean).map((w) => w.close()));
  reminderWorker = missedDoseWorker = undefined;
};

// Process recurring reminder creation
// recurringReminderQueue.process(async (job) => {
//   try {
//     const { reminderId } = job.data;
//     logger.info(`Creating next occurrence for reminder: ${reminderId}`);

//     // Fetch the original reminder
//     const reminder = await Reminder.findById(reminderId)
//       .populate({
//         path: "medicine",
//         match: doc => ({ user: doc.user?._id || doc.user }),
//         select: "name id category dosage instructions"
//       })
//       .populate("user");

//     if (!reminder) {
//       logger.warn(
//         `Reminder ${reminderId} not found, cannot create next occurrence`
//       );
//       return { success: false, reason: "reminder_not_found" };
//     }

//     // Create next occurrence based on reminder pattern
//     // const result = await createNextOccurrence(reminder);
//     if (reminder.repeat !== "none" && reminder.scheduleEnd) {
//       await scheduleNextRecurrence(reminder);
//     }
//     return { success: true, nextReminderId: result?.reminderId };
//   } catch (error) {
//     logger.error(`Error creating recurring reminder: ${error.message}`);
//     return { success: false, error: error.message };
//   }
// });

// Send notifications for a reminder via all enabled channels
async function sendNotifications(reminder) {
  try {
    const user = reminder.user;
    if (!user) {
      logger.error(`User not found for reminder ${reminder._id}`);
      return false;
    }

    // Format notification
    const notification = formatNotification(reminder);

    // Send FCM push notification if enabled and token exists
    if (user.notificationPreferences?.push && user.fcmToken) {
      await sendPushNotification(user.fcmToken, notification);
    }

    // Send SMS notification if enabled
    if (user.notificationPreferences?.sms && user.phone) {
      await sendReminderSMS(user, reminder);
      logger.info(`SMS notification sent to ${user.phone}`);
    }

    // Update reminder status
    await Reminder.findByIdAndUpdate(reminder._id, {
      notificationSent: true,
      notificationCount: (reminder.notificationCount || 0) + 1
    });

    return true;
  } catch (error) {
    logger.error(`Error sending notifications: ${error.message}`);
    return false;
  }
}

// Format notification object for FCM
function formatNotification(reminder) {
  try {
    // Extract medicine names
    const medicineNames = reminder.medicine?.name;
    const medicineInstructions = reminder.instructions;

    return {
      title: `Medicine Reminder`,
      body: `It's time to take - ${medicineNames} : ${medicineInstructions}`,
      reminderId: reminder._id.toString(),
      type: "reminder"
    };
  } catch (error) {
    logger.error(`Error formatting notification: ${error.message}`);
    return {
      title: "Medicine Reminder",
      body: "It's time to take your medication",
      reminderId: reminder._id.toString(),
      type: "reminder"
    };
  }
}

// Schedule a check for missed doses
async function scheduleMissedDoseCheck(reminder) {
  try {
    // Set check time to exactly 5 minutes after the dose is due
    const reminderTime = dueTime(reminder);
    const checkTime = new Date(reminderTime.getTime() + 5 * 60 * 1000); // 5 minutes in milliseconds

    // Only schedule if check time is in the future
    const now = addISTOffset(new Date());
    const nowPlusBuffer = new Date(now.getTime() + 10 * 1000); // Add 10 seconds buffer

    if (checkTime <= nowPlusBuffer) {
      // If check time is too close or in the past, schedule for 5 minutes from now
      const adjustedCheckTime = new Date(now.getTime() + 5 * 60 * 1000);
      logger.info(
        `[MissedDoseCheck] Check time adjusted for reminder ${
          reminder._id
        } to ${adjustedCheckTime.toISOString()}`
      );

      // Calculate delay in milliseconds (5 minutes)
      const delay = 5 * 60 * 1000;

      // Add to missed dose queue with delay
      const job = await missedDoseQueue.add(
        "missed-dose-check",
        {
          reminderId: reminder._id.toString()
        },
        {
          jobId: missedCheckJobId(reminder._id, reminderTime),
          delay,
          attempts: 3,
          backoff: {
            type: "exponential",
            delay: 60000 // 1 minute
          },
          removeOnComplete: true
        }
      );

      logger.info(
        `[MissedDoseCheck] Scheduled immediate check for reminder ${reminder._id} with job ID ${job.id}`
      );
      return true;
    }

    // Calculate delay in milliseconds
    const delay = checkTime.getTime() - now.getTime();

    // Add to missed dose queue with delay
    const job = await missedDoseQueue.add(
      "missed-dose-check",
      {
        reminderId: reminder._id.toString()
      },
      {
        jobId: missedCheckJobId(reminder._id, reminderTime),
        delay,
        attempts: 3,
        backoff: {
          type: "exponential",
          delay: 60000 // 1 minute
        },
        removeOnComplete: true
      }
    );

    logger.info(
      `[MissedDoseCheck] Scheduled check for reminder ${
        reminder._id
      } at ${checkTime.toISOString()} (in ${Math.round(
        delay / 60 / 1000
      )} minutes) with job ID ${job.id}`
    );
    return true;
  } catch (error) {
    logger.error(`[MissedDoseCheck] Error scheduling check: ${error.message}`);
    return false;
  }
}

// Notify parent of missed dose
async function notifyParent(reminder) {
  try {
    const User = require("../src/models/User");
    const caregiver = reminder.user.caregiver;
    const parent = await User.findById(caregiver);
    if (!await User.exists({ _id: reminder.user._id, caregiver })) return false;

    if (!parent) return false;

    // Format notification for parent
    const isAutomatic = reminder.missedAt ? "automatically " : "";
    const medicineNames = reminder.medicine?.name;

    const notificationToParent = {
      title: "Missed Dose Alert",
      body: `${reminder?.user?.name} has ${isAutomatic}missed their dose of ${medicineNames}`,
      type: "missed"
    };

    // Send push notification to parent
    if (parent.notificationPreferences?.push && parent.fcmToken) {
      await sendPushNotification(parent.fcmToken, notificationToParent);
      logger.info(`Push notification sent to parent ${parent._id}`);
    }

    // Send SMS to parent if enabled
    if (parent.notificationPreferences?.sms && parent.phone) {
      if (!await User.exists({ _id: reminder.user._id, caregiver })) return false;
      await sendMissedDoseSMS(parent, reminder);
      logger.info(`SMS notification sent to parent ${parent.phone}`);
    }

    // Update reminder to indicate parent was notified
    await Reminder.findByIdAndUpdate(reminder._id, {
      parentNotified: true
    });

    logger.info(
      `Parent ${parent._id} notified about ${
        isAutomatic ? "automatically " : ""
      }missed dose for reminder ${reminder._id}`
    );
    return true;
  } catch (error) {
    logger.error(`Error notifying parent: ${error.message}`);
    return false;
  }
}

// Schedule next occurrence of recurring reminder
async function scheduleNextRecurrence(reminder) {
  try {
    // Calculate next time based on frequency and repeat pattern
    const nextTime = calculateNextTime(reminder);

    // Stop if next time is after schedule end date
    if (reminder.scheduleEnd && nextTime > new Date(reminder.scheduleEnd)) {
      // await Reminder.findByIdAndUpdate(reminder._id, {
      //   status: "missed",
      //   missedAt: new Date()
      // });
      logger.info(
        `Reminder ${reminder._id} has reached its end date, no more occurrences`
      );
      return null;
    }

    // Create new reminder for next occurrence
    const newReminder = new Reminder({
      medicine: reminder.medicine.id,
      user: reminder.user._id,
      category: reminder.category,
      dosage: reminder.dosage,
      instructions: reminder.instructions,
      scheduleStart: reminder.scheduleStart,
      scheduleEnd: reminder.scheduleEnd,
      frequency: reminder.frequency,
      time: nextTime,
      repeat: reminder.repeat,
      daysOfWeek: reminder.daysOfWeek,
      daysOfMonth: reminder.daysOfMonth,
      repeatInterval: reminder.repeatInterval,
      repeatUnit: reminder.repeatUnit,
      active: true
    });

    // Save the new reminder
    const savedReminder = await newReminder.save();

    // Schedule the notification
    await scheduleReminder(savedReminder._id, nextTime);

    logger.info(
      `Created and scheduled next occurrence for reminder ${
        reminder._id
      } at ${nextTime.toISOString()}`
    );
    return { success: true, reminderId: savedReminder._id };
  } catch (error) {
    logger.error(`Error creating next occurrence: ${error.message}`);
    return null;
  }
}

// Create next reminder occurrence
// async function createNextOccurrence(reminder) {
//   try {
//     // Calculate next time based on frequency and repeat pattern
//     const nextTime = calculateNextTime(reminder);

//     // Stop if next time is after schedule end date
//     if (reminder.scheduleEnd && nextTime > new Date(reminder.scheduleEnd)) {
//       // await Reminder.findByIdAndUpdate(reminder._id, {
//       //   status: "missed",
//       //   missedAt: new Date()
//       // });
//       logger.info(
//         `Reminder ${reminder._id} has reached its end date, no more occurrences`
//       );
//       return null;
//     }

//     const newReminder = new Reminder({
//       medicine: reminder.medicine.id,
//       user: reminder.user._id,
//       scheduleStart: reminder.scheduleStart,
//       scheduleEnd: reminder.scheduleEnd,
//       frequency: reminder.frequency,
//       time: nextTime,
//       repeat: reminder.repeat,
//       daysOfWeek: reminder.daysOfWeek,
//       daysOfMonth: reminder.daysOfMonth,
//       repeatInterval: reminder.repeatInterval,
//       repeatUnit: reminder.repeatUnit,
//       active: true
//     });
//     // Save the new reminder
//     const savedReminder = await newReminder.save();

//     // Schedule the notification
//     await scheduleReminder(savedReminder._id, nextTime);

//     logger.info(
//       `Created and scheduled next occurrence for reminder ${
//         reminder._id
//       } at ${nextTime.toISOString()}`
//     );
//     return { success: true, reminderId: savedReminder._id };
//   } catch (error) {
//     logger.error(`Error creating next occurrence: ${error.message}`);
//     return null;
//   }
// }

/**
 * Calculate next time for recurring reminder
 * @param {Object} reminder - Reminder document
 * @returns {Date} - Next reminder time
 */
function calculateNextTime(reminder) {
  const currentTime = new Date(reminder.time);
  let nextTime = new Date(currentTime);

  switch (reminder.repeat) {
    case "daily":
      nextTime.setDate(nextTime.getDate() + 1);
      break;

    case "weekly":
      if (
        Array.isArray(reminder.daysOfWeek) &&
        reminder.daysOfWeek.length > 0
      ) {
        // Find next day of week
        const currentDayOfWeek = currentTime.getDay();
        const sortedDays = [...reminder.daysOfWeek].sort();

        // Find next available day
        const nextDay = sortedDays.find((day) => day > currentDayOfWeek);

        if (nextDay !== undefined) {
          // Next day is in current week
          const daysToAdd = nextDay - currentDayOfWeek;
          nextTime.setDate(nextTime.getDate() + daysToAdd);
        } else {
          // Next day is in next week
          const daysToAdd = 7 - currentDayOfWeek + sortedDays[0];
          nextTime.setDate(nextTime.getDate() + daysToAdd);
        }
      } else {
        // Default to next week if no days specified
        nextTime.setDate(nextTime.getDate() + 7);
      }
      break;

    case "monthly":
      if (
        Array.isArray(reminder.daysOfMonth) &&
        reminder.daysOfMonth.length > 0
      ) {
        const currentDay = currentTime.getDate();
        const currentMonth = currentTime.getMonth();
        const currentYear = currentTime.getFullYear();
        const sortedDays = [...reminder.daysOfMonth].sort((a, b) => a - b);

        // Find next day of month
        const nextDay = sortedDays.find((day) => day > currentDay);

        if (nextDay !== undefined) {
          // Next day is in current month
          nextTime = new Date(
            currentYear,
            currentMonth,
            nextDay,
            currentTime.getHours(),
            currentTime.getMinutes()
          );
        } else {
          // Next day is in next month
          nextTime = new Date(
            currentYear,
            currentMonth + 1,
            sortedDays[0],
            currentTime.getHours(),
            currentTime.getMinutes()
          );
        }
      } else {
        // Default to next month same day
        nextTime.setMonth(nextTime.getMonth() + 1);
      }
      break;

    case "custom":
      if (reminder.repeatInterval && reminder.repeatUnit) {
        switch (reminder.repeatUnit) {
          case "hours":
            nextTime.setHours(nextTime.getHours() + reminder.repeatInterval);
            break;
          case "days":
            nextTime.setDate(nextTime.getDate() + reminder.repeatInterval);
            break;
          case "weeks":
            nextTime.setDate(nextTime.getDate() + reminder.repeatInterval * 7);
            break;
          case "months":
            nextTime.setMonth(nextTime.getMonth() + reminder.repeatInterval);
            break;
        }
      }
      break;

    default:
      // No repeat, keep original time
      break;
  }

  return nextTime;
}

// Schedule a reminder notification
async function scheduleReminder(reminderId, reminderTime) {
  try {
    // Make sure reminderTime is in the future
    if (reminderTime <= new Date()) {
      logger.warn(`Reminder time for ${reminderId} is in the past, skipping`);
      return false;
    }

    // Calculate delay in milliseconds
    const delay = reminderTime.getTime() - Date.now() - 19800000;

    // Add to reminder queue with delay - don't pass io object
    await reminderQueue.add(
      "reminder",
      {
        reminderId: reminderId.toString()
      },
      {
        jobId: reminderJobId(reminderId, reminderTime),
        delay,
        attempts: 3,
        backoff: {
          type: "exponential",
          delay: 60000 // 1 minute
        },
        removeOnComplete: true
      }
    );
    return true;
  } catch (error) {
    logger.error(`Error scheduling reminder: ${error.message}`);
    return false;
  }
}

// Schedule reminders within a date range
async function scheduleRemindersInRange(startDate, endDate, userId) {
  try {
    // Convert to Date objects if they're not already
    startDate = new Date(addISTOffset(startDate));
    endDate = new Date(addISTOffset(endDate));

    logger.info(
      `Scheduling reminders between ${startDate.toISOString()} and ${endDate.toISOString()}`
    );

    // Build query for reminders within date range
    const query = {
      time: { $gte: startDate, $lte: endDate },
      active: true,
      status: { $in: ["pending", "snoozed"] }
    };

    if (userId !== undefined) query.user = userId;

    // Process reminders in batches to avoid memory issues
    const batchSize = 100;
    let skip = 0;
    let hasMore = true;
    let totalScheduled = 0;
    let totalFound = 0;

    // Process in batches
    while (hasMore) {
      // Find batch of reminders
      const reminders = await Reminder.find(query)
        .sort({ time: 1 })
        .skip(skip)
        .limit(batchSize)
        .lean();

      totalFound += reminders.length;

      if (reminders.length < batchSize) {
        hasMore = false;
      }

      logger.info(
        `Found ${reminders.length} reminders in batch, processing...`
      );

      // Schedule each reminder in the batch
      for (const reminder of reminders) {
        let reminderTime;

        // Use snoozed time if available
        if (reminder.status === "snoozed" && reminder.snoozedUntil) {
          reminderTime = new Date(reminder.snoozedUntil);
        } else {
          reminderTime = new Date(reminder.time);
        }

        // Only schedule if time is in the future
        if (reminderTime > new Date()) {
          await scheduleReminder(reminder._id, reminderTime);
          totalScheduled++;
          logger.debug(
            `Scheduled reminder ${
              reminder._id
            } for ${reminderTime.toISOString()}`
          );
        } else {
          logger.warn(
            `Reminder ${
              reminder._id
            } time ${reminderTime.toISOString()} is in the past, skipping`
          );
        }
      }

      skip += batchSize;
    }

    logger.info(
      `Found ${totalFound} reminders, scheduled ${totalScheduled} reminders between ${startDate.toISOString()} and ${endDate.toISOString()}`
    );
    return totalScheduled;
  } catch (error) {
    logger.error(`Error scheduling reminders in range: ${error.message}`);
    logger.error(`Error stack: ${error.stack}`);
    return 0;
  }
}

// Initialize reminders for upcoming period
async function initializeReminders() {
  try {
    logger.info("Starting to initialize reminders...");

    // Schedule reminders for the next 2 days
    const scheduledCount = await scheduleRemindersInRange(
      getCurrentDateTime(),
      addHoursToDate(48)
    );

    logger.info(`Initialized ${scheduledCount} reminders for the next 2 days`);
    return scheduledCount;
  } catch (error) {
    logger.error(`Error initializing reminders: ${error.message}`);
    logger.error(`Error stack: ${error.stack}`);
    return 0;
  }
}

// Clean up all queues
async function cleanupQueues() {
  try {
    // drain(true) removes waiting and delayed jobs, like Bull's empty()
    await reminderQueue.drain(true);
    await missedDoseQueue.drain(true);
    // await recurringReminderQueue.empty();
    logger.info("All queues emptied successfully");
    return true;
  } catch (error) {
    logger.error(`Error cleaning up queues: ${error.message}`);
    return false;
  }
}

// Pause all queue processing
async function pauseQueues() {
  try {
    await reminderQueue.pause();
    await missedDoseQueue.pause();
    // await recurringReminderQueue.pause();
    logger.info("All queues paused");
    return true;
  } catch (error) {
    logger.error(`Error pausing queues: ${error.message}`);
    return false;
  }
}

// Resume all queue processing
async function resumeQueues() {
  try {
    await reminderQueue.resume();
    await missedDoseQueue.resume();
    // await recurringReminderQueue.resume();
    logger.info("All queues resumed");
    return true;
  } catch (error) {
    logger.error(`Error resuming queues: ${error.message}`);
    return false;
  }
}

// Get queues status
async function getQueuesStatus() {
  try {
    // const [reminderCount, missedDoseCount, recurringCount] = await Promise.all([
    const [reminderCount, missedDoseCount] = await Promise.all([
      reminderQueue.getJobCounts(),
      missedDoseQueue.getJobCounts()
      // recurringReminderQueue.getJobCounts()
    ]);

    return {
      reminderQueue: reminderCount,
      missedDoseQueue: missedDoseCount
      // recurringReminderQueue: recurringCount
    };
  } catch (error) {
    logger.error(`Error getting queue status: ${error.message}`);
    return null;
  }
}

/**
 * Schedule all active reminders for a specific user
 * @param {string} userId - User ID to schedule reminders for
 * @returns {Promise<number>} - Number of scheduled reminders
 */
async function scheduleUserReminders(userId) {
  try {
    logger.info(`Scheduling reminders for user ${userId}`);

    // Schedule this user's reminders
    const count = await scheduleRemindersInRange(
      getCurrentDateTime(),
      addHoursToDate(0.3),
      userId
    );

    logger.info(`Scheduled ${count} reminders for user ${userId}`);
    return count;
  } catch (error) {
    logger.error(
      `Error scheduling reminders for user ${userId}: ${error.message}`
    );
    return 0;
  }
}

/**
 * Cancel a specific reminder job
 * @param {string} reminderId - Reminder ID to cancel
 */
const cancelReminder = async (reminderId) => {
  try {
    // Find the existing jobs for this reminder
    const reminderJobKey = `bull:medication-reminders:${reminderId}`;
    const missedDoseJobKey = `bull:missed-dose-checks:${reminderId}`;

    // Clean up reminder job if exists
    const reminderJobs = await reminderQueue.getJobs([
      "delayed",
      "active",
      "waiting"
    ]);
    for (const job of reminderJobs) {
      if (job.data.reminderId === reminderId.toString()) {
        // BullMQ refuses to remove a locked active job; keep cancelling the rest.
        await job.remove().catch((error) =>
          logger.warn(`Could not remove job ${job.id}: ${error.message}`));
        logger.info(`Cancelled reminder job for ${reminderId}`);
      }
    }

    // Clean up missed dose job if exists
    const missedDoseJobs = await missedDoseQueue.getJobs([
      "delayed",
      "active",
      "waiting"
    ]);
    for (const job of missedDoseJobs) {
      if (job.data.reminderId === reminderId.toString()) {
        // BullMQ refuses to remove a locked active job; keep cancelling the rest.
        await job.remove().catch((error) =>
          logger.warn(`Could not remove job ${job.id}: ${error.message}`));
        logger.info(`Cancelled missed dose job for ${reminderId}`);
      }
    }

    logger.info(`Cancelled reminder ${reminderId}`);
    return true;
  } catch (error) {
    logger.error(`Error cancelling reminder ${reminderId}: ${error.message}`);
    return false;
  }
};

/**
 * Reschedule a snoozed reminder
 * @param {string} reminderId - Reminder ID
 * @param {Date|string} snoozedUntil - Time to snooze until
 */
// Move a reminder's queued jobs to its snoozed time. The caller has already
// saved status "snoozed" and snoozedUntil. Returns false if it couldn't queue.
const snoozeReminder = async (reminderId, snoozedUntil) => {
  try {
    const snoozedTime = new Date(snoozedUntil);

    // Drop the job for the original time and its missed-dose check
    await cancelReminder(reminderId);

    // Ring again at the snoozed time
    const queued = await scheduleReminder(reminderId, snoozedTime);
    if (!queued) return false;

    logger.info(
      `Snoozed reminder ${reminderId} until ${snoozedTime.toISOString()}`
    );
    return true;
  } catch (error) {
    logger.error(`Error snoozing reminder ${reminderId}: ${error.message}`);
    return false;
  }
};

module.exports = {
  reminderQueue,
  missedDoseQueue,
  // recurringReminderQueue,
  scheduleReminder,
  scheduleRemindersInRange,
  scheduleUserReminders,
  initializeReminders,
  cleanupQueues,
  pauseQueues,
  resumeQueues,
  getQueuesStatus,
  initializeQueues,
  dueTime,
  claimNextOccurrence,
  reminderJobId,
  missedCheckJobId,
  startWorkers,
  stopWorkers,
  cancelReminder,
  snoozeReminder,
  calculateNextTime,
  scheduleNextRecurrence
};
