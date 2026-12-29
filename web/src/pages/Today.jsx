import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { AnimatePresence, motion } from "motion/react";
import { api } from "../lib/api";
import { useAuth } from "../lib/auth";
import { useResource } from "../lib/useResource";
import { clockNow, fromMinutes, longDate, inWords, partOfDay, shortDate, wallTime } from "../lib/time";
import { describeDose, dueAt, findingFor, KIND_LABEL, nextUp, tally } from "../components/doses";
import DayStrip, { Legend } from "../components/DayStrip";
import { FormIcon, PlusIcon } from "../components/icons";
import { Avatar, Button, Empty, ErrorBox, Skeleton, Toast, plural, rupees } from "../components/ui";
import CountUp from "../components/reactbits/CountUp";
import ClickSpark from "../components/reactbits/ClickSpark";

const SPARK = { sparkColor: "#1b6e66", sparkSize: 9, sparkRadius: 22, sparkCount: 8, duration: 420 };

// React Bits' ClickSpark, mounted as a layer that ignores the pointer, so it
// fires only when a dose is really saved (spark()), never on a failed press.
function SparkButton({ children, block, ...props }) {
  const spark = useRef(null);
  return (
    <span style={{ position: "relative", display: block ? "flex" : "inline-flex" }}>
      <Button {...props} block={block} onClick={() => props.onClick(() => spark.current?.spark())}>
        {children}
      </Button>
      <ClickSpark ref={spark} {...SPARK} style={{ position: "absolute", inset: 0, pointerEvents: "none" }} />
    </span>
  );
}

function useClock() {
  const [now, setNow] = useState(clockNow);
  useEffect(() => {
    const t = setInterval(() => setNow(clockNow()), 30000);
    return () => clearInterval(t);
  }, []);
  return now;
}

/** One headline fact for the greeting, and the longer line under it. */
function headline(doses, c, now) {
  const f = findingFor(doses, now.minutes);
  const short = {
    due: () => `${doses.find((d) => d.kind === "due").name} is due now.`,
    overdue: () => `${doses.find((d) => d.kind === "overdue").name} is late.`,
    missed: () => `${plural(c.missed, "dose")} missed today.`,
    later: () => `${c.taken} of ${c.total} taken so far.`,
    taken: () => "Every dose is taken.",
    none: () => "Nothing to take today.",
  }[f.tone]();
  return { short, long: f.text, tone: f.tone };
}

function DoseRow({ dose, onTake, onMiss, onSnooze, busy, error }) {
  return (
    <motion.div layout="position" className="row-card" transition={{ duration: 0.2 }}>
      <span className="time">{dose.time}</span>
      <FormIcon form={dose.form} />
      <div className="what">
        <b>{dose.name}</b>
        <span>
          {error ? (
            <span className="row-error">{error}</span>
          ) : (
            // The snoozed time goes first, so a narrow row cuts the form instead
            [dose.snoozedTo && dose.kind !== "snoozed" && `Snoozed to ${dose.snoozedTo}`, dose.dosage, dose.form]
              .filter(Boolean)
              .join(" · ")
          )}
        </span>
      </div>
      <AnimatePresence mode="popLayout" initial={false}>
        <motion.span
          key={dose.kind}
          className={`pill ${dose.kind}`}
          initial={{ opacity: 0, scale: 0.9 }}
          animate={{ opacity: 1, scale: 1 }}
          exit={{ opacity: 0, scale: 0.9 }}
          transition={{ duration: 0.16 }}
        >
          {KIND_LABEL[dose.kind]}
        </motion.span>
      </AnimatePresence>
      <div className="row-actions" style={{ width: 176, justifyContent: "flex-end" }}>
        {dose.kind === "due" && (
          <>
            <Button variant="ghost" size="small" disabled={busy} onClick={() => onSnooze(dose)}>
              Snooze
            </Button>
            <SparkButton variant="primary" size="small" disabled={busy} onClick={(sparkle) => onTake(dose, sparkle)}>
              Take
            </SparkButton>
          </>
        )}
        {dose.kind === "overdue" && (
          <Button variant="secondary" size="small" disabled={busy} onClick={() => onMiss(dose)}>
            Mark missed
          </Button>
        )}
        {dose.kind === "later" && <span className="muted" style={{ fontSize: 12 }}>Opens {dose.opensAt}</span>}
        {dose.kind === "snoozed" && <span className="muted" style={{ fontSize: 12 }}>Snoozed to {dose.snoozedTo}</span>}
      </div>
    </motion.div>
  );
}

