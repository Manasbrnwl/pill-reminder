const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

// Run the real handlers with only the explicitly supplied service doubles.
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
const other = "b".repeat(24);
function response() {
  return {
    code: 200,
    status(code) { this.code = code; return this; },
    sendStatus(code) { this.code = code; return this; },
    json(body) { this.body = body; return this; }
  };
}

// Model the conditional writes used by the handlers, sharing one record
// between separate service instances. No network or bcrypt implementation.
function collection(record) {
  const read = key => key.split(".").reduce((v, k) => v?.[k], record);
  const matches = filter => Object.entries(filter).every(([key, expected]) => {
    if (key === "$or") return expected.some(matches);
    const actual = read(key);
    if (expected == null) return actual == null;
    if (typeof expected !== "object") return actual === expected;
    if ("$ne" in expected) return actual !== expected.$ne;
    if ("$lte" in expected) return actual <= expected.$lte;
    if ("$lt" in expected) return actual < expected.$lt;
    if ("$gt" in expected) return actual > expected.$gt;
    throw Error("Unexpected condition");
  });
  function apply(filter, update) {
    if (!matches(filter)) return null;
    Object.assign(record, update.$set);
    for (const k in update.$unset) delete record[k];
    for (const k in update.$inc) record[k] += update.$inc[k];
    return { ...record, matchOTP(code) { return this.otp === "mock-" + code; } };
  }
  return {
    exists: async filter => matches(filter),
    updateOne: async (...args) => apply(...args),
    findOneAndUpdate(filter, update) {
      const value = apply(filter, update);
      return { select: () => value, then: resolve => resolve(value) };
    }
  };
}

function otpFixture(delivered = true) {
  const record = { _id: owner, email: "test@example.invalid" };
  const User = collection(record);
  const service = () => load("utils/otp.js", {
    "../src/models/User": User,
    "./notifications": { sendEmailNotification: async () => delivered },
    bcrypt: { hash: async code => "mock-" + code },
    "node:crypto": { randomInt: () => 123456 }
  });
  return { record, service, send: purpose => service().generateAndSaveOTP(record.email, purpose),
    check: (purpose, code = "123456") => service().verifyOTP(owner, code, purpose) };
}

test("delivery failure invalidates the code", async () => {
  const f = otpFixture(false);
  assert.equal((await f.send("login")).success, false);
  assert.equal(f.record.otp, undefined);
});

test("purpose binding, expiry and single consumption", async () => {
  const f = otpFixture();
  const start = Date.now();
  assert.ok((await f.send("reset")).success);
  assert.ok(f.record.otpExpiry >= start + 600000 && f.record.otpExpiry <= Date.now() + 600000);
  assert.equal((await f.check("login")).success, false);
  const results = await Promise.all([f.check("reset"), f.check("reset")]);
  assert.equal(results.filter(r => r.success).length, 1);
  await f.send("login");
  assert.equal((await f.check("reset")).success, false);
  f.record.otpExpiry = new Date(0);
  assert.equal((await f.check("login")).success, false);
});

test("attempts and sends survive new workers, resends and purpose changes", async () => {
  const f = otpFixture();
  await f.send("login");
  await Promise.all(Array.from({ length: 8 }, () => f.check("login", "654321")));
  assert.equal(f.record.otpAttempts, 5);
  await f.send("reset");
  assert.equal((await f.check("reset")).success, false);
  assert.ok((await f.send("login")).success);
  assert.equal((await f.send("login")).success, false);
  f.record.otpAttemptsUntil = f.record.otpSendsUntil = new Date(0);
  assert.ok((await f.send("login")).success);
  assert.ok((await f.check("login")).success);
});

function users(User) {
  return load("src/controllers/userController.js", {
    "../models/User": User, jsonwebtoken: {}, "../../utils/otp": {},
    "../../utils/firebase": {}, "node:crypto": require("node:crypto")
  });
}

