# Medicine Reminder

Medicine reminders for people who take several medicines a day, and for the family members who look after them. Users add medicines and the times to take them, get a push notification at each time, and mark each dose as taken. A caregiver is alerted when someone they look after misses a dose.

This repository holds three parts:

| Part | Where | What it does |
| --- | --- | --- |
| **API** | `src/`, `config/`, `utils/` | Express + MongoDB REST API: accounts, medicines, reminders, caregiving, subscriptions and Razorpay payments |
| **Reminder worker** | `src/worker.js` | BullMQ workers on Redis that send each reminder at its time, check for missed doses and queue the next 48 hours every hour |
| **Web app** | `web/` | React web client for every screen of the API, with a sample-data mode that needs no server ([web/README.md](web/README.md)) |

## Screenshots

All screenshots show the web app's built-in sample data (no server connected), with the clock set to 21:02 IST so one dose is due.

| Today | Add reminder |
| --- | --- |
| ![Today: greeting with the day's one fact, dose tiles, the 24-hour dose line and the dose due now](docs/screenshots/today.png) | ![Add reminder form with a live preview of the push notification](docs/screenshots/add-reminder.png) |
| **Medicines** | **Caregiving** |
| ![Medicines table with dose, form and today's times](docs/screenshots/medicines.png) | ![A caregiver watching a parent's doses for the day](docs/screenshots/caregiving.png) |
| **Plan** | **Settings** |
| ![Plan page with the free trial and the three Premium terms after the streak discount](docs/screenshots/plan.png) | ![Settings: profile, notification channels, password, delete account](docs/screenshots/settings.png) |
| **Sign in** | **Today on a phone** |
| ![Sign-in page with password and email-code options](docs/screenshots/sign-in.png) | <img src="docs/screenshots/today-phone.png" alt="Today screen on a narrow phone-sized window" width="320"> |

## Features

- **Reminders:** one or more times a day, from a first day to a last day, repeating daily, weekly or every few days. A dose can be taken from 5 minutes before to 5 minutes after its time; after that it is marked missed.
- **Notifications:** Firebase Cloud Messaging push, email (Gmail SMTP) and SMS (Twilio, optional).
- **Caregiving:** invite someone by email; they accept in their own account and can withdraw at any time. The caregiver sees their day and is alerted on a missed dose.
- **Adherence:** taken, missed and still-to-take counts, and a streak of days with every dose taken.
- **Subscriptions:** a 15-day free trial, then Premium for 1, 6 or 12 months (₹129, ₹749, ₹1,299) paid through Razorpay. Each streak day takes ₹0.50 off the next order.
- **Accounts:** email and password, one-time email codes, password reset, and Google sign-in on the mobile app.

## How it fits together

```mermaid
flowchart LR
  web["Web app (web/)"] -->|HTTPS + JWT| api["Express API (src/app.js)"]
  mobile["Mobile app"] -->|HTTPS + JWT| api
  api --> mongo[(MongoDB)]
  api -->|add jobs| redis[(Redis / BullMQ)]
  worker["Reminder worker (src/worker.js)"] -->|take jobs| redis
  worker --> mongo
  worker --> fcm["Firebase Cloud Messaging"]
  worker --> mail["Email / SMS"]
  api --> razorpay["Razorpay"]
```

The API only adds jobs to the queue. The worker is the only process that takes them, so the API can run as short-lived serverless functions while the worker runs all the time. `npm start` runs both in one process for local use.

**Time:** the API stores India wall-clock time as if it were UTC (it adds +05:30 before saving), and the web app reads and writes times the same way. Keep this in mind before adding users outside India (see [Ideas to make it better](#ideas-to-make-it-better)).

## Tech stack

- **API:** Node.js 22+, Express 5, Mongoose 9, BullMQ on Redis, firebase-admin, Nodemailer, Twilio, Razorpay, JWT
- **Web:** React 19, Vite, React Router, Motion, two React Bits components
- **Tests:** Node's built-in test runner (`test/security.test.js`)

## Getting started

### Prerequisites

- Node.js 22 or later
- MongoDB (for example MongoDB Atlas)
- Redis reachable over TLS (`rediss://` with a hostname, not an IP address)
- A Firebase project with a service account (for push notifications)
- A Gmail account with an app password (for email)
- Razorpay keys (for payments) and, optionally, a Twilio account (for SMS)

### Install and run the API

```bash
git clone https://github.com/Manasbrnwl/pill-reminder.git
cd pill-reminder
npm install
# create .env with the variables below
npm start          # API + reminder worker in one process, on PORT (default 3000)
npm run dev        # the same, restarting on changes (nodemon)
npm run worker     # the reminder worker on its own
npm test           # security and behaviour tests
```

### Environment variables

Put these in a `.env` file in the repository root. Never commit it; `.gitignore` already excludes `.env*`.

| Variable | Required | What it is |
| --- | --- | --- |
| `MONGODB_URI` | Yes | MongoDB connection string |
| `REDIS_URL` | Yes | `rediss://user:password@host:port`; TLS with a DNS hostname is enforced |
| `JWT_SECRET` | Yes | Long random secret used to sign session tokens |
| `FIREBASE_PROJECT_ID` | Yes | Firebase service account: project ID |
| `FIREBASE_CLIENT_EMAIL` | Yes | Firebase service account: client email |
| `FIREBASE_PRIVATE_KEY` | Yes | Firebase service account: private key (keep the `\n` line breaks) |
| `EMAIL_USER` | Yes | Gmail address that sends codes and alerts |
| `EMAIL_PASS` | Yes | Gmail app password for that address |
| `RAZORPAY_KEY_ID` | For payments | Razorpay key ID; checkout is disabled without it |
| `RAZORPAY_SECRET_KEY` | For payments | Razorpay key secret |
| `TWILIO_ACCOUNT_SID` | No | Twilio SID; SMS is disabled without it |
| `TWILIO_AUTH_TOKEN` | No | Twilio auth token |
| `TWILIO_PHONE_NUMBER` | No | Twilio number SMS is sent from |
| `SUBSCRIPTION_FLAG` | No | Set to `false` or `0` to switch off the subscription check (for testing) |
| `REMOTE` | No | Free value returned by `GET /remote` for the mobile app |
| `PORT` | No | Port for `npm start` (default `3000`) |
| `NODE_ENV` | No | `development` turns on request logging and debug logs |

### Run the web app

```bash
cd web
npm install
npm run dev                                   # sample data, no server needed
VITE_API_URL=http://localhost:3000 npm run dev  # against your local API
```

See [web/README.md](web/README.md) for details.

## Deploying

The repository is prepared for Vercel, **but nothing has been deployed from it yet**:

- **API:** `api/index.js` serves the Express app as a Vercel Function; `vercel.json` rewrites every path to it and runs it in Mumbai (`bom1`).
- **Worker:** the `Dockerfile` builds `src/worker.js`, which `vercel.json` declares as the Vercel Daemon `reminder-worker` (1 instance, 1 GB). Daemons are in public beta, run only for production deployments, and on the Hobby plan count memory for every hour they run, so check the [Daemons limits](https://vercel.com/docs/daemons/limits) first.
- **Web app:** a separate Vercel project with `web/` as its root. A sample-data build is live at <https://medicine-reminder-web-kappa.vercel.app>.

Before the first backend deploy, add every required variable above to the Vercel project (`vercel env add` or the dashboard) and make sure no other copy of the worker uses the same Redis, or each reminder is sent twice.

Any other Node host works too: run `npm start` for both parts in one process, or run the API and `npm run worker` as two processes.

## Known issues

- The hourly refresh queues every pending dose again without a job ID, so a dose can be queued, and its notification sent, more than once.
- Deleting a medicine leaves its reminders, which then show as "Unknown".
- A reminder without instructions sends "It's time to take - Name : undefined".
- Google sign-in needs an FCM token, so the web app offers password and email-code sign-in only.
- The API has not yet been tested end to end against live MongoDB, Redis, email, FCM and Razorpay since the dependency upgrade.

## Ideas to make it better

Ordered roughly by value for the effort. Sizes are rough: **S** is a day or two, **M** about a week, **L** several weeks.

### Fix first

| Idea | Why | Size |
| --- | --- | --- |
| Queue each dose once | The hourly refresh re-adds jobs for doses already queued, so people can get the same reminder several times | S |
| Delete or archive a medicine's reminders with it | Stops "Unknown" reminders from ringing after a medicine is removed | S |
| Leave the instruction out of the notification when it's empty | Removes "undefined" from real notifications | S |
| Store real UTC times and each user's time zone | Times are stored as India time labelled as UTC; this breaks for travel and users abroad | M |
| Rate limiting in Redis instead of memory | Each serverless instance has its own counter, so the limit doesn't hold on Vercel | S |
| End-to-end tests against real MongoDB and Redis in CI (GitHub Actions) | The current tests use stubs; a real run would catch connection and queue problems | M |

### Features users would notice

| Idea | Why | Size |
| --- | --- | --- |
| Web push notifications (installable web app with a service worker) | Lets web users get reminders without the mobile app, and enables Google sign-in on web | M |
| Refill tracking with low-stock alerts | Running out is a common reason for missed doses | M |
| History calendar and a monthly adherence report (PDF) | Something to show a doctor at the next visit | M |
| Caregiver marks a dose as taken for the person they look after | Helps when a parent takes the dose but doesn't use the app | S |
| Escalation when a dose is missed | Remind again after 10 minutes, then alert the caregiver, then call | M |
| Quiet hours and a do-not-disturb window | Avoids night-time alerts for non-urgent medicines | S |
| WhatsApp reminders and an automated voice call | Reaches older users who don't use push notifications | M |
| Hindi and other Indian languages | Most of the people who need reminders most don't read English comfortably | M |
| Add a medicine from a photo of the prescription or strip | Faster setup, fewer typing mistakes | L |
| Doctor appointment and lab-test reminders | Same people, same habit, one place | M |
| Drug interaction warnings from a licensed medicine database | Safety check when a new medicine is added | L |

### Trust, privacy and operations

| Idea | Why | Size |
| --- | --- | --- |
| Consent records, data export and full account deletion under India's DPDP Act | Health data needs clear consent and a way to take it out | M |
| Encrypt sensitive fields (medicine names, instructions) at rest | Limits harm if the database leaks | M |
| Refresh tokens and session lists with remote sign-out | Long-lived tokens are risky on shared family phones | M |
| OpenAPI description of the API | Keeps the web app, the mobile app and this README in step | S |
| Error tracking and alerts on the worker | A stopped worker means silent missed reminders | S |
| Accessibility pass (large text, screen readers, colour contrast) | Many users are older and have low vision | S |

## API Documentation

> This reference predates the web app and the BullMQ upgrade. Where it disagrees with the code, the route files in `src/routes/` are the source of truth.

### Authentication Endpoints

#### Register User

- **URL**: `/api/users`
- **Method**: `POST`
- **Body**:
  ```json
  {
    "name": "User Name",
    "email": "user@example.com",
    "password": "password123",
    "phone": "1234567890",
    "notificationPreferences": {
      "email": true,
      "push": true,
      "sms": false
    }
  }
  ```

#### Login User

- **URL**: `/api/users/login`
- **Method**: `POST`
- **Body**:
  ```json
  {
    "email": "user@example.com",
    "password": "password123"
  }
  ```

### Subscription Endpoints

#### Get Subscription Status

- **URL**: `/api/subscription/status`
- **Method**: `GET`
- **Auth Required**: Yes
- **Response**:
  ```json
  {
    "success": true,
    "data": {
      "subscription": {
        "status": "Free",
        "startDate": "2024-03-15T10:00:00.000Z",
        "endDate": "2024-04-15T10:00:00.000Z",
        "autoRenew": false,
        "paymentMethod": "none"
      }
    }
  }
  ```

#### Purchase or extend Premium

All endpoints require the authenticated account. See [migration prerequisites](SECURITY-MIGRATION.md#razorpay-and-subscriptions) before enabling checkout.

1. GET /api/subscription/ returns the catalog. Paid plan IDs are strings. Plans 2, 3 and 4 grant 30, 180 and 360 days respectively.
2. POST /api/subscription/create-payment-order with only `{"planId":"2"}`. Use the returned id, key_id, amount in paise and currency for checkout. Display the actual order price before confirmation.
3. POST /api/subscription/verify-payment with only order_id, payment_id and signature, mapped from Razorpay Checkout. A successful response contains valid=true. A successful retry can also include alreadyApplied=true. Retry verification of the same payment after a transient failure. Never charge again to recover an interrupted verification.
4. POST /api/subscription/cancel disables the local autoRenew preference for active Premium accounts. Existing access lasts through the recorded end date. This API does not issue refunds or cancel external mandates.

The former POST /api/subscription/upgrade endpoint returns 410. Client-supplied days, month, price, receipt and currency are no longer accepted.

### User Management Endpoints

#### Get User Profile

- **URL**: `/api/users/profile`
- **Method**: `GET`
- **Auth Required**: Yes

#### Update User Profile

- **URL**: `/api/users/profile`
- **Method**: `PUT`
- **Auth Required**: Yes
- **Body**:
  ```json
  {
    "name": "Updated Name",
    "notificationPreferences": {
      "sms": true
    }
  }
  ```

#### Link Dependent

- **URL**: `/api/users/link-dependent`
- **Method**: `POST`
- **Auth Required**: Yes
- **Body**:
  ```json
  {
    "dependentEmail": "dependent@example.com"
  }
  ```

#### Get Dependents

- **URL**: `/api/users/dependents`
- **Method**: `GET`
- **Auth Required**: Yes

### Medicine Stack Endpoints

#### Get All Medicines in Stack

- **URL**: `/api/medicine-stack`
- **Method**: `GET`
- **Auth Required**: Yes
- **Query Parameters**:
  - `category`: Filter by medicine category (e.g., "tablet", "capsule", "syrup")
  - `search`: Search by medicine name
  - `sort`: Sort options ("usage", "name", "-name", "createdAt", "-createdAt")
  - `page`: Page number for pagination
  - `limit`: Number of items per page

#### Example Query Parameters

Here are some example query parameter combinations:

- Get all medicines: `/api/medicine-stack`
- Filter by category: `/api/medicine-stack?category=tablet`
- Search by name: `/api/medicine-stack?search=para`
- Sort by name (ascending): `/api/medicine-stack?sort=name`
- Sort by name (descending): `/api/medicine-stack?sort=-name`
- Sort by most used: `/api/medicine-stack?sort=usage`
- Pagination: `/api/medicine-stack?page=2&limit=10`
- Combined filters: `/api/medicine-stack?category=tablet&search=para&sort=usage&page=2&limit=6`
- **Response**:
  ```json
  {
    "success": true,
    "count": 10,
    "pagination": {
      "total": 100,
      "page": 1,
      "pages": 10
    },
    "data": [
      {
        "_id": "medicineStackId1",
        "name": "Paracetamol",
        "description": "Pain reliever and fever reducer",
        "category": "tablet",
        "usage": 120,
        "createdAt": "2024-03-01T10:00:00.000Z"
      }
    ]
  }
  ```

#### Get Single Medicine from Stack

- **URL**: `/api/medicine-stack/:id`
- **Method**: `GET`
- **Auth Required**: Yes
- **Response**:
  ```json
  {
    "success": true,
    "data": {
      "_id": "medicineStackId1",
      "name": "Paracetamol",
      "description": "Pain reliever and fever reducer",
      "category": "tablet",
      "usage": 120,
      "createdAt": "2024-03-01T10:00:00.000Z"
    }
  }
  ```

#### Add Medicine to Stack

- **URL**: `/api/medicine-stack`
- **Method**: `POST`
- **Auth Required**: Yes
- **Body**:
  ```json
  {
    "name": "Ibuprofen",
    "description": "Non-steroidal anti-inflammatory drug",
    "category": "tablet"
  }
  ```
- **Response**:
  ```json
  {
    "success": true,
    "data": {
      "_id": "medicineStackId2",
      "name": "Ibuprofen",
      "description": "Non-steroidal anti-inflammatory drug",
      "category": "tablet",
      "usage": 0,
      "createdAt": "2024-04-05T10:00:00.000Z"
    }
  }
  ```

#### Update Medicine in Stack

- **URL**: `/api/medicine-stack/:id`
- **Method**: `PUT`
- **Auth Required**: Yes
- **Body**:
  ```json
  {
    "description": "Updated description",
    "category": "capsule"
  }
  ```
- **Response**:
  ```json
  {
    "success": true,
    "data": {
      "_id": "medicineStackId2",
      "name": "Ibuprofen",
      "description": "Updated description",
      "category": "capsule",
      "usage": 0,
      "createdAt": "2024-04-05T10:00:00.000Z"
    }
  }
  ```

### User Medicine Endpoints

#### Get User Medicines

- **URL**: `/api/medicines`
- **Method**: `GET`
- **Auth Required**: Yes
- **Query Parameters**:
  - `active`: Filter by active status ("true" or "false")
- **Response**:
  ```json
  {
    "success": true,
    "count": 2,
    "data": [
      {
        "_id": "userMedicineId1",
        "medicineStack": {
          "_id": "medicineStackId1",
          "name": "Paracetamol",
          "description": "Pain reliever and fever reducer",
          "category": "tablet"
        },
        "dosage": "500mg",
        "instructions": "Take with water",
        "startDate": "2024-04-01T00:00:00.000Z",
        "endDate": "2024-05-01T00:00:00.000Z",
        "active": true
      }
    ]
  }
  ```

#### Add User Medicine

- **URL**: `/api/medicines`
- **Method**: `POST`
- **Auth Required**: Yes
- **Body**:
  ```json
  {
    "medicineStackId": "medicineStackId1",
    "dosage": "500mg",
    "instructions": "Take with water",
    "startDate": "2024-04-01T00:00:00.000Z",
    "endDate": "2024-05-01T00:00:00.000Z"
  }
  ```
- **Response**:
  ```json
  {
    "success": true,
    "data": {
      "_id": "userMedicineId1",
      "medicineStack": {
        "_id": "medicineStackId1",
        "name": "Paracetamol",
        "description": "Pain reliever and fever reducer",
        "category": "tablet"
      },
      "dosage": "500mg",
      "instructions": "Take with water",
      "startDate": "2024-04-01T00:00:00.000Z",
      "endDate": "2024-05-01T00:00:00.000Z",
      "active": true
    }
  }
  ```

#### Get User Medicine

- **URL**: `/api/medicines/:id`
- **Method**: `GET`
- **Auth Required**: Yes
- **Response**:
  ```json
  {
    "success": true,
    "data": {
      "_id": "userMedicineId1",
      "medicineStack": {
        "_id": "medicineStackId1",
        "name": "Paracetamol",
        "description": "Pain reliever and fever reducer",
        "category": "tablet"
      },
      "dosage": "500mg",
      "instructions": "Take with water",
      "startDate": "2024-04-01T00:00:00.000Z",
      "endDate": "2024-05-01T00:00:00.000Z",
      "active": true
    }
  }
  ```

#### Update User Medicine

- **URL**: `/api/medicines/:id`
- **Method**: `PUT`
- **Auth Required**: Yes
- **Body**:
  ```json
  {
    "dosage": "250mg",
    "instructions": "Take after meals",
    "active": false
  }
  ```
- **Response**:
  ```json
  {
    "success": true,
    "data": {
      "_id": "userMedicineId1",
      "medicineStack": {
        "_id": "medicineStackId1",
        "name": "Paracetamol",
        "description": "Pain reliever and fever reducer",
        "category": "tablet"
      },
      "dosage": "250mg",
      "instructions": "Take after meals",
      "startDate": "2024-04-01T00:00:00.000Z",
      "endDate": "2024-05-01T00:00:00.000Z",
      "active": false
    }
  }
  ```

#### Delete User Medicine

- **URL**: `/api/medicines/:id`
- **Method**: `DELETE`
- **Auth Required**: Yes
- **Response**:
  ```json
  {
    "success": true,
    "data": {}
  }
  ```

#### Get Dependent Medicines

- **URL**: `/api/medicines/dependent/:dependentId`
- **Method**: `GET`
- **Auth Required**: Yes
- **Response**:
  ```json
  {
    "success": true,
    "count": 2,
    "data": [
      {
        "_id": "dependentMedicineId1",
        "medicineStack": {
          "_id": "medicineStackId1",
          "name": "Paracetamol",
          "description": "Pain reliever and fever reducer",
          "category": "tablet"
        },
        "dosage": "250mg",
        "instructions": "Take with water",
        "startDate": "2024-04-01T00:00:00.000Z",
        "endDate": "2024-05-01T00:00:00.000Z",
        "active": true
      }
    ]
  }
  ```

### Reminder Endpoints

#### Get User Reminders

- **URL**: `/api/reminders`
- **Method**: `GET`
- **Auth Required**: Yes
- **Query Parameters**:
  - `startDate`: Filter by start date (ISO format)
  - `endDate`: Filter by end date (ISO format)
  - `status`: Filter by status (pending, completed, partially_completed, missed, snoozed)
- **Response**:
  ```json
  {
    "success": true,
    "count": 2,
    "data": [
      {
        "_id": "reminderId1",
        "medicines": [
          {
            "medicine": {
              "_id": "userMedicineId1",
              "medicineStack": {
                "_id": "medicineStackId1",
                "name": "Paracetamol",
                "category": "tablet"
              },
              "dosage": "500mg"
            },
            "status": "pending"
          }
        ],
        "scheduleStart": "2024-04-01T00:00:00.000Z",
        "scheduleEnd": "2024-05-01T00:00:00.000Z",
        "frequency": "twice",
        "morningTime": "2024-04-05T08:00:00.000Z",
        "eveningTime": "2024-04-05T20:00:00.000Z",
        "time": "2024-04-05T08:00:00.000Z",
        "status": "pending",
        "repeat": "daily"
      }
    ]
  }
  ```

#### Create Reminder

- **URL**: `/api/reminders`
- **Method**: `POST`
- **Auth Required**: Yes
- **Body**:
  ```json
  {
    "medicines": ["userMedicineId1", "userMedicineId2"],
    "scheduleStart": "2024-04-01T00:00:00.000Z",
    "scheduleEnd": "2024-05-01T00:00:00.000Z",
    "frequency": "twice",
    "morningTime": "2024-04-05T08:00:00.000Z",
    "eveningTime": "2024-04-05T20:00:00.000Z",
    "repeat": "daily"
  }
  ```
- **Response**:
  ```json
  {
    "success": true,
    "data": {
      "_id": "reminderId1",
      "medicines": [
        {
          "medicine": {
            "_id": "userMedicineId1",
            "medicineStack": {
              "_id": "medicineStackId1",
              "name": "Paracetamol",
              "category": "tablet"
            },
            "dosage": "500mg"
          },
          "status": "pending"
        }
      ],
      "scheduleStart": "2024-04-01T00:00:00.000Z",
      "scheduleEnd": "2024-05-01T00:00:00.000Z",
      "frequency": "twice",
      "morningTime": "2024-04-05T08:00:00.000Z",
      "eveningTime": "2024-04-05T20:00:00.000Z",
      "time": "2024-04-05T08:00:00.000Z",
      "status": "pending",
      "repeat": "daily",
      "active": true
    }
  }
  ```

#### Create Reminder with Thrice Daily Frequency

- **URL**: `/api/reminders`
- **Method**: `POST`
- **Auth Required**: Yes
- **Body**:
  ```json
  {
    "medicines": ["userMedicineId1"],
    "scheduleStart": "2024-04-01T00:00:00.000Z",
    "scheduleEnd": "2024-05-01T00:00:00.000Z",
    "frequency": "thrice",
    "morningTime": "2024-04-05T08:00:00.000Z",
    "afternoonTime": "2024-04-05T13:00:00.000Z",
    "eveningTime": "2024-04-05T20:00:00.000Z",
    "repeat": "daily"
  }
  ```

#### Create Reminder with Custom Frequency

- **URL**: `/api/reminders`
- **Method**: `POST`
- **Auth Required**: Yes
- **Body**:
  ```json
  {
    "medicines": ["userMedicineId1"],
    "scheduleStart": "2024-04-01T00:00:00.000Z",
    "scheduleEnd": "2024-05-01T00:00:00.000Z",
    "frequency": "custom",
    "customTimes": [
      { "time": "2024-04-05T08:00:00.000Z", "enabled": true },
      { "time": "2024-04-05T14:00:00.000Z", "enabled": true },
      { "time": "2024-04-05T20:00:00.000Z", "enabled": true },
      { "time": "2024-04-05T23:00:00.000Z", "enabled": true }
    ],
    "repeat": "daily"
  }
  ```

#### Create Weekly Reminder

- **URL**: `/api/reminders`
- **Method**: `POST`
- **Auth Required**: Yes
- **Body**:
  ```json
  {
    "medicines": ["userMedicineId1"],
    "scheduleStart": "2024-04-01T00:00:00.000Z",
    "scheduleEnd": "2024-05-01T00:00:00.000Z",
    "frequency": "once",
    "standardTime": "2024-04-05T10:00:00.000Z",
    "repeat": "weekly",
    "daysOfWeek": [1, 3, 5]
  }
  ```

#### Create Monthly Reminder

- **URL**: `/api/reminders`
- **Method**: `POST`
- **Auth Required**: Yes
- **Body**:
  ```json
  {
    "medicines": ["userMedicineId1"],
    "scheduleStart": "2024-04-01T00:00:00.000Z",
    "scheduleEnd": "2024-07-01T00:00:00.000Z",
    "frequency": "once",
    "standardTime": "2024-04-05T10:00:00.000Z",
    "repeat": "monthly",
    "daysOfMonth": [1, 15]
  }
  ```

#### Get Reminder

- **URL**: `/api/reminders/:id`
- **Method**: `GET`
- **Auth Required**: Yes

#### Update Reminder

- **URL**: `/api/reminders/:id`
- **Method**: `PUT`
- **Auth Required**: Yes
- **Body**:
  ```json
  {
    "medicines": ["userMedicineId1", "userMedicineId3"],
    "frequency": "twice",
    "morningTime": "2024-04-05T09:00:00.000Z",
    "eveningTime": "2024-04-05T21:00:00.000Z",
    "repeat": "weekly",
    "daysOfWeek": [1, 3, 5]
  }
  ```

#### Delete Reminder

- **URL**: `/api/reminders/:id`
- **Method**: `DELETE`
- **Auth Required**: Yes
- **Response**:
  ```json
  {
    "success": true,
    "data": {}
  }
  ```

#### Mark Medicine as Taken

- **URL**: `/api/reminders/:id/take/:medicineIndex`
- **Method**: `PUT`
- **Auth Required**: Yes

#### Mark Medicine as Missed

- **URL**: `/api/reminders/:id/miss/:medicineIndex`
- **Method**: `PUT`
- **Auth Required**: Yes

#### Snooze Reminder

- **URL**: `/api/reminders/:id/snooze`
- **Method**: `PUT`
- **Auth Required**: Yes
- **Body**:
  ```json
  {
    "minutes": 15
  }
  ```
- **Rules**: `minutes` is a whole number from 1 to 60 (default 15). Snooze works on a pending or snoozed dose, from 5 minutes before it is due until 5 minutes after, the same window as taking it. A snoozed dose is due at its snoozed time: it rings again then, can be taken or snoozed again around it, and is marked missed 5 minutes after it. A late snooze marks the dose missed and returns 400. The day lists return the snoozed time as `snoozed_until`.

#### Get Dependent Reminders

- **URL**: `/api/reminders/dependent/:dependentId`
- **Method**: `GET`
- **Auth Required**: Yes
- **Query Parameters**:
  - `startDate`: Filter by start date (ISO format)
  - `endDate`: Filter by end date (ISO format)
  - `status`: Filter by status

#### Create Dependent Reminder

- **URL**: `/api/reminders/dependent/:dependentId`
- **Method**: `POST`
- **Auth Required**: Yes
- **Body**:
  ```json
  {
    "medicines": ["dependentMedicineId1", "dependentMedicineId2"],
    "scheduleStart": "2024-04-01T00:00:00.000Z",
    "scheduleEnd": "2024-05-01T00:00:00.000Z",
    "frequency": "twice",
    "morningTime": "2024-04-05T08:00:00.000Z",
    "eveningTime": "2024-04-05T20:00:00.000Z",
    "repeat": "daily"
  }
  ```

### Dashboard Endpoints

#### Get User Dashboard Stats

- **URL**: `/api/reminders/dashboard`
- **Method**: `GET`
- **Auth Required**: Yes
- **Query Parameters**:
  - `startDate`: (optional) Start date for stats in ISO format (default: 30 days ago)
  - `endDate`: (optional) End date for stats in ISO format (default: today)

#### Get Dependent Dashboard Stats

- **URL**: `/api/reminders/dashboard/dependent/:dependentId`
- **Method**: `GET`
- **Auth Required**: Yes
- **Query Parameters**:
  - `startDate`: (optional) Start date for stats in ISO format (default: 30 days ago)
  - `endDate`: (optional) End date for stats in ISO format (default: today)

## Frequency Options Explained

### Once Daily

- A single reminder each day at the specified `standardTime`
- Example: Once daily at 8:00 AM

### Twice Daily

- Two reminders each day at the specified `morningTime` and `eveningTime`
- Example: 8:00 AM and 8:00 PM

### Thrice Daily

- Three reminders each day at the specified `morningTime`, `afternoonTime` and `eveningTime`
- Example: 8:00 AM, 2:00 PM, and 8:00 PM

### Custom Frequency

- Multiple reminders at custom times specified in the `customTimes` array
- Example: 7:30 AM, 1:00 PM, 6:30 PM, and 10:00 PM

## Recurrence Options Explained

### Daily

- Repeats every day at the specified times

### Weekly

- Repeats on specific days of the week (0=Sunday, 1=Monday, etc.)
- Must specify `daysOfWeek` array

### Monthly

- Repeats on specific days of the month (1-31)
- Must specify `daysOfMonth` array

### Custom

- Repeats at a custom interval (hours, days, weeks, or months)
- Must specify `repeatInterval` and `repeatUnit`

## Redis Setup for Distributed Job Queue

This application uses Redis with BullMQ for distributed job processing to manage medication reminders. This approach provides improved reliability, scalability, and performance for scheduling reminders when handling a large number of users.

> **Note:** The application uses BullMQ queues for reminder scheduling (stored under the `bullmq:` Redis key prefix). Bull, node-schedule and Socket.IO were removed because their dependency trees carried unpatched security advisories. Node.js 22 or newer is required.

### Installing Redis

#### On Windows:

1. Download and install Redis using Windows Subsystem for Linux (WSL) or using the Windows port from [https://github.com/tporadowski/redis/releases](https://github.com/tporadowski/redis/releases)
2. Start the Redis server: `redis-server`

#### On macOS:

```bash
brew install redis
brew services start redis
```

#### On Linux:

```bash
sudo apt update
sudo apt install redis-server
sudo systemctl start redis
```

### Configuration

Add the following variables to your `.env` file:

```
# TLS is required: rediss:// with a DNS hostname that matches the certificate
REDIS_URL=rediss://username:password@your-redis-host:6379/0
```

### Benefits of the BullMQ Queue Implementation

- **High Scalability**: Handles thousands of concurrent users and reminders efficiently
- **Reliability**: Jobs persist even during application restarts
- **Fault Tolerance**: Built-in retry mechanism for failed jobs
- **Delayed Jobs**: Supports scheduling reminders far in advance
- **Monitoring**: Easy monitoring of queue status through the API
- **Distributed Processing**: Can be scaled horizontally across multiple servers

## Licence

MIT. See [LICENSE](LICENSE).
