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
const MIN = 60000;
// Dates compare by value, as MongoDB compares them.
const value = (x) => (x instanceof Date ? x.getTime() : x);
const matches = (doc, filter) => Object.entries(filter).every(([key, want]) => {
  if (want && typeof want === "object" && "$in" in want) return want.$in.includes(doc[key]);
  if (want && typeof want === "object" && "$ne" in want) return value(doc[key]) !== value(want.$ne);
  return String(doc[key]) === String(want);
});

// One reminder held in memory, with the atomic updates the handlers rely on.
function store(doc) {
  const calls = { updates: [], findOneAndUpdate: [] };
  const apply = (update) => Object.assign(doc, update.$set || update);
  const Reminder = {
    findOne(filter) {
      return Promise.resolve(matches(doc, filter) ? { ...doc } : null);
    },
    findOneAndUpdate(filter, update) {
      calls.findOneAndUpdate.push(filter);
      const hit = matches(doc, filter);
      if (hit) apply(update);
      const result = Promise.resolve(hit ? { ...doc } : null);
      result.populate = () => result;
      return result;
    },
    async updateOne(filter, update) {
      calls.updates.push({ filter, update });
      if (!matches(doc, filter)) return { modifiedCount: 0 };
      apply(update);
      return { modifiedCount: 1 };
    }
  };
  return { doc, calls, Reminder };
}

function controller(Reminder, queued = true) {
  const snoozes = [];
  const dueTime = (r) => new Date(r.status === "snoozed" && r.snoozedUntil ? r.snoozedUntil : r.time);
  const api = load("src/controllers/reminderController.js", {
    "../models/Reminder": Reminder, "../models/Medicine": {}, "../models/User": {}, mongoose: {},
    "../default/common": { addISTOffset: (d) => d },
    "../../utils/queueService": {
      dueTime,
      claimNextOccurrence: async () => false,
      snoozeReminder: async (id, until) => { snoozes.push({ id, until }); return queued; }
    }
  });
  const snooze = async (body = {}) => {
    const res = response();
    await api.snoozeReminder({ user: { id: owner }, params: { id: "r1" }, body }, res);
    return res;
  };
  return { api, snooze, snoozes };
}

const reminder = (fields) => ({ _id: "r1", user: owner, status: "pending", time: new Date(), ...fields });

test("snooze accepts only 1 to 60 whole minutes", async () => {
  const { snooze, snoozes } = controller(store(reminder()).Reminder);
  for (const minutes of [0, 61, 1.5, "15", "ten"]) {
    assert.equal((await snooze({ minutes })).code, 400, String(minutes));
  }
  assert.equal(snoozes.length, 0);
});

test("snooze needs an open dose whose window has opened", async () => {
  for (const [fields, message] of [
    [{ status: "taken" }, "Reminder is taken"],
    [{ status: "missed" }, "Reminder is missed"],
    [{ time: new Date(Date.now() + 20 * MIN) }, "Reminder is not yet due"]
  ]) {
    const s = store(reminder(fields));
    const res = await controller(s.Reminder).snooze();
    assert.equal(res.code, 400);
    assert.equal(res.body.message, message);
    assert.equal(s.calls.findOneAndUpdate.length, 0);
  }
});

test("a late snooze marks the dose missed, as a late take does", async () => {
  const s = store(reminder({ time: new Date(Date.now() - 10 * MIN) }));
  const res = await controller(s.Reminder).snooze();
  assert.equal(res.code, 400);
  assert.equal(res.body.message, "Reminder is missed");
  assert.equal(s.doc.status, "missed");
  assert.ok(s.doc.missedAt instanceof Date);
});

test("snooze saves the new time and queues a ring for it", async () => {
  const s = store(reminder());
  const { snooze, snoozes } = controller(s.Reminder);
  const before = Date.now();
  const res = await snooze({ minutes: 10 });
  assert.equal(res.code, 200);
  assert.equal(s.doc.status, "snoozed");
  const until = s.doc.snoozedUntil.getTime();
  assert.ok(until >= before + 10 * MIN && until <= Date.now() + 10 * MIN);
  assert.deepEqual([...s.calls.findOneAndUpdate[0].status.$in], ["pending", "snoozed"]);
  assert.equal(snoozes.length, 1);
  assert.equal(snoozes[0].until.getTime(), until);
});

test("default snooze is 15 minutes and a snoozed dose can be snoozed again at its new time", async () => {
  // Rang 20 minutes ago, was snoozed to now: the window follows the snooze.
  const s = store(reminder({ status: "snoozed", time: new Date(Date.now() - 20 * MIN), snoozedUntil: new Date() }));
  const res = await controller(s.Reminder).snooze();
  assert.equal(res.code, 200);
  assert.ok(Math.abs(s.doc.snoozedUntil.getTime() - (Date.now() + 15 * MIN)) < 1000);
});