test("provider accounts cannot use local passwords or OTPs", async () => {
  let compared = false;
  const account = { firebaseUid: "provider-id", matchPassword() { compared = true; } };
  const res = response();
  await users({ findOne: () => ({ select: () => account }) }).loginUser({
    body: { email: "test@example.invalid", password: "placeholder" }
  }, res);
  assert.equal(res.code, 401);
  assert.equal(compared, false);
  const f = otpFixture();
  f.record.firebaseUid = account.firebaseUid;
  assert.equal((await f.send("reset")).success, false);
  assert.equal((await f.send("login")).success, false);
});

test("unversioned sessions stop before account lookup", async () => {
  const auth = load("src/middleware/auth.js", {
    jsonwebtoken: { verify: () => ({ id: owner }) },
    "../models/User": {}
  });
  const res = response();
  await auth.protect({ headers: { authorization: "Bearer mock" } }, res, assert.fail);
  assert.equal(res.code, 401);
});

test("legacy links and pending requests give no access, consent and revocation take effect", async () => {
  const row = { _id: owner, email: "test@example.invalid", parent: other };
  const User = collection(row);
  const auth = load("src/middleware/auth.js", { jsonwebtoken: {}, "../models/User": User });
  const api = users({ ...User, exists: async filter => filter._id === other });
  const access = async () => {
    let allowed = false;
    await auth.checkRelationship({ user: { id: other }, params: { dependentId: owner } },
      response(), () => { allowed = true; });
    return allowed;
  };
  assert.equal(await access(), false);
  await api.linkDependent({ user: { id: other }, body: { dependentEmail: row.email } }, response());
  assert.ok(row.invitation.id);
  assert.equal(await access(), false);
  const request = { user: { id: owner, invitation: row.invitation },
    body: { id: row.invitation.id, accept: true } };
  await api.respondInvitation({ ...request, user: { ...request.user, id: other } }, response());
  assert.equal(await access(), false);
  await api.respondInvitation(request, response());
  assert.equal(await access(), true);
  await api.unlinkDependent({ user: { id: "c".repeat(24) }, params: { dependentId: owner } }, response());
  assert.equal(await access(), true);
  await api.revokeCaregiver({ user: { id: owner } }, response());
  await api.respondInvitation(request, response());
  assert.equal(await access(), false);
});

test("foreign IDs cannot read, update, delete or change dose status", async () => {
  const filters = [];
  const model = { findOne(filter) {
    filters.push(filter);
    return { select: () => null, populate: () => null, then: resolve => resolve(null) };
  } };
  const services = { "../models/Medicine": model, "../models/Reminder": model,
    "../models/User": {}, "../../utils/queueService": {}, "../default/common": {}, mongoose: {} };
  const medicines = load("src/controllers/medicineController.js", services);
  const reminders = load("src/controllers/reminderController.js", services);
  for (const handler of [medicines.getMedicine, medicines.updateMedicine, medicines.deleteMedicine,
    reminders.getReminder, reminders.updateReminder, reminders.deleteReminder,
    reminders.markMedicineAsTaken, reminders.markMedicineAsMissed, reminders.snoozeReminder]) {
    const res = response();
    await handler({ user: { id: owner }, params: { id: other }, body: {} }, res);
    assert.equal(res.code, 404);
    const filter = filters.shift();
    assert.equal(filter.user, owner);
    assert.equal(filter._id, other);
  }
  const res = response();
  await reminders.createReminderForDependent({}, res);
  assert.equal(res.code, 403);
});

test("both Redis clients require TLS with hostname and chain validation", () => {
  const options = require("../config/redisOptions");
  for (const url of [undefined, "redis://localhost", "rediss://127.0.0.1",
    "rediss://cache.invalid/0?tls=false"]) assert.throws(() => options(url));
  const { bull, client } = options("rediss://cache.invalid:6380/2");
  assert.equal(client.socket.tls, true);
  assert.equal(bull.port, 6380);
  assert.equal(bull.db, 2);
  for (const tls of [bull.tls, client.socket]) {
    assert.equal(tls.rejectUnauthorized, true);
    assert.equal(tls.servername, "cache.invalid");
    assert.equal(tls.checkServerIdentity, undefined);
  }
});

