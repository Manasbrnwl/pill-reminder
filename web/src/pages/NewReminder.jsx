import { useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { AnimatePresence, motion } from "motion/react";
import { api } from "../lib/api";
import { useResource } from "../lib/useResource";
import { addDays, clockNow, longDate, toMinutes, toWallIso } from "../lib/time";
import { BrandMark, CloseIcon, FORMS, FormIcon, PlusIcon } from "../components/icons";
import { Button, Segmented, plural } from "../components/ui";
import DayStrip from "../components/DayStrip";

const REPEATS = [
  { value: "none", label: "Once" },
  { value: "daily", label: "Daily" },
  { value: "weekly", label: "Weekly" },
  { value: "custom", label: "Every few days" },
];
const formName = (f) => f[0].toUpperCase() + f.slice(1);

export default function NewReminder() {
  const navigate = useNavigate();
  const now = clockNow();
  const meds = useResource(() => api.get("/medicines").then((r) => r.data), []);
  // The first time defaults to 08:00; once that has gone, the plan starts tomorrow.
  const firstDay = now.minutes < toMinutes("08:00") ? now.date : addDays(now.date, 1);
  const [f, setF] = useState(() => ({
    name: "",
    dosage: "",
    form: "tablet",
    instructions: "",
    times: ["08:00"],
    start: firstDay,
    end: addDays(firstDay, 29),
    repeat: "daily",
    every: 2,
  }));
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const set = (k, v) => setF((s) => ({ ...s, [k]: v }));

  const known = (meds.data || []).find((m) => m.name.toLowerCase() === f.name.trim().toLowerCase());
  const pickName = (name) => {
    const m = (meds.data || []).find((x) => x.name.toLowerCase() === name.trim().toLowerCase());
    setF((s) => ({ ...s, name, ...(m ? { dosage: m.dosage || s.dosage, form: FORMS.includes(m.category) ? m.category : s.form } : {}) }));
  };

  const times = [...new Set(f.times.filter(Boolean))].sort();
  const passed = f.start === now.date ? times.filter((t) => toMinutes(t) <= now.minutes) : [];
  const problem =
    !f.name.trim() ? "Name the medicine." :
    !f.dosage.trim() ? "Add the dose, for example 500 mg." :
    !times.length ? "Add at least one time." :
    passed.length ? `${passed.join(" and ")} ${passed.length === 1 ? "has" : "have"} already passed today. Start tomorrow or pick a later time.` :
    !f.end || f.end < f.start ? "The last day can't be before the first day." :
    f.repeat === "custom" && !(Number.isInteger(Number(f.every)) && Number(f.every) >= 1) ? "Repeat every 1 day or more." :
    "";

  const preview = useMemo(
    () => times.map((t, i) => ({ id: `n${i}`, minute: toMinutes(t), time: t, kind: "later", name: f.name || "New dose" })),
    [times.join(), f.name] // eslint-disable-line react-hooks/exhaustive-deps
  );

  const submit = async (e) => {
    e.preventDefault();
    if (problem) return setError(problem);
    setBusy(true);
    setError("");
    try {
      await api.post("/reminders", {
        medicine_name: f.name.trim(),
        medicine_dosage: f.dosage.trim(),
        medicine_category: f.form,
        medicine_instructions: f.instructions.trim() || undefined,
        scheduleStart: toWallIso(f.start, "00:00"),
        scheduleEnd: f.end,
        frequency: "custom",
        customTimes: times.map((t) => toWallIso(f.start, t)),
        repeat: f.repeat,
        repeatInterval: f.repeat === "custom" ? Number(f.every) : 1,
        repeatUnit: "days",
      });
      navigate("/today");
    } catch (err) {
      setError(err.status === 403 ? "Your plan has ended, so new reminders can't be added. See Plan to renew." : err.message);
    } finally {
      setBusy(false);
    }
  };

  const repeatWords =
    f.repeat === "none" ? `only on ${longDate(f.start)}` :
    f.repeat === "daily" ? "every day" :
    f.repeat === "weekly" ? "every week on the same day" :
    `every ${plural(Number(f.every) || 1, "day")}`;

  return (
    <>
      <div className="title-row">
        <div>
          <h1 className="page-title">Add reminder</h1>
          <p className="subline">A new medicine is saved to your list with its first reminder.</p>
        </div>
        <div className="title-actions"><Link className="btn ghost" to="/today">Cancel</Link></div>
      </div>

      <form className="grid first" onSubmit={submit} noValidate style={{ alignItems: "start" }}>
        <section className="panel span-7" aria-labelledby="what-h">
          <div className="panel-head"><h2 id="what-h">Medicine</h2></div>
          <div className="field">
            <label htmlFor="r-name">Name</label>
            <input id="r-name" className="input" list="known-meds" value={f.name} onChange={(e) => pickName(e.target.value)} placeholder="For example, Metformin" required />
            <datalist id="known-meds">{(meds.data || []).map((m) => <option key={m._id} value={m.name} />)}</datalist>
            {known && <span className="hint">Already in your list, so its saved dose and form are used.</span>}
          </div>
          <div className="field-row">
            <div className="field">
              <label htmlFor="r-dose">Dose</label>
              <input id="r-dose" className="input" value={f.dosage} onChange={(e) => set("dosage", e.target.value)} placeholder="500 mg" required />
            </div>
            <div className="field">
              <label htmlFor="r-ins">Instructions (optional)</label>
              <input id="r-ins" className="input" value={f.instructions} onChange={(e) => set("instructions", e.target.value)} placeholder="With food" />
            </div>
          </div>
          <div className="field">
            <span className="label">Form</span>
            <Segmented id="form" label="Form" value={f.form} onChange={(v) => set("form", v)} options={FORMS.map((x) => ({ value: x, label: formName(x), icon: <FormIcon form={x} /> }))} />
          </div>

          <div className="panel-head" style={{ marginTop: 32 }}><h2>When</h2></div>
          <div className="field">
            <span className="label">Times</span>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
              <AnimatePresence initial={false}>
                {f.times.map((t, i) => (
                  <motion.span key={i} layout initial={{ opacity: 0, scale: 0.96 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.96 }} transition={{ duration: 0.15 }} style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                    <input aria-label={`Time ${i + 1}`} type="time" className="input num" style={{ width: 120 }} value={t} onChange={(e) => set("times", f.times.map((x, j) => (j === i ? e.target.value : x)))} />
                    {f.times.length > 1 && (
                      <button type="button" className="btn ghost small" aria-label={`Remove ${t}`} style={{ padding: "0 8px" }} onClick={() => set("times", f.times.filter((_, j) => j !== i))}>
                        <CloseIcon />
                      </button>
                    )}
                  </motion.span>
                ))}
              </AnimatePresence>
              {f.times.length < 4 && (
                <Button type="button" variant="secondary" onClick={() => set("times", [...f.times, "20:00"])}><PlusIcon /> Add a time</Button>
              )}
            </div>
            <span className="hint">India time (IST). You can take each dose from 5 minutes before to 5 minutes after.</span>
          </div>
          <div className="field-row">
            <div className="field">
              <label htmlFor="r-start">First day</label>
              <input id="r-start" type="date" className="input" min={now.date} value={f.start} onChange={(e) => set("start", e.target.value)} />
            </div>
            <div className="field">
              <label htmlFor="r-end">Last day</label>
              <input id="r-end" type="date" className="input" min={f.start} value={f.end} onChange={(e) => set("end", e.target.value)} />
            </div>
          </div>
          <div className="field">
            <span className="label">Repeat</span>
            <Segmented id="repeat" label="Repeat" value={f.repeat} onChange={(v) => set("repeat", v)} options={REPEATS} />
            {f.repeat === "custom" && (
              <span style={{ display: "inline-flex", alignItems: "center", gap: 8, marginTop: 4 }}>
                <label htmlFor="r-every">Every</label>
                <input id="r-every" type="number" min="1" step="1" className="input num" style={{ width: 80 }} value={f.every} onChange={(e) => set("every", e.target.value)} />
                <span>days</span>
              </span>
            )}
          </div>

          {error && <p className="form-error" role="alert">{error}</p>}
          <div className="panel-actions">
            <Button type="submit" variant="primary" disabled={busy}>{busy ? "Saving…" : `Save ${times.length > 1 ? `${times.length} reminders` : "reminder"}`}</Button>
            {problem && !error && <span className="muted">{problem}</span>}
          </div>
        </section>

        <section className="panel span-5 sticky-aside" aria-labelledby="pre-h">
          <div className="panel-head"><h2 id="pre-h">What you'll get</h2></div>
          <div className="inner" style={{ display: "flex", gap: 12, alignItems: "flex-start" }}>
            <BrandMark style={{ width: 32, height: 32, flex: "none" }} />
            <div style={{ minWidth: 0 }}>
              <p style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
                <b style={{ fontWeight: 500 }}>Medicine Reminder</b>
                <span className="muted num" style={{ fontSize: 12 }}>{times[0] || "--:--"}</span>
              </p>
              {/* The server's own wording, from formatNotification() in utils/queueService.js */}
              <p className="muted">It's time to take - {f.name.trim() || "your medicine"} : {f.instructions.trim() || "undefined"}</p>
            </div>
          </div>
          <p className="muted" style={{ margin: "8px 4px 0", fontSize: 12 }}>
            The push notification, as it arrives on your phone.{!f.instructions.trim() && " Without instructions, the server writes \"undefined\" at the end, so add a short one."}
          </p>

          <div className="inner" style={{ marginTop: 16 }}>
            <p style={{ fontWeight: 500, marginBottom: 6 }}>{longDate(f.start)}</p>
            {preview.length ? <DayStrip doses={preview} nowMinutes={f.start === now.date ? now.minutes : null} label="The new doses on the first day" /> : <p className="muted">Add a time to see it here.</p>}
          </div>
          <p style={{ margin: "12px 4px 0" }}>
            {plural(times.length, "reminder")} on the first day, repeating {repeatWords}
            {f.repeat !== "none" && f.end ? ` until ${longDate(f.end)}` : ""}. Each one schedules the next after it rings.
          </p>
        </section>
      </form>
    </>
  );
}
