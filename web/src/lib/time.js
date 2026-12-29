// The backend stores every dose time as India wall-clock time written into a
// UTC timestamp (it adds +05:30 before saving). So "08:30" in the UI is sent as
// "...T08:30:00.000Z" and read back from the UTC fields. Never convert these
// through the browser's own time zone.

export const ZONE = "Asia/Kolkata";

const parts = (date, options) =>
  Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", { timeZone: ZONE, hourCycle: "h23", ...options })
      .formatToParts(date)
      .map((p) => [p.type, p.value])
  );

/** Today's date and the minute of the day, on the backend's (India) clock. */
export function clockNow(now = new Date()) {
  const p = parts(now, { year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });
  return {
    date: `${p.year}-${p.month}-${p.day}`,
    minutes: Number(p.hour) * 60 + Number(p.minute),
  };
}

/** "08:30:00" or "08:30" -> 510 */
export const toMinutes = (hhmm) => {
  const [h, m] = String(hhmm).split(":").map(Number);
  return h * 60 + m;
};

/** 510 -> "08:30" */
export const fromMinutes = (minutes) => {
  const m = ((Math.round(minutes) % 1440) + 1440) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
};

/** A backend timestamp -> its wall-clock "HH:MM" */
export const wallTime = (iso) => String(iso).slice(11, 16);

/** "2026-12-29" + "08:30" -> the timestamp the backend expects */
export const toWallIso = (date, hhmm) => `${date}T${hhmm}:00.000Z`;

/** Add days to a YYYY-MM-DD date. */
export function addDays(date, days) {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** "2026-12-29" -> "Tuesday 29 December" */
export function longDate(date) {
  return new Intl.DateTimeFormat("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" }).format(
    new Date(`${date}T00:00:00Z`)
  );
}

/** "2027-01-04T..." -> "4 Jan 2027" */
export function shortDate(iso) {
  if (!iso) return "—";
  return new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: ZONE }).format(
    new Date(iso)
  );
}

/** Minutes until something, in words: "in 2 h 5 m", "in 40 m", "now". */
export function inWords(deltaMinutes) {
  const d = Math.round(deltaMinutes);
  if (Math.abs(d) < 1) return "now";
  const abs = Math.abs(d);
  const h = Math.floor(abs / 60);
  const m = abs % 60;
  const text = h ? `${h} h${m ? ` ${m} m` : ""}` : `${m} m`;
  return d > 0 ? `in ${text}` : `${text} ago`;
}

export function partOfDay(minutes) {
  if (minutes < 12 * 60) return "Morning";
  if (minutes < 17 * 60) return "Afternoon";
  return "Evening";
}

/** The backend accepts "taken" only within 5 minutes either side of the dose. */
export const TAKE_WINDOW = 5;