test("logout clears only the authenticated session and its push token", async () => {
  let cleared = false;
  const controller = load("src/controllers/userController.js", {
    "../models/User": { updateOne: async (filter, update) => {
      assert.equal(filter._id, "account");
      assert.equal(filter.jwtToken, "session");
      assert.deepEqual(Object.keys(update.$unset).sort(), ["fcmToken", "jwtToken"]);
      cleared = true;
    } },
    jsonwebtoken: {}, "../../utils/otp": {}, "../../utils/firebase": {}
  });
  await controller.logoutUser({ user: { id: "account", jwtToken: "session" } },
    { json: () => assert.ok(cleared) });
});

test("queue options, scoped scheduling and bounded custom recurrence", async () => {
  const configs = [], workerConfigs = [], jobs = [], saved = [], queries = [];
  class Queue {
    constructor(name, options) { configs.push(options); }
    on() {}
    async add(name, job) { assert.equal(typeof name, "string"); jobs.push(job); }
  }
  class Worker {
    constructor(name, processor, options) {
      assert.equal(typeof processor, "function");
      workerConfigs.push(options);
    }
    on() {}
  }
  class Reminder {
    constructor(data) { Object.assign(this, data); }
    async save() { saved.push(this); return { _id: "next" }; }
    static find(query) {
      queries.push(query);
      return { sort() { return this; }, skip() { return this; },
        limit() { return this; }, lean: async () => [] };
    }
  }
  const queue = load("utils/queueService.js", {
    bullmq: { Queue, Worker }, "./logger": { info() {}, error: assert.fail },
    "../src/models/Reminder": Reminder, "./notifications": {}, "./smsNotification": {},
    "../src/default/common": { addISTOffset: d => d },
    "../config/redisOptions": require("../config/redisOptions")
  }, { REDIS_URL: "rediss://cache.invalid" });
  queue.initializeQueues();
  assert.equal(configs.length, 2);
  // Loading the module (as every API function does) must not consume jobs.
  assert.equal(workerConfigs.length, 0);
  queue.startWorkers();
  queue.startWorkers();
  assert.equal(workerConfigs.length, 2);
  for (const config of [...configs, ...workerConfigs]) {
    assert.equal(config.connection.tls.rejectUnauthorized, true);
    assert.equal(config.prefix, "bullmq");
  }
  for (const config of workerConfigs) assert.equal(config.connection.maxRetriesPerRequest, null);
  const time = new Date(2099, 0, 30, 12);
  const scheduleEnd = new Date(2099, 1, 2, 12);
  await queue.scheduleRemindersInRange(time, scheduleEnd, owner);
  assert.equal(queries[0].user, owner);
  const reminder = { time, scheduleEnd, medicine: { id: other }, user: { _id: owner },
    repeat: "custom", repeatInterval: 3, repeatUnit: "days" };
  await queue.scheduleNextRecurrence(reminder);
  assert.equal(saved[0].time.getTime(), scheduleEnd.getTime());
  assert.equal(saved[0].repeatInterval, 3);
  assert.equal(jobs[0].reminderId, "next");
  await queue.scheduleNextRecurrence({ ...reminder, time: scheduleEnd });
  assert.equal(saved.length, 1);
});

test("node-redis receives the same strict socket policy", async () => {
  let options;
  const client = { on() {}, connect: async () => {}, ping: async () => {} };
  const redis = load("config/redis.js", {
    redis: { createClient(value) { options = value; return client; } },
    "../utils/logger": { error: assert.fail }, dotenv: { config() {} },
    "./redisOptions": require("../config/redisOptions")
  }, { REDIS_URL: "rediss://cache.invalid" });
  await redis.connectRedis();
  assert.equal(options.socket.tls, true);
  assert.equal(options.socket.rejectUnauthorized, true);
  assert.equal(options.socket.servername, "cache.invalid");
});

test("declined and expired invitations cannot be accepted", async () => {
  for (const expired of [true, false]) {
    const invitation = { id: "invite", caregiver: other,
      expires: new Date(Date.now() + (expired ? -1 : 1) * 60000) };
    const row = { _id: owner, invitation };
    const api = users({ ...collection(row), exists: async () => true });
    const req = { user: { id: owner, invitation }, body: { id: "invite", accept: false } };
    if (!expired) {
      const declined = response();
      await api.respondInvitation(req, declined);
      assert.equal(declined.code, 204);
      assert.equal(row.invitation, undefined);
    }
    req.body.accept = true;
    const res = response();
    await api.respondInvitation(req, res);
    assert.equal(res.code, 409);
    assert.equal(row.caregiver, undefined);
  }
});

