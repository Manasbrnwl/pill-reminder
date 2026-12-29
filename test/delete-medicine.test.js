const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

// Run the real module with only the explicitly supplied service doubles.
function load(file, services, env = {}) {
  const source = fs.readFileSync(path.join(__dirname, "..", file), "utf8");
  const exports = {};
  const context = {
    module: { exports },
    exports, Date, console, process: { env, on() {} },
    require(name) {
      assert.ok(Object.hasOwn(services, name), name);
      return services[name];
    }
  };
  vm.runInNewContext(source, context, { filename: file });
  return context.module.exports;
}

function response() {
  return {
    code: 200,
    status(code) { this.code = code; return this; },
    json(body) { this.body = body; return this; }
  };
}

const owner = "a".repeat(24);
const other = "b".repeat(24);
const medId = "c".repeat(24);
const open = ["pending", "snoozed"];
const matches = (doc, filter) => Object.entries(filter).every(([key, want]) =>
  want && typeof want === "object" && "$in" in want ? want.$in.includes(doc[key]) : String(doc[key]) === String(want));

function setup({ cancelFails = false } = {}) {
  let medicines = [{ _id: medId, user: owner, name: "Metformin", category: "tablet" }];
  let reminders = [
    { _id: "r1", medicine: medId, user: owner, status: "taken" },
    { _id: "r2", medicine: medId, user: owner, status: "missed" },
    { _id: "r3", medicine: medId, user: owner, status: "pending" },
    { _id: "r4", medicine: medId, user: owner, status: "snoozed" },
    { _id: "r5", medicine: "d".repeat(24), user: owner, status: "pending" }
  ];
  const cancelled = [];
  const Medicine = {
    async findOne(filter) {
      const doc = medicines.find((m) => matches(m, filter));
      return doc && { ...doc, async deleteOne() { medicines = medicines.filter((m) => m._id !== doc._id); } };
    }
  };
  const Reminder = {
    find(filter) {
      const rows = reminders.filter((r) => matches(r, filter));
      return { select: () => ({ lean: async () => rows.map((r) => ({ _id: r._id })) }) };
    },
    async deleteMany(filter) { reminders = reminders.filter((r) => !matches(r, filter)); },
    async updateMany(filter, update) { reminders.filter((r) => matches(r, filter)).forEach((r) => Object.assign(r, update.$set)); }
  };
  const api = load("src/controllers/medicineController.js", {
    "../models/Medicine": Medicine, "../models/Reminder": Reminder,
    "../../utils/queueService": {
      cancelReminder: async (id) => { cancelled.push(id); if (cancelFails) throw new Error("redis down"); return true; }
    }
  });
  const remove = async (user = owner) => {
    const res = response();
    await api.deleteMedicine({ user: { id: user }, params: { id: medId } }, res);
    return res;
  };
  return { remove, cancelled, state: () => ({ medicines, reminders }) };
}

test("deleting a medicine removes its upcoming doses and cancels their jobs", async () => {
  const s = setup();
  const res = await s.remove();
  assert.equal(res.code, 200);
  assert.equal(res.body.data.removedReminders, 2);
  const { medicines, reminders } = s.state();
  assert.equal(medicines.length, 0);
  assert.deepEqual(reminders.map((r) => r._id), ["r1", "r2", "r5"]);
  assert.deepEqual(s.cancelled.sort(), ["r3", "r4"]);
});

test("taken and missed doses stay as history with the medicine's name", async () => {
  const s = setup();
  await s.remove();
  const history = s.state().reminders.filter((r) => r.medicine === medId);
  assert.deepEqual(history.map((r) => [r.status, r.medicineName]), [["taken", "Metformin"], ["missed", "Metformin"]]);
  // Another medicine's dose is untouched.
  assert.equal(s.state().reminders.find((r) => r._id === "r5").medicineName, undefined);
});

test("someone else's medicine is not found and nothing is touched", async () => {
  const s = setup();
  const res = await s.remove(other);
  assert.equal(res.code, 404);
  assert.equal(s.state().reminders.length, 5);
  assert.equal(s.cancelled.length, 0);
});

test("a queue that can't be reached doesn't fail the delete", async () => {
  const s = setup({ cancelFails: true });
  const res = await s.remove();
  assert.equal(res.code, 200);
  assert.equal(s.state().reminders.filter((r) => open.includes(r.status) && r.medicine === medId).length, 0);
});

test("day lists show a deleted medicine's history by name", async () => {
  const rows = [
    { _id: "r1", time: new Date("2026-12-30T08:30:00Z"), status: "taken", medicine: null, medicineName: "Metformin", category: "tablet" },
    { _id: "r2", time: new Date("2026-12-30T09:00:00Z"), status: "missed", medicine: null, category: "capsule" }
  ];
  const Reminder = { find: () => ({ populate: () => ({ sort: async () => rows }) }) };
  const api = load("src/controllers/reminderController.js", {
    "../models/Reminder": Reminder, "../models/Medicine": {}, "../models/User": {}, mongoose: {},
    "../default/common": { addISTOffset: (d) => d }, "../../utils/queueService": {}
  });
  const res = response();
  await api.getRemindersWithMedicineDetails({ user: { id: owner }, query: { date: "2026-12-30" } }, res);
  assert.equal(res.code, 200);
  assert.deepEqual(res.body.data.map((r) => [r.medicine_name, r.medicine_category]),
    [["Metformin", "tablet"], ["Unknown", "capsule"]]);
});

test("an open dose left from a medicine deleted earlier is removed, not rung", async () => {
  let doc = { _id: "r1", user: owner, active: true, status: "pending", time: new Date(), repeat: "none" };
  const sends = [];
  const processors = {};
  class Queue { on() {} async add() { return { id: "j" }; } async getJobs() { return []; } }
  class Worker { constructor(name, processor) { processors[name] = processor; } on() {} }
  const query = (value) => { const p = Promise.resolve(value); p.populate = () => p; return p; };
  const Reminder = {
    findById: () => query(doc && { ...doc, medicine: null, user: { _id: owner, fcmToken: "t", notificationPreferences: { push: true } } }),
    async deleteOne(filter) { if (doc && matches(doc, filter)) doc = null; },
    async updateOne() { return { modifiedCount: 1 }; },
    async findByIdAndUpdate() {}
  };
  const queue = load("utils/queueService.js", {
    bullmq: { Queue, Worker }, "./logger": { info() {}, warn() {}, debug() {}, error: assert.fail },
    "../src/models/Reminder": Reminder,
    "./notifications": { sendPushNotification: async (t, n) => { sends.push(n); } },
    "./smsNotification": {},
    "../src/default/common": { addISTOffset: (d) => d },
    "../config/redisOptions": require("../config/redisOptions")
  }, { REDIS_URL: "rediss://cache.invalid" });
  queue.startWorkers();
  const result = await processors["medication-reminders"]({ id: "j", data: { reminderId: "r1" } });
  assert.equal(result.reason, "medicine_deleted");
  assert.equal(doc, null);
  assert.equal(sends.length, 0);
});