test("take follows the snoozed time", async () => {
  const late = store(reminder({ status: "snoozed", time: new Date(Date.now() - 20 * MIN), snoozedUntil: new Date() }));
  late.Reminder.findOne = (filter) => {
    const doc = { ...late.doc, async save() { Object.assign(late.doc, { status: this.status }); } };
    const result = Promise.resolve(matches(late.doc, filter) ? doc : null);
    result.populate = () => result;
    return result;
  };
  const { api } = controller(late.Reminder);
  const res = response();
  await api.markMedicineAsTaken({ user: { id: owner }, params: { id: "r1" } }, res);
  assert.equal(res.code, 200);
  assert.equal(late.doc.status, "taken");
});

test("if the ring can't be queued the dose goes back to how it was", async () => {
  const s = store(reminder());
  const res = await controller(s.Reminder, false).snooze();
  assert.equal(res.code, 503);
  assert.equal(s.doc.status, "pending");
  assert.equal(s.doc.snoozedUntil, null);
});

// The worker side: jobs queued for the original time, rings at the snoozed
// time and missed-dose checks.
function worker(doc) {
  const processors = {}, saved = [], added = [];
  class Queue {
    constructor(name) { this.name = name; }
    on() {}
    async add(name, data, options) { added.push({ queue: this.name, data, options }); return { id: added.length }; }
    async getJobs() { return []; }
  }
  class Worker {
    constructor(name, processor) { processors[name] = processor; }
    on() {}
  }
  const query = (value) => {
    const result = Promise.resolve(value);
    result.populate = () => result;
    return result;
  };
  class Reminder {
    constructor(data) { Object.assign(this, data); }
    async save() { saved.push(this); return { _id: `next${saved.length}` }; }
    static findById() { return query({ ...doc, user: { _id: owner }, medicine: { id: "m1", name: "Metformin" } }); }
    static async findByIdAndUpdate(id, update) { Object.assign(doc, update); }
    static async updateOne(filter, update) {
      if (!matches(doc, filter)) return { modifiedCount: 0 };
      Object.assign(doc, update.$set || update);
      return { modifiedCount: 1 };
    }
    static findOneAndUpdate(filter, update) {
      const { user, ...rest } = filter; // the double holds one user's reminder
      const hit = matches(doc, rest);
      if (hit) Object.assign(doc, update);
      return Promise.resolve(hit ? { ...doc } : null);
    }
  }
  const queue = load("utils/queueService.js", {
    bullmq: { Queue, Worker }, "./logger": { info() {}, warn() {}, error: assert.fail },
    "../src/models/Reminder": Reminder,
    "./notifications": { sendPushNotification: async () => {}, notifyParent: async () => {} },
    "./smsNotification": { sendReminderSMS: async () => {} },
    "../src/default/common": { addISTOffset: (d) => d },
    "../config/redisOptions": require("../config/redisOptions")
  }, { REDIS_URL: "rediss://cache.invalid" });
  queue.startWorkers();
  const ring = () => processors["medication-reminders"]({ id: "j", data: { reminderId: "r1" } });
  const check = () => processors["missed-dose-checks"]({ id: "c", data: { reminderId: "r1" } });
  return { doc, ring, check, saved, added };
}

const daily = (fields) => ({
  _id: "r1", user: owner, active: true, status: "pending", time: new Date(),
  repeat: "daily", scheduleEnd: new Date(Date.now() + 7 * 24 * 60 * MIN), ...fields
});

test("a snoozed dose rings at its snoozed time, not before", async () => {
  const w = worker(daily({ status: "snoozed", snoozedUntil: new Date(Date.now() + 15 * MIN) }));
  assert.equal((await w.ring()).reason, "snoozed_until_later");
  w.doc.snoozedUntil = new Date();
  assert.equal((await w.ring()).success, true);
  assert.equal(w.doc.notificationSent, true);
});

test("tomorrow's dose is created once, however often today's rings", async () => {
  const w = worker(daily());
  await w.ring();
  assert.equal(w.saved.length, 1);
  // The same dose again: a duplicate job, or the ring after a snooze.
  await w.ring();
  w.doc.status = "snoozed";
  w.doc.snoozedUntil = new Date();
  await w.ring();
  assert.equal(w.saved.length, 1);
});

test("the missed-dose check waits for the snoozed window and then closes it", async () => {
  const w = worker(daily({ status: "snoozed", time: new Date(Date.now() - 20 * MIN), snoozedUntil: new Date() }));
  assert.equal((await w.check()).reason, "not_closed_yet");
  assert.equal(w.doc.status, "snoozed");
  w.doc.snoozedUntil = new Date(Date.now() - 6 * MIN);
  await w.check();
  assert.equal(w.doc.status, "missed");
});