function NextDose({ doses, now, tomorrow, onTake, busy }) {
  const due = doses.find((d) => d.kind === "due");
  const next = due || nextUp(doses);
  const upcoming = next ? null : tomorrow;
  if (!next && !upcoming) {
    return <p className="muted">Nothing else is scheduled.</p>;
  }
  const dose = next || upcoming;
  return (
    <div style={{ display: "flex", flexDirection: "column", flex: 1 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
        <FormIcon form={dose.form} />
        <b style={{ fontWeight: 500, fontSize: 16 }}>{dose.name}</b>
      </div>
      <p className="muted" style={{ marginTop: 2 }}>{[dose.dosage, dose.form].filter(Boolean).join(" · ") || "—"}</p>
      <p className="num" style={{ marginTop: 14, fontSize: 24, lineHeight: "30px" }}>
        {dueAt(dose)}
        <span className="muted" style={{ fontSize: 14, marginLeft: 8 }}>
          {upcoming ? "tomorrow" : due ? "due now" : `${dose.kind === "snoozed" ? "snoozed, " : ""}${inWords(dose.dueMinute - now.minutes)}`}
        </span>
      </p>
      <div style={{ marginTop: "auto", paddingTop: 16 }}>
        {due ? (
          <SparkButton variant="primary" block disabled={busy} onClick={(sparkle) => onTake(due, sparkle)}>
            Take {due.name}
          </SparkButton>
        ) : (
          <Button variant="secondary" block disabled>
            Take opens at {dose.opensAt}
          </Button>
        )}
      </div>
    </div>
  );
}

function PersonDay({ person, date }) {
  const day = useResource(() => api.get(`/reminders/dependent/${person._id}?date=${date}`).then((r) => r.data), [person._id, date]);
  const now = clockNow();
  const doses = (day.data || []).map((r) => describeDose(r, now.minutes));
  const c = tally(doses);
  const first = person.name.split(" ")[0];
  return (
    <section className="panel" aria-labelledby={`p-${person._id}`}>
      <div className="panel-head">
        <Avatar person={person} size={24} />
        <h2 id={`p-${person._id}`}>{first}'s day</h2>
        {day.data && <span className="count-chip">{c.taken} of {c.total} taken</span>}
        <div className="right">
          <Link className="link" to="/caregiving">View all</Link>
        </div>
      </div>
      {day.error ? (
        day.error.status === 403 ? (
          <Empty action={<Link className="link" to="/plan">See plans</Link>}>{first}'s doses are hidden while your plan is inactive.</Empty>
        ) : (
          <ErrorBox error={day.error} onRetry={day.reload} what={`${first}'s doses`} />
        )
      ) : !day.data ? (
        <div className="rows">{[0, 1, 2].map((i) => <div key={i} className="row-card"><Skeleton w={160} /></div>)}</div>
      ) : doses.length === 0 ? (
        <Empty>{first} has no doses scheduled today.</Empty>
      ) : (
        <div className="rows">
          {doses.slice(0, 3).map((d) => (
            <div key={d.id} className="row-card">
              <span className="time">{d.time}</span>
              <FormIcon form={d.form} />
              <div className="what"><b>{d.name}</b></div>
              <span className={`pill ${d.kind}`}>{KIND_LABEL[d.kind]}</span>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

function PlanPanel({ user, streak }) {
  const sub = user?.subscription;
  const end = sub?.end ? new Date(sub.end) : null;
  const daysLeft = end ? Math.max(0, Math.ceil((end - Date.now()) / 86400000)) : 0;
  const trial = sub?.status === "Free";
  const used = trial ? Math.min(15, Math.max(0, 15 - daysLeft)) : 0;
  return (
    <section className="panel" aria-labelledby="plan-h">
      <div className="panel-head">
        <h2 id="plan-h">{sub?.status === "Premium" ? "Premium" : trial ? "Free trial" : "Plan ended"}</h2>
        <div className="right"><Link className="link" to="/plan">See plans</Link></div>
      </div>
      {trial && (
        <>
          <div className="meter" aria-label={`${used} of 15 trial days used`}><span style={{ width: `${(used / 15) * 100}%` }} /></div>
          <div className="meter-ends num"><span>Day {used} of 15</span><span>Ends {shortDate(sub.end)}</span></div>
        </>
      )}
      {!trial && <p className="muted">{sub?.status === "Premium" ? `Renews or ends on ${shortDate(sub.end)}.` : "Reminders keep working. Caregiving and new schedules need a plan."}</p>}
      <p style={{ marginTop: 12 }}>
        Your {plural(streak, "day")} streak takes <b style={{ fontWeight: 500 }}>{rupees(streak * 0.5)}</b> off Premium.
      </p>
    </section>
  );
}

export default function Today() {
  const { user } = useAuth();
  const now = useClock();
  const tomorrowDate = useMemo(() => {
    const d = new Date(`${now.date}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + 1);
    return d.toISOString().slice(0, 10);
  }, [now.date]);

  const meds = useResource(() => api.get("/medicines").then((r) => r.data), []);
  const day = useResource(() => api.get(`/reminders/with-medicine-details?date=${now.date}`).then((r) => r.data), [now.date]);
  const next = useResource(() => api.get(`/reminders/with-medicine-details?date=${tomorrowDate}`).then((r) => r.data), [tomorrowDate]);
  const stats = useResource(() => api.get("/reminders/dashboard").then((r) => r.data), []);

  const [busy, setBusy] = useState(null);
  const [rowError, setRowError] = useState({});
  const [toast, setToast] = useState("");
  useEffect(() => {
    if (!toast) return undefined;
    const t = setTimeout(() => setToast(""), 2600);
    return () => clearTimeout(t);
  }, [toast]);

  const byName = useMemo(() => Object.fromEntries((meds.data || []).map((m) => [m.name, m])), [meds.data]);
  const doses = useMemo(() => (day.data || []).map((r) => describeDose(r, now.minutes, byName)), [day.data, now.minutes, byName]);
  const tomorrowFirst = useMemo(() => {
    const first = (next.data || [])[0];
    return first ? describeDose(first, -1e9, byName) : null;
  }, [next.data, byName]);
  const c = tally(doses);
  const h = headline(doses, c, now);
  const first = user?.name?.split(" ")[0] || "there";
  const streak = stats.data?.streakPoints ?? 0;
  const lastTaken = [...doses].reverse().find((d) => d.kind === "taken");
  const nextOpen = doses.find((d) => ["due", "later", "overdue", "snoozed"].includes(d.kind));
  const missed = doses.filter((d) => d.kind === "missed");

  const setStatus = (id, status, extra = {}) =>
    day.set((rows) => rows.map((r) => (r.reminder_id === id ? { ...r, status, ...extra } : r)));
  const act = async (dose, path, body, done) => {
    setBusy(dose.id);
    setRowError((e) => ({ ...e, [dose.id]: null }));
    try {
      const result = await api.put(`/reminders/${dose.id}/${path}`, body);
      done(result);
    } catch (error) {
      if (error.message === "Reminder is missed") setStatus(dose.id, "missed");
      setRowError((e) => ({
        ...e,
        [dose.id]: error.status >= 500 ? `The server couldn't ${path === "snooze" ? "snooze" : "save"} this dose.` : error.message,
      }));
    } finally {
      setBusy(null);
    }
  };
  const onTake = (dose, sparkle) =>
    act(dose, "take", {}, () => {
      setStatus(dose.id, "taken");
      sparkle?.();
      setToast(`${dose.name} taken at ${fromMinutes(clockNow().minutes)}`);
    });
  const onMiss = (dose) => act(dose, "miss", {}, () => setStatus(dose.id, "missed"));
  const onSnooze = (dose) =>
    act(dose, "snooze", { minutes: 15 }, (result) => {
      const until = result?.data?.snoozedUntil;
      const to = until ? wallTime(until) : fromMinutes(clockNow().minutes + 15);
      setStatus(dose.id, "snoozed", { snoozed_until: `${to}:00` });
      setToast(`${dose.name} snoozed to ${to}`);
    });

  const loading = !day.data && !day.error;

  return (
    <>
      <div className="title-row">
        <div>
          <h1 className="greeting">
            {partOfDay(now.minutes)}, {first}. {loading ? "" : h.short}
          </h1>
          <p className="subline">
            {longDate(now.date)}
            {!loading && !day.error && <> · <b>{h.long}</b></>}
          </p>
        </div>
        <div className="title-actions">
          <Link to="/reminders/new" className="btn secondary">
            <PlusIcon /> Add reminder
          </Link>
        </div>
      </div>

      {day.error ? (
        <div className="grid first"><div className="panel span-12"><ErrorBox error={day.error} onRetry={day.reload} what="today's doses" /></div></div>
      ) : (
        <>
          <div className="grid first">
            <div className="tile span-3">
              <span className="label">Taken today</span>
              <span className="value">
                {loading ? <Skeleton w={60} h={32} /> : <><CountUp to={c.taken} from={c.taken} duration={0.6} trigger="load" /><small>of {c.total}</small></>}
              </span>
              <span className="caption">{lastTaken ? <>Last: <b>{lastTaken.name}</b> at {lastTaken.time}</> : "None yet today"}</span>
            </div>
            <div className="tile span-3">
              <span className="label">Still to take</span>
              <span className="value">{loading ? <Skeleton w={40} h={32} /> : c.open}</span>
              <span className="caption">
                {nextOpen ? <>Next: <b>{nextOpen.name}</b> at {dueAt(nextOpen)}</> : tomorrowFirst ? <>Next: <b>{tomorrowFirst.name}</b> at {tomorrowFirst.time} tomorrow</> : "Nothing else today"}
              </span>
            </div>
            <div className={`tile span-3 ${c.missed ? "alert" : ""}`}>
              <span className="label">Missed today</span>
              <span className="value">{loading ? <Skeleton w={40} h={32} /> : c.missed}</span>
              <span className="caption">{missed.length ? missed.map((d) => `${d.name} at ${d.time}`).join(", ") : "None missed"}</span>
            </div>
            <div className="tile span-3">
              <span className="label">Streak</span>
              <span className="value">{stats.data ? <>{streak}<small>{streak === 1 ? "day" : "days"}</small></> : stats.error ? <span className="muted">—</span> : <Skeleton w={40} h={32} />}</span>
              <span className="caption">{stats.data ? <>Worth <b>{rupees(streak * 0.5)}</b> off Premium</> : "Days with every dose taken"}</span>
            </div>
          </div>

          <div className="grid">
            <section className="panel span-9" aria-labelledby="strip-h">
              <div className="panel-head">
                <h2 id="strip-h">Today on one line</h2>
                <div className="right">{doses.length > 0 && <Legend kinds={[...new Set(doses.map((d) => d.kind))]} />}</div>
              </div>
              <div className="inner">
                {loading ? <Skeleton w="100%" h={74} /> : doses.length ? <DayStrip doses={doses} nowMinutes={now.minutes} /> : <Empty action={<Link className="link" to="/reminders/new">Add reminder</Link>}>No doses are scheduled today.</Empty>}
              </div>
            </section>
            <section className="panel span-3" aria-labelledby="next-h" style={{ display: "flex", flexDirection: "column" }}>
              <div className="panel-head"><h2 id="next-h">{doses.some((d) => d.kind === "due") ? "Due now" : "Next dose"}</h2></div>
              {loading ? <Skeleton w={140} /> : <NextDose doses={doses} now={now} tomorrow={tomorrowFirst} onTake={onTake} busy={!!busy} />}
            </section>
          </div>

          <div className="grid" style={{ alignItems: "start" }}>
            <section className="panel span-6" aria-labelledby="doses-h">
              <div className="panel-head">
                <h2 id="doses-h">Doses today</h2>
                {!loading && <span className="count-chip">{c.total}</span>}
                <div className="right"><Link className="link" to="/medicines">Medicines</Link></div>
              </div>
              {loading ? (
                <div className="rows">{[0, 1, 2, 3].map((i) => <div key={i} className="row-card"><Skeleton w={200} /></div>)}</div>
              ) : doses.length === 0 ? (
                <Empty action={<Link className="link" to="/reminders/new">Add reminder</Link>}>No doses today.</Empty>
              ) : (
                <div className="rows">
                  {doses.map((d) => (
                    <DoseRow key={d.id} dose={d} onTake={onTake} onMiss={onMiss} onSnooze={onSnooze} busy={busy === d.id} error={rowError[d.id]} />
                  ))}
                </div>
              )}
            </section>
            <div className="stack span-6">
              {user?.dependents?.length ? (
                user.dependents.slice(0, 1).map((p) => <PersonDay key={p._id} person={p} date={now.date} />)
              ) : (
                <section className="panel" aria-labelledby="care-h">
                  <div className="panel-head"><h2 id="care-h">Caregiving</h2></div>
                  <Empty action={<Link className="link" to="/caregiving">Invite</Link>}>No one shares their doses with you yet.</Empty>
                </section>
              )}
              <PlanPanel user={user} streak={streak} />
            </div>
          </div>
        </>
      )}
      <Toast message={toast} />
    </>
  );
}
