# Dependency security upgrade

This upgrade fixes the open GitHub Dependabot alerts: 110 alerts across 16 packages. After `npm install`, `npm audit` reports 0 vulnerabilities. The lockfile was regenerated from `package.json`. The old lockfile was out of date: it listed only 9 of the 21 dependencies.

**Node.js 22 or newer is now required** (`engines.node` in package.json). firebase-admin 14 needs it.

## What changed

| Package | Before | After | Alerts fixed |
| --- | --- | --- | --- |
| express | 4.x | 5.3.0 | body-parser, path-to-regexp, proxy-addr, qs |
| mongoose | 6.x | 9.14.1 (driver mongodb 7.10.1) | all mongoose and mongodb alerts |
| nodemailer | 6.x | 11.4.1 | all nodemailer alerts |
| bcrypt | 5.x | 6.0.0 | tar (bcrypt 6 no longer depends on it) |
| jsonwebtoken | 8.x | 9.0.3 | jws |
| bull | 4.16.5 | replaced by **bullmq 6.9.7** | cron-parser (Bull is stuck on 4.x, which has no fixed release) |
| node-schedule | 2.x | removed | cron-parser |
| socket.io | 4.x | removed (no code imported it) | engine.io, ws, socket.io-parser |
| xss-clean, hpp | — | removed (they break on Express 5) | — |
| moment-timezone | — | removed (no code imported it) | — |
| firebase-admin | 13.x | 14.7.0 | uuid (found by npm audit) |
| nodemon (dev) | 2.x | 3.1.15 | minimatch, brace-expansion, semver |

## Code changes the upgrades required

* **Mongoose 9** no longer passes `next()` to pre-save hooks. The hooks in `User.js` and `Reminder.js` were changed to return normally. Without this change, every `save()` would throw.
* **firebase-admin 14** removed the namespaced API (`admin.apps`, `admin.credential`). `utils/firebase.js` now uses the modular `firebase-admin/app`, `/auth` and `/messaging` modules. `getFirebaseAdmin().auth()` and `.messaging()` still work for callers.
* **Express 5** makes `req.query` read-only, so xss-clean and hpp stopped working. `src/middleware/sanitize.js` replaces both and behaves the same way. It escapes `<` in body and query strings, and when a query parameter repeats it keeps the last value and puts the full array in `req.queryPolluted`.
* **BullMQ**: `utils/queueService.js` now creates a `Queue` and a `Worker` for each queue. Jobs are added with a name, `empty()` became `drain(true)`, and job events moved to the Worker. The lock, stall and limiter settings are the same as before.
* **node-schedule**: the hourly and midnight refreshes ran the same function, so `src/index.js` now runs one timer at the top of each hour.

## Deployment notes

* **Redis key prefix changed to `bullmq:`.** BullMQ can't read Bull's data, so jobs still sitting in the old `bull:*` keys won't run. The app reschedules upcoming reminders when it starts and every hour after that. Check that this covers your reminder window. Once the new version is running, the old `bull:medication-reminders:*` and `bull:missed-dose-checks:*` keys can be deleted.
* Run the deployment on Node 22 or newer.

## Verification

* `npm test`: 25/25 pass. This includes a new test for the request sanitizer.
* A smoke test against the real libraries, without a database or network, checked these: the Mongoose 9 save hooks with bcrypt 6 hashing and comparing, Express 5 with the sanitizer over real HTTP, firebase-admin 14 starting up and returning auth and messaging, nodemailer 11 sending through a JSON transport, jsonwebtoken 9 signing, verifying and rejecting `alg: none`, the BullMQ Queue and Worker constructors with the TLS options, and every route module loading.
* **Not yet tested** against live MongoDB, Redis, Gmail SMTP, FCM or Razorpay. Test these in staging before production.
