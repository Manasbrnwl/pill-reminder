// Sample data used when no API server is configured (VITE_API_URL unset).
// It answers the same endpoints, with the same shapes, as the real backend,
// so every screen can be seen and used. Nothing here is sent anywhere.
// Every name and figure is sample content: see web/README.md.

import { clockNow, toWallIso, addDays, toMinutes, fromMinutes, TAKE_WINDOW } from "./time";

const ids = (() => {
  let n = 0;
  return () => (++n).toString(16).padStart(24, "a");
})();

const me = {
  _id: ids(),
  name: "Meera Iyer",
  email: "meera.iyer@example.com", // taste-skill-ignore: reserved sample domain
  phone: "+91 98450 12345",
  role: "user",
  notificationPreferences: { email: false, push: true, sms: false },
};
const father = { _id: ids(), name: "Raghav Iyer", email: "raghav.iyer@example.com", phone: "+91 98450 67890" }; // taste-skill-ignore: reserved sample domain

const medicines = [
  { _id: ids(), user: me._id, name: "Levothyroxine", dosage: "50 mcg", category: "tablet", instructions: "Empty stomach, 30 min before breakfast" },
  { _id: ids(), user: me._id, name: "Metformin", dosage: "500 mg", category: "tablet", instructions: "With food" },
  { _id: ids(), user: me._id, name: "Vitamin D3", dosage: "60,000 IU", category: "capsule", instructions: "With lunch" },
  { _id: ids(), user: me._id, name: "Diclofenac gel", dosage: "1%, thin layer", category: "ointment", instructions: "Left knee" },
  { _id: ids(), user: me._id, name: "Atorvastatin", dosage: "10 mg", category: "tablet", instructions: "At bedtime" },
  { _id: ids(), user: father._id, name: "Amlodipine", dosage: "5 mg", category: "tablet", instructions: "" },
  { _id: ids(), user: father._id, name: "Metformin", dosage: "500 mg", category: "tablet", instructions: "With food" },
  { _id: ids(), user: father._id, name: "Telmisartan", dosage: "40 mg", category: "tablet", instructions: "" },
];
const med = (user, name) => medicines.find((m) => m.user === user && m.name === name);

// Today's doses, by wall-clock time. Statuses are worked out from the clock
// when the data is built, the way the server's own workers would have set them.
const myPlan = [
  ["07:30", "Levothyroxine"],
  ["08:30", "Metformin"],
  ["13:00", "Vitamin D3"],
  ["20:30", "Metformin"],
  ["21:00", "Diclofenac gel"],
  ["21:30", "Atorvastatin"],
];
const fatherPlan = [
  ["09:00", "Amlodipine"],
  ["09:00", "Metformin"],
  ["21:00", "Telmisartan"],
];
// The doses that were not taken in this sample: one of mine, one of his.
const skipped = new Set(["me 13:00", "father 21:00"]);

const now = clockNow();
let reminders = [];
function build() {
  const make = (who, owner, plan) =>
    plan.map(([time, name]) => {
      const minute = toMinutes(time);
      const past = minute + TAKE_WINDOW < now.minutes;
      const status = past ? (skipped.has(`${who} ${time}`) ? "missed" : "taken") : "pending";
      const m = med(owner, name);
      return { _id: ids(), user: owner, medicine: m._id, time: toWallIso(now.date, time), status };
    });
  // Tomorrow's first doses exist too, so "next dose" is honest late at night.
  const tomorrow = addDays(now.date, 1);
  const next = myPlan.slice(0, 2).map(([time, name]) => ({
    _id: ids(), user: me._id, medicine: med(me._id, name)._id, time: toWallIso(tomorrow, time), status: "pending",
  }));
  reminders = [...make("me", me._id, myPlan), ...make("father", father._id, fatherPlan), ...next];
}
build();

// Streak: days in a row on which every dose was taken. 9 here.
const streakPoints = 9;
const trialEnds = new Date(Date.now() + 6 * 86400000).toISOString();

const plans = [
  { id: "1", name: "Free", price: 0, duration: "15 days" },
  { id: "2", name: "Premium", price: 129, duration: "1 month", months: 1 },
  { id: "3", name: "Premium", price: 749, duration: "6 months", months: 6 },
  { id: "4", name: "Premium", price: 1299, duration: "1 year", months: 12 },
];

// Figures that must agree with each other.
{
  const mine = reminders.filter((r) => r.user === me._id && r.time.startsWith(now.date));
  const count = (s) => mine.filter((r) => r.status === s).length;
  console.assert(count("taken") + count("missed") + count("pending") === mine.length, "sample: today's statuses add up");
  console.assert(plans.every((p) => !p.months || p.price * 100 - streakPoints * 50 > 100), "sample: discount stays above ₹1");
}

