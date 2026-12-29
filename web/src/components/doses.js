import { toMinutes, TAKE_WINDOW, fromMinutes, inWords } from "../lib/time";

/**
 * One dose as the screen sees it. The server's "pending" is split by the clock
 * into later / due / overdue, because "take" only works within 5 minutes of
 * the dose time and the server marks anything later as missed. A snoozed dose
 * works the same way from its snoozed time; until then it shows as snoozed.
 */
export function describeDose(row, nowMinutes, medicinesByName = {}) {
  const minute = toMinutes(row.time);
  const snoozed = row.status === "snoozed" && row.snoozed_until;
  let due = snoozed ? toMinutes(row.snoozed_until) : minute;
  if (due < minute - TAKE_WINDOW) due += 1440; // snoozed past midnight
  let kind = row.status;
  if (row.status === "pending" || snoozed) {
    if (nowMinutes < due - TAKE_WINDOW) kind = snoozed ? "snoozed" : "later";
    else if (nowMinutes <= due + TAKE_WINDOW) kind = "due";
    else kind = "overdue";
  }
  const med = medicinesByName[row.medicine_name];
  return {
    id: row.reminder_id,
    minute,
    dueMinute: due,
    time: fromMinutes(minute),
    snoozedTo: snoozed ? fromMinutes(due) : null,
    kind,
    name: row.medicine_name,
    form: row.medicine_category,
    dosage: med?.dosage,
    opensAt: fromMinutes(due - TAKE_WINDOW),
  };
}

export const KIND_LABEL = {
  taken: "Taken",
  due: "Due now",
  later: "Later",
  overdue: "Overdue",
  missed: "Missed",
  snoozed: "Snoozed",
};

/** Counts that every block of the Today screen reads from, so they agree. */
export function tally(doses) {
  const c = { total: doses.length, taken: 0, missed: 0, open: 0, due: 0, overdue: 0 };
  for (const d of doses) {
    if (d.kind === "taken") c.taken++;
    else if (d.kind === "missed") c.missed++;
    else {
      c.open++;
      if (d.kind === "due") c.due++;
      if (d.kind === "overdue") c.overdue++;
    }
  }
  console.assert(c.taken + c.missed + c.open === c.total, "tally: parts add up to the day");
  return c;
}

/** When a dose is due: its snoozed time once snoozed, otherwise its own time. */
export const dueAt = (dose) => dose.snoozedTo || dose.time;

/** The next dose still to come today, a snoozed one included, by when it is due. */
export function nextUp(doses) {
  return doses
    .filter((d) => d.kind === "later" || d.kind === "snoozed")
    .reduce((first, d) => (!first || d.dueMinute < first.dueMinute ? d : first), null);
}

/** The one fact the screen leads with. */
export function findingFor(doses, nowMinutes) {
  const due = doses.find((d) => d.kind === "due");
  if (due) return { tone: "due", text: `${due.name} ${due.dosage || ""} is due now, at ${dueAt(due)}.`.replace("  ", " ") };
  const overdue = doses.find((d) => d.kind === "overdue");
  if (overdue) return { tone: "overdue", text: `${overdue.name} at ${dueAt(overdue)} is ${inWords(overdue.dueMinute - nowMinutes).replace(" ago", "")} late and will be marked missed.` };
  const missed = doses.filter((d) => d.kind === "missed");
  const next = nextUp(doses);
  if (missed.length === 1) return { tone: "missed", text: `${missed[0].name} at ${missed[0].time} was missed${next ? `. Next is ${next.name} ${inWords(next.dueMinute - nowMinutes)}` : ""}.` };
  if (missed.length > 1) return { tone: "missed", text: `${missed.length} doses were missed today: ${missed.map((d) => `${d.name} at ${d.time}`).join(", ")}.` };
  if (next) return { tone: "later", text: `Next is ${next.name} at ${dueAt(next)}, ${inWords(next.dueMinute - nowMinutes)}.` };
  if (doses.length) return { tone: "taken", text: "Every dose today is taken." };
  return { tone: "none", text: "No doses are scheduled today." };
}