test("caregiver can relinquish an accepted grant", async () => {
  const row = { _id: owner, caregiver: other };
  const api = users(collection(row));
  await api.unlinkDependent({ user: { id: other }, params: { dependentId: owner } }, response());
  assert.equal(row.caregiver, undefined);
});

test("local password login issues a versioned session accepted by middleware", async () => {
  const account = { _id: owner, matchPassword: async () => true, save: async () => {} };
  let claims;
  const jwt = { sign(payload) { claims = payload; return "session"; }, verify: () => claims };
  const User = { findOne: () => ({ select: () => account }),
    find: () => ({ select: () => [] }), findById: () => ({ select: () => account }) };
  const api = load("src/controllers/userController.js", {
    "../models/User": User, jsonwebtoken: jwt, "../../utils/otp": {},
    "../../utils/firebase": {}, "node:crypto": require("node:crypto")
  });
  const res = response();
  await api.loginUser({ body: { email: "test@example.invalid", password: "placeholder" } }, res);
  assert.equal(res.code, 200);
  assert.equal(claims.sessionVersion, 2);
  const auth = load("src/middleware/auth.js", { "../models/User": User, jsonwebtoken: jwt });
  let accepted = false;
  await auth.protect({ headers: { authorization: "Bearer session" } }, response(),
    () => { accepted = true; });
  assert.ok(accepted);
});

// Fake provider IDs and verification decisions only. No actual SDK or network.
function billing(options = {}) {
  const rows = [];
  const calls = { orders: [], fetches: 0, saves: 0, notices: 0 };
  const session = {};
  const user = {
    _id: owner, streakCount: options.points ?? 2, streakChange: new Date(1),
    fcmToken: "mock", subscription: {
      status: "Premium", autoRenew: true, endDate: new Date(Date.now() + 86400000)
    },
    hasActiveSubscription() { return this.subscription.endDate > new Date(); },
    async save(opts) {
      assert.equal(opts.session, session);
      if (options.failSave) throw Error("Simulated save failure");
      calls.saves++;
    }
  };
  const User = {
    findById(id) {
      assert.equal(id, owner);
      return { session(value) {
        assert.equal(value, session);
        return { exec: async () => user };
      } };
    },
    async findOneAndUpdate(filter, update) {
      assert.equal(filter._id, owner);
      assert.equal(filter["subscription.status"], "Premium");
      assert.ok(filter["subscription.endDate"].$gt instanceof Date);
      assert.deepEqual(Object.keys(update.$set), ["subscription.autoRenew"]);
      user.subscription.autoRenew = update.$set["subscription.autoRenew"];
      return user;
    }
  };
  const find = filter => rows.find(row => Object.entries(filter).every(([k, v]) =>
    v?.$exists === false ? row[k] === undefined : row[k] === v));
  const Payment = {
    collection: { indexes: async () => options.noIndexes ? [] :
      ["orderId", "paymentId", "discountKey"].map(key =>
        ({ key: { [key]: 1 }, sparse: true, unique: true })) },
    db: { async transaction(callback) {
      if (options.noTransactions) throw Error("Transactions unavailable");
      const original = rows.map(row => ({ ...row }));
      const subscription = { ...user.subscription };
      try { await callback(session); }
      catch (error) {
        rows.splice(0, rows.length, ...original);
        user.subscription = subscription;
        throw error;
      }
    } },
    async create(data) {
      const row = { ...data, _id: rows.length + 1 };
      rows.push(row);
      return row;
    },
    async findOne(filter) {
      const row = find(filter);
      return row && { ...row };
    },
    async findOneAndUpdate(filter, update, opts) {
      assert.equal(opts.session, session);
      const row = find(filter);
      if (!row) return null;
      if (rows.some(r => r.paymentId === update.$set.paymentId)) {
        throw Object.assign(Error("Duplicate"), { code: 11000 });
      }
      Object.assign(row, update.$set);
      return row;
    }
  };
  class Provider {
    orders = { create: async data => {
      calls.orders.push(data);
      return { ...data, id: "order_" + calls.orders.length, status: "created",
        ...options.order };
    } };
    payments = { fetch: async id => {
      calls.fetches++;
      if (options.outage) throw Error("Offline");
      return { id, order_id: "order_1", currency: "INR", amount: 12800,
        status: "captured", captured: true, amount_refunded: 0, refund_status: null,
        ...options.remote };
    } };
  }
  const api = load("src/controllers/subscriptionController.js", {
    "../models/User": User, "../models/Payment": Payment, razorpay: Provider,
    "node:crypto": require("node:crypto"), dotenv: { config() {} },
    "../default/common": { addISTOffset: d => d },
    "../../utils/notifications": { sendPushNotification: async () => { calls.notices++; } },
    "razorpay/dist/utils/razorpay-utils": {
      validatePaymentVerification: data => {
        assert.equal(data.order_id, rows[0].orderId);
        return !options.invalid;
      }
    }
  }, { RAZORPAY_KEY_ID: "mock", RAZORPAY_SECRET_KEY: "mock" });
  const invoke = async (name, body, id = owner) => {
    const res = response();
    await api[name]({ user: { id }, body }, res);
    return res;
  };
  return { rows, calls, user, invoke,
    create: (body = { planId: "2" }) => invoke("createPayment", body),
    verify: (changes, id) => invoke("verifyPayment", {
      order_id: "order_1", payment_id: "pay_1", signature: "a".repeat(64), ...changes
    }, id)
  };
}

