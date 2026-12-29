import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { AnimatePresence, motion } from "motion/react";
import { api } from "../lib/api";
import { useResource } from "../lib/useResource";
import { clockNow, fromMinutes, toMinutes } from "../lib/time";
import { FORMS, FormIcon, PlusIcon } from "../components/icons";
import { Button, Dialog, Empty, ErrorBox, Segmented, Skeleton, plural } from "../components/ui";

const formName = (f) => (f ? f[0].toUpperCase() + f.slice(1) : "—");

function EditDialog({ medicine, onClose, onSaved }) {
  const [form, setForm] = useState(medicine);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const save = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      const res = await api.put(`/medicines/${medicine._id}`, { name: form.name, dosage: form.dosage, category: form.category });
      onSaved(res.data);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <form onSubmit={save} style={{ marginTop: 18 }}>
      <div className="field">
        <label htmlFor="m-name">Name</label>
        <input id="m-name" className="input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required />
      </div>
      <div className="field">
        <label htmlFor="m-dose">Dose</label>
        <input id="m-dose" className="input" value={form.dosage} onChange={(e) => setForm({ ...form, dosage: e.target.value })} required />
      </div>
      <div className="field">
        <span className="label">Form</span>
        <Segmented
          id="edit-form"
          label="Form"
          value={form.category}
          onChange={(category) => setForm({ ...form, category })}
          options={FORMS.map((f) => ({ value: f, label: formName(f) }))}
        />
      </div>
      {error && <p className="form-error" role="alert">{error}</p>}
      <div className="panel-actions">
        <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
        <Button type="submit" variant="primary" disabled={busy}>{busy ? "Saving…" : "Save"}</Button>
      </div>
    </form>
  );
}

export default function Medicines() {
  const today = clockNow().date;
  const meds = useResource(() => api.get("/medicines").then((r) => r.data), []);
  const day = useResource(() => api.get(`/reminders/with-medicine-details?date=${today}`).then((r) => r.data), [today]);
  const [editing, setEditing] = useState(null);
  const [deleting, setDeleting] = useState(null);
  const [delError, setDelError] = useState("");

  const timesByName = useMemo(() => {
    const map = {};
    for (const r of day.data || []) (map[r.medicine_name] ||= []).push(fromMinutes(toMinutes(r.time)));
    return map;
  }, [day.data]);

  const list = meds.data || [];
  const dosesToday = (day.data || []).length;

  const remove = async () => {
    setDelError("");
    try {
      await api.del(`/medicines/${deleting._id}`);
      meds.set((rows) => rows.filter((m) => m._id !== deleting._id));
      day.reload(); // its upcoming doses went with it
      setDeleting(null);
    } catch (e) {
      setDelError(e.message);
    }
  };

  return (
    <>
      <div className="title-row">
        <div>
          <h1 className="page-title">Medicines</h1>
          <p className="subline">
            {meds.data ? `${plural(list.length, "medicine")}${day.data ? `, ${plural(dosesToday, "dose")} scheduled today` : ""}.` : "Loading your medicines…"}
          </p>
        </div>
        <div className="title-actions">
          <Link className="btn primary" to="/reminders/new"><PlusIcon /> Add reminder</Link>
        </div>
      </div>

      <section className="panel" style={{ marginTop: 32 }} aria-labelledby="list-h">
        <div className="panel-head">
          <h2 id="list-h">Your medicines</h2>
          {meds.data && <span className="count-chip">{list.length}</span>}
          <div className="right muted" style={{ fontSize: 12 }}>New medicines are added with a reminder.</div>
        </div>
        <div className="inner" style={{ padding: "4px 8px" }}>
          {meds.error ? (
            <ErrorBox error={meds.error} onRetry={meds.reload} what="your medicines" />
          ) : !meds.data ? (
            <div style={{ padding: 16 }}><Skeleton w={240} /></div>
          ) : list.length === 0 ? (
            <div style={{ padding: 12 }}>
              <Empty action={<Link className="link" to="/reminders/new">Add reminder</Link>}>No medicines yet. Add a reminder and its medicine is saved here.</Empty>
            </div>
          ) : (
            <table className="table">
              <thead>
                <tr>
                  <th style={{ width: "38%" }}>Medicine</th>
                  <th>Dose</th>
                  <th>Form</th>
                  <th>Today</th>
                  <th><span className="visually-hidden">Actions</span></th>
                </tr>
              </thead>
              <tbody>
                <AnimatePresence initial={false}>
                  {list.map((m) => (
                    <motion.tr key={m._id} layout="position" exit={{ opacity: 0 }} transition={{ duration: 0.18 }}>
                      <td>
                        <span className="id-cell"><FormIcon form={m.category} /><b>{m.name}</b></span>
                      </td>
                      <td className="sub">{m.dosage || "—"}</td>
                      <td className="sub">{formName(m.category)}</td>
                      <td className="sub num">{timesByName[m.name]?.join(", ") || <span className="muted">—</span>}</td>
                      <td className="actions">
                        <Button variant="ghost" size="small" onClick={() => setEditing(m)}>Edit</Button>
                        <Button variant="ghost" size="small" onClick={() => { setDelError(""); setDeleting(m); }}>Delete</Button>
                      </td>
                    </motion.tr>
                  ))}
                </AnimatePresence>
              </tbody>
            </table>
          )}
        </div>
      </section>

      <Dialog open={!!editing} onClose={() => setEditing(null)} title={`Edit ${editing?.name || ""}`}>
        {editing && (
          <EditDialog
            medicine={editing}
            onClose={() => setEditing(null)}
            onSaved={(saved) => {
              meds.set((rows) => rows.map((r) => (r._id === saved._id ? { ...r, ...saved } : r)));
              setEditing(null);
            }}
          />
        )}
      </Dialog>

      <Dialog open={!!deleting} onClose={() => setDeleting(null)} title={`Delete ${deleting?.name || ""}?`} labelledBy="del-title">
        <p>This removes {deleting?.name} and its upcoming doses, so it stops reminding you. Doses you already took or missed stay in your history.</p>
        {delError && <p className="form-error" role="alert">{delError}</p>}
        <div className="panel-actions">
          <Button variant="ghost" onClick={() => setDeleting(null)}>Cancel</Button>
          <Button variant="danger" onClick={remove}>Delete {deleting?.name}</Button>
        </div>
      </Dialog>
    </>
  );
}
