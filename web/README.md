# Medicine Reminder — web

The browser app for the Medicine Reminder API in the folder above. React 19, Vite,
React Router, [Motion](https://motion.dev) and two components from
[React Bits](https://reactbits.dev) (`CountUp`, `ClickSpark`, in
`src/components/reactbits/`).

Screens: Today, Medicines, Add reminder, Caregiving, Plan, Settings, and sign-in
(password, email code, password reset).

## Run it

```bash
npm install
npm run dev        # http://localhost:5173
npm run build      # production build in dist/
```

## Connect it to the API

Set `VITE_API_URL` to the API's origin, without `/api`:

```bash
VITE_API_URL=https://api.your-domain.com npm run build
```

On Vercel, add it under Project → Settings → Environment Variables and redeploy.
Vite reads it at build time.

The API currently calls `cors()` with no options, so it accepts requests from
any origin, this one included. The app sends its token in an `Authorization`
header, not a cookie.

## Sample mode

With no `VITE_API_URL`, the app runs on sample data in memory
(`src/lib/demo.js`). The sample data follows the API's rules: the five-minute
take window, missed doses, the plan prices and the streak discount. A note in the
sidebar says so. Nothing is saved, and a reload starts over. Sample mode opens
straight into the sample account. Signing out shows the sign-in page for the rest
of that tab's session.

The sample people are Meera Iyer and her father Raghav Iyer. Their addresses use
the reserved `example.com` domain. Every name, medicine, time and figure in
`demo.js` is made up.

## Time

The API stores India wall-clock time as if it were UTC. The app does the same.
It reads and writes `YYYY-MM-DDTHH:mm:00.000Z` as IST and never converts
through the browser's time zone (`src/lib/time.js`).

## Known gaps in the API that the app shows rather than hides

- Deleting a medicine leaves its reminders, which then show as "Unknown". The
  delete dialog says so.
- A notification without instructions ends in "undefined". The Add reminder
  preview shows this and asks for a short instruction.
- Google sign-in needs an FCM token, which a browser doesn't have, so the web
  app offers password and email-code sign-in only.