const populate = (r) => {
  const m = medicines.find((x) => x._id === r.medicine);
  return { ...r, medicine: m && { _id: m._id, id: m._id, name: m.name, category: m.category, dosage: m.dosage, instructions: m.instructions } };
};
const formatted = (r) => {
  const p = populate(r);
  return {
    reminder_id: r._id,
    time: r.time.slice(11, 19),
    status: r.status,
    snoozed_until: r.status === "snoozed" && r.snoozedUntil ? r.snoozedUntil.slice(11, 19) : null,
    medicine_name: p.medicine?.name || r.medicineName || "Unknown",
    medicine_category: p.medicine?.category || r.category || "Unknown",
  };
};
const onDate = (user, date) =>
  reminders.filter((r) => r.user === user && r.time.startsWith(date)).sort((a, b) => a.time.localeCompare(b.time));

const fail = (status, message) => {
  const error = new Error(message);
  error.status = status;
  throw error;
};

/** Answers one API call. Mirrors the real controllers' rules. */
export async function demoRequest(method, path, body) {
  await new Promise((r) => setTimeout(r, 160));
  const url = new URL(path, "http://demo");
  const p = url.pathname.replace(/^\/api/, "");
  const q = url.searchParams;
  const route = `${method} ${p}`;
  let m;

  if (route === "POST /users/login" || route === "POST /users/verify-otp" || route === "POST /users/forgot-password" || route === "POST /users") {
    return { success: true, data: { ...me, dependents: [father], token: "sample" } };
  }
  if (route === "POST /users/request-otp") return { success: true, message: "Code sent", data: { userId: me._id } };
  if (route === "GET /users/logout") return { message: "Logout successful" };
  if (route === "GET /users/profile") {
    return {
      success: true,
      data: { ...me, parent: null, dependents: [father], subscription: { status: "Free", end: trialEnds }, createdAt: new Date(Date.now() - 9 * 86400000).toISOString() },
    };
  }
  if (route === "PUT /users/profile") {
    if (body.name) me.name = body.name;
    if (body.phone) me.phone = body.phone;
    if (body.notificationPreferences) me.notificationPreferences = { ...me.notificationPreferences, ...body.notificationPreferences };
    return { success: true, data: { ...me, token: "sample" } };
  }
  if (route === "DELETE /users") return fail(403, "Sample data can't be deleted. Connect a server to delete an account.");
  if (route === "GET /users/dependents") return { success: true, count: 1, data: [father] };
  if (route === "POST /users/link-dependent") return { success: true, message: "Request received" };
  if (route === "GET /users/caregiver-invitation") return fail(404, "No invitation");
  if ((m = p.match(/^\/users\/unlink-dependent\/(\w+)$/)) && method === "DELETE") return null;

  if (route === "GET /medicines") {
    return { success: true, count: 5, data: medicines.filter((x) => x.user === me._id).map(({ _id, name, dosage, category }) => ({ _id, id: _id, name, dosage, category })) };
  }
  if ((m = p.match(/^\/medicines\/(\w+)$/))) {
    const item = medicines.find((x) => x._id === m[1] && x.user === me._id);
    if (!item) return fail(404, "Medicine not found");
    if (method === "PUT") {
      Object.assign(item, { name: body.name || item.name, dosage: body.dosage || item.dosage, category: body.category || item.category });
      return { success: true, data: item };
    }
    if (method === "DELETE") {
      // Like the server: doses still to come go with the medicine; taken and
      // missed doses stay as history and keep its name.
      medicines.splice(medicines.indexOf(item), 1);
      const open = (r) => r.medicine === item._id && (r.status === "pending" || r.status === "snoozed");
      const removedReminders = reminders.filter(open).length;
      reminders = reminders.filter((r) => !open(r));
      reminders.forEach((r) => { if (r.medicine === item._id) Object.assign(r, { medicineName: item.name, category: item.category }); });
      return { success: true, data: { removedReminders } };
    }
    return { success: true, data: item };
  }

  if (route === "GET /reminders/with-medicine-details") {
    const data = onDate(me._id, q.get("date")).map(formatted);
    return { success: true, count: data.length, data };
  }
  if (route === "GET /reminders") {
    const data = reminders.filter((r) => r.user === me._id).sort((a, b) => a.time.localeCompare(b.time)).map(populate);
    return { success: true, count: data.length, data };
  }
  if ((m = p.match(/^\/reminders\/dependent\/(\w+)$/)) && method === "GET") {
    if (m[1] !== father._id) return fail(403, "Not authorized to access this dependent's data");
    const data = onDate(father._id, q.get("date")).map(formatted);
    return { success: true, count: data.length, data };
  }
  if (route === "GET /reminders/dashboard") {
    const mine = reminders.filter((r) => r.user === me._id);
    const c = { taken: 0, missed: 0, pending: 0, total: 0 };
    mine.forEach((r) => { if (c[r.status] !== undefined) c[r.status]++; c.total++; });
    const counts = {};
    mine.forEach((r) => { counts[r.medicine] = (counts[r.medicine] || 0) + 1; });
    const mostTakenMedicines = Object.entries(counts)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([id, count]) => ({ count, x: medicines.find((y) => y._id === id) }))
      // Like the server's lookup: a deleted medicine drops out of the list.
      .filter(({ x }) => x)
      .map(({ count, x }) => ({ count, name: x.name, category: x.category }));
    return { success: true, data: { user: { name: me.name, email: me.email }, reminderCounts: c, streakPoints, mostTakenMedicines } };
  }
  if (route === "POST /reminders") {
    if (typeof body.medicine_name !== "string" || !body.medicine_name.trim()) return fail(400, "Bad request");
    let item = med(me._id, body.medicine_name);
    if (!item) {
      item = { _id: ids(), user: me._id, name: body.medicine_name, dosage: body.medicine_dosage, category: body.medicine_category, instructions: body.medicine_instructions };
      medicines.push(item);
    }
    for (const time of body.customTimes) reminders.push({ _id: ids(), user: me._id, medicine: item._id, time, status: "pending" });
    return { success: true, message: "All the reminders are set." };
  }
  if ((m = p.match(/^\/reminders\/(\w+)\/(take|miss|snooze)$/)) && method === "PUT") {
    const r = reminders.find((x) => x._id === m[1] && x.user === me._id);
    if (!r) return fail(404, "Reminder not found");
    if (m[2] === "miss") { r.status = "missed"; return { success: true, data: populate(r) }; }
    // Same rules as the server: a snoozed dose is due at its snoozed time, and
    // take or snooze works from 5 minutes before it is due to 5 minutes after.
    const at = clockNow();
    const nowMs = Date.parse(toWallIso(at.date, fromMinutes(at.minutes)));
    const dueMs = Date.parse(r.status === "snoozed" && r.snoozedUntil ? r.snoozedUntil : r.time);
    const window = TAKE_WINDOW * 60000;
    if (m[2] === "snooze") {
      const minutes = body.minutes ?? 15;
      if (!Number.isInteger(minutes) || minutes < 1 || minutes > 60) return fail(400, "Snooze for a whole number of minutes from 1 to 60");
      if (r.status !== "pending" && r.status !== "snoozed") return fail(400, `Reminder is ${r.status}`);
    }
    if (r.status === "missed") return fail(400, "Reminder is missed");
    if (dueMs + window < nowMs) { r.status = "missed"; return fail(400, "Reminder is missed"); }
    if (dueMs - window > nowMs) return fail(400, "Reminder is not yet due");
    if (m[2] === "snooze") {
      r.status = "snoozed";
      r.snoozedUntil = new Date(nowMs + (body.minutes ?? 15) * 60000).toISOString();
      return { success: true, data: populate(r) };
    }
    r.status = "taken";
    return { success: true, data: populate(r) };
  }
  if ((m = p.match(/^\/reminders\/(\w+)$/)) && method === "DELETE") {
    reminders = reminders.filter((x) => x._id !== m[1]);
    return { success: true, data: {} };
  }

  if (route === "GET /subscription/status") {
    return { success: true, data: { subscription: { status: "Free", startDate: new Date(Date.now() - 9 * 86400000).toISOString(), endDate: trialEnds, autoRenew: false } } };
  }
  if (route === "GET /subscription") {
    return {
      success: true,
      data: {
        subscriptionTypes: plans.map((plan) => ({
          ...plan,
          ...(plan.months ? { discounted_price: (plan.price * 100 - streakPoints * 50) / 100 } : {}),
          features: ["Access to all features", "Unlimited reminders", "Analytics", "View Dependents Analytics"],
        })),
      },
    };
  }
  if (route === "POST /subscription/create-payment-order") return fail(503, "Checkout needs a live server. This is sample data.");
  if (route === "POST /subscription/cancel") return fail(409, "No Premium term to cancel");

  return fail(404, `Sample data has no answer for ${route}`);
}