test("direct grants retired, prices are server-owned and discounted offers cannot multiply", async () => {
  const f = billing();
  assert.equal((await f.invoke("upgradeSubscription", {})).code, 410);
  for (const body of [{ planId: "1" }, { planId: "2", amount: 12900 }, { planId: "9" }]) {
    assert.equal((await f.create(body)).code, 400);
  }
  assert.equal(f.calls.orders.length, 0);
  const order = await f.create();
  assert.equal(order.body.amount, 12800);
  assert.equal(order.body.currency, "INR");
  assert.equal(f.rows[0].user, owner);
  assert.equal(f.rows[0].months, 1);
  assert.equal((await f.create()).body.id, order.body.id);
  assert.equal((await f.create({ planId: "3" })).code, 409);
  assert.equal(f.calls.orders.length, 1);
  assert.equal((await billing({ points: 258 }).create()).code, 409);
});

test("checkout fails closed before requesting orders without indexes or transactions", async () => {
  for (const opts of [{ noIndexes: true }, { noTransactions: true }]) {
    const f = billing(opts);
    assert.equal((await f.create()).code, 503);
    assert.equal(f.calls.orders.length, 0);
  }
  const f = billing({ order: { amount: 13000 } });
  assert.equal((await f.create()).code, 503);
  assert.equal(f.rows.length, 0);
});

test("verification rejects foreign or unknown orders, client duration and bad signatures before fetch", async () => {
  const opts = {};
  const f = billing(opts);
  await f.create();
  assert.equal((await f.verify({}, other)).code, 400);
  assert.equal((await f.verify({ order_id: "order_unknown" })).code, 400);
  assert.equal((await f.verify({ month: 1 })).code, 400);
  opts.invalid = true;
  assert.equal((await f.verify()).code, 400);
  assert.equal(f.calls.fetches, 0);
  assert.equal(f.calls.saves, 0);
});

test("unsettled, refunded, mismatched or unavailable payments never grant access", async () => {
  for (const remote of [{ status: "authorized" }, { captured: false }, { amount_refunded: 1 },
    { refund_status: "partial" }, { order_id: "order_2" }, { id: "pay_2" },
    { amount: 12700 }, { currency: "USD" }]) {
    const f = billing({ remote });
    await f.create();
    assert.equal((await f.verify()).code, 400);
    assert.equal(f.calls.fetches, 1);
    assert.equal(f.rows[0].state, "pending");
    assert.equal(f.calls.saves, 0);
  }
  const f = billing({ outage: true });
  await f.create();
  assert.equal((await f.verify()).code, 503);
  assert.equal(f.calls.saves, 0);
});

