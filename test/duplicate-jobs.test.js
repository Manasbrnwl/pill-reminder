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

const owner = "a".repeat(24);
const MIN = 60000;
const value = (x) => (x instanceof Date ? x.getTime() : x);
const matches = (doc, filter) => Object.entries(filter).every(([key, want]) => {
  if (want && typeof want === "object" && "$in" in want) return want.$in.includes(doc[key]);
  if (want && typeof want === "object" && "$ne" in want) return value(doc[key]) !== value(want.$ne);
  return String(doc[key]) === String(want);
});

// A queue that keeps one job per custom ID, as BullMQ does.
function setup({ upcoming = [], doc = null } = {}) {
  const queued = new Map(), processors = {}, sends = [];
  let anonymous = 0;
  class Queue {
    constructor(name) { this.name = name; }
    on() {}
    async add(name, data, options = {}) {
      const id = options.jobId ?? `auto${++anonymous}`;
      if (typeof options.jobId === "string") {
        assert.ok(!options.jobId.includes(":"), "BullMQ rejects ':' in custom IDs");
        assert.ok(!/^\d+$/.test(options.jobId), "BullMQ rejects integer custom IDs");
      }
      if (!queued.has(`${this.name}/${id}`)) queued.set(`${this.name}/${id}`, { data, options });
      return { id };
    }
    async getJobs() { return []; }
  }
  class Worker {
    constructor(name, processor) { processors[name] = processor; }
    on() {}
  }
  const query = (result) => {
    const promise = Promise.resolve(result);
    promise.populate = () => promise;
    return promise;
  };
  class Reminder {
    constructor(data) { Object.assign(this, data); }
    async save() { return { _id: "next" }; }
    static find() {
      return { sort() { return this; }, skip() { return this; }, limit() { return this; },
        lean: async () => upcoming };
    }
    static findById() {
      return query({ ...doc, medicine: { id: "m1", name: "Metformin" },
        user: { _id: owner, fcmToken: "t", notificationPreferences: { push: true } } });
    }
    static async findByIdAndUpdate(id, update) { Object.assign(doc, update); }
    static async updateOne(filter, update) {
      if (!matches(doc, filter)) return { modifiedCount: 0 };
      Object.assign(doc, update.$set || update);
      return { modifiedCount: 1 };
    }
  }
  const queue = load("utils/queueService.js", {
    bullmq: { Queue, Worker }, "./logger": { info() {}, warn() {}, debug() {}, error: assert.fail },
    "../src/models/Reminder": Reminder,
    "./notifications": { sendPushNotification: async (token, n) => { sends.push(n); }, notifyParent: async () => {} },
    "./smsNotification": { sendReminderSMS: async () => {} },
    "../src/default/common": { addISTOffset: (d) => d, getCurrentDateTime: () => new Date(),
      addHoursToDate: (hours) => new Date(Date.now() + hours * 60 * MIN) },
    "../config/redisOptions": require("../config/redisOptions")
  }, { REDIS_URL: "rediss://cache.invalid" });
  queue.startWorkers();
  const jobs = (name) => [...queued.keys()].filter((k) => k.startsWith(`${name}/`));
  const ring = () => processors["medication-reminders"]({ id: "j", data: { reminderId: "r1" } });
  return { queue, jobs, ring, sends };
}

test("the hourly refresh queues each dose once, however often it runs", async () => {
  const later = (minutes) => new Date(Date.now() + minutes * MIN);
  const { queue, jobs } = setup({ upcoming: [
    { _id: "r1", status: "pending", time: later(30) },
    { _id: "r2", status: "pending", time: later(90) },
    { _id: "r3", status: "snoozed", time: later(-3), snoozedUntil: later(12) }
  ] });
  for (let hour = 0; hour < 3; hour++) await queue.initializeReminders();
  // The user and range schedule endpoints use the same path.
  await queue.scheduleUserReminders(owner);
  assert.equal(jobs("medication-reminders").length, 3);
});

test("a dose gets a new job for a new time, and the same job for the same time", () => {
  const { queue } = setup();
  const at = new Date(Date.now() + 30 * MIN);
  assert.equal(queue.reminderJobId("r1", at), queue.reminderJobId("r1", new Date(at)));
  assert.notEqual(queue.reminderJobId("r1", at), queue.reminderJobId("r1", new Date(at.getTime() + 15 * MIN)));
  assert.notEqual(queue.reminderJobId("r1", at), queue.reminderJobId("r2", at));
  assert.notEqual(queue.reminderJobId("r1", at), queue.missedCheckJobId("r1", at));
});

test("copies of the same job send the notification once and queue one missed-dose check", async () => {
  const doc = { _id: "r1", user: owner, active: true, status: "pending", time: new Date(), repeat: "none" };
  const { ring, sends, jobs } = setup({ doc });
  const results = await Promise.all([ring(), ring(), ring()]);
  assert.equal(sends.length, 1);
  assert.equal(results.filter((r) => r.reason === "already_notified").length, 2);
  assert.equal(jobs("missed-dose-checks").length, 1);
});

test("a snoozed dose still rings again at its snoozed time", async () => {
  const doc = { _id: "r1", user: owner, active: true, status: "pending", time: new Date(), repeat: "none" };
  const { ring, sends } = setup({ doc });
  await ring();
  doc.status = "snoozed";
  doc.snoozedUntil = new Date(Date.now() + 1000);
  await ring();
  await ring();
  assert.equal(sends.length, 2);
});