test("concurrent verification and later retries grant exactly one stored term", async () => {
  const f = billing();
  const before = f.user.subscription.endDate.getTime();
  await f.create();
  const results = await Promise.all([f.verify(), f.verify()]);
  assert.equal(results.filter(r => r.body?.alreadyApplied).length, 1);
  assert.equal((await f.verify()).body.alreadyApplied, true);
  assert.equal((await f.verify({ payment_id: "pay_other" })).code, 400);
  assert.equal(f.calls.saves, 1);
  assert.equal(f.calls.notices, 1);
  assert.equal(f.user.subscription.endDate.getTime(), before + 30 * 86400000);
  assert.equal(f.rows[0].paymentId, "pay_1");
  assert.equal(f.rows[0].state, "applied");
});

test("failed subscription save rolls back the claim in the transaction double", async () => {
  const f = billing({ failSave: true });
  await f.create();
  assert.equal((await f.verify()).code, 503);
  assert.equal(f.rows[0].state, "pending");
  assert.equal(f.calls.notices, 0);
});

test("cancellation never grants additional days or erases paid time", async () => {
  const f = billing();
  const end = f.user.subscription.endDate;
  const res = await f.invoke("cancelSubscription", {});
  assert.equal(res.code, 200);
  assert.equal(f.user.subscription.autoRenew, false);
  assert.equal(f.user.subscription.endDate, end);
  assert.equal(f.user.subscription.status, "Premium");
});

test("subscription gates enforce expiry unless explicitly disabled", async () => {
  for (const flag of [undefined, "true", "1", "unknown", "false", "0"]) {
    const gate = load("src/middleware/auth.js", {
      jsonwebtoken: {}, "../models/User": { findById: async () => ({
        hasActiveSubscription: () => false, subscription: {}
      }) }
    }, { SUBSCRIPTION_FLAG: flag });
    const res = response();
    let passed = false;
    await gate.checkSubscription({ user: { id: owner } }, res, () => { passed = true; });
    assert.equal(passed, ["false", "0"].includes(flag));
    if (!passed) assert.equal(res.code, 403);
  }
});

test("expired accounts start a new term using the six- or twelve-month server plan", async () => {
  for (const [planId, amount, days] of [["3", 74900, 180], ["4", 129900, 360]]) {
    const f = billing({ points: 0, remote: { amount } });
    f.user.subscription.endDate = new Date(0);
    f.user.subscription.status = "Expired";
    const order = await f.create({ planId });
    assert.equal(order.body.amount, amount);
    const start = Date.now();
    assert.equal((await f.verify()).body.valid, true);
    const sub = f.user.subscription;
    assert.equal(sub.status, "Premium");
    assert.ok(sub.startDate.getTime() >= start);
    assert.equal(sub.endDate - sub.startDate, days * 86400000);
  }
});

test("an active trial retains its remaining time when upgraded", async () => {
  const f = billing();
  f.user.subscription.status = "Free";
  const end = f.user.subscription.endDate.getTime();
  await f.create();
  assert.equal((await f.verify()).body.valid, true);
  assert.equal(f.user.subscription.status, "Premium");
  assert.equal(f.user.subscription.endDate.getTime(), end + 30 * 86400000);
});

test("request sanitizer escapes markup, collapses repeated query params and keeps req.query writable", () => {
  const { sanitizeRequest } = require("../src/middleware/sanitize");
  const body = JSON.parse('{"name":"<b>x</b>","list":["<i>",1],"__proto__":{"admin":true}}');
  const req = { body, query: Object.freeze({ a: ["1", "<2>"], b: "<3>" }) };
  let called = false;
  sanitizeRequest(req, {}, () => { called = true; });
  assert.ok(called);
  assert.equal(req.body.name, "&lt;b>x&lt;/b>");
  assert.deepEqual(req.body.list, ["&lt;i>", 1]);
  assert.equal(req.body.admin, undefined);
  assert.equal({}.admin, undefined);
  assert.equal(req.query.a, "&lt;2>");
  assert.equal(req.query.b, "&lt;3>");
  assert.deepEqual(req.queryPolluted.a, ["1", "&lt;2>"]);
});
