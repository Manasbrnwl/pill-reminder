import { useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../lib/api";
import { useAuth } from "../lib/auth";
import { useResource } from "../lib/useResource";
import { clockNow, shortDate } from "../lib/time";
import { describeDose, KIND_LABEL, tally } from "../components/doses";
import DayStrip, { Legend } from "../components/DayStrip";
import { FormIcon } from "../components/icons";
import { Avatar, Button, Dialog, Empty, ErrorBox, Skeleton } from "../components/ui";

function Person({ person, onUnlink }) {
  const now = clockNow();
  const day = useResource(() => api.get(`/reminders/dependent/${person._id}?date=${now.date}`).then((r) => r.data), [person._id]);
  const doses = (day.data || []).map((r) => describeDose(r, now.minutes));
  const c = tally(doses);
  const first = person.name.split(" ")[0];
  const missed = doses.filter((d) => d.kind === "missed");

  return (
    <section className="panel" aria-labelledby={`cg-${person._id}`}>
      <div className="panel-head">
        <Avatar person={person} />
        <div style={{ minWidth: 0 }}>
          <h2 id={`cg-${person._id}`}>{person.name}</h2>
          <p className="muted" style={{ fontSize: 12 }}>{[person.email, person.phone].filter(Boolean).join(" · ")}</p>
        </div>
        <div className="right">
          {day.data && <span className="count-chip">{c.taken} of {c.total} taken</span>}
          <Button variant="ghost" size="small" onClick={() => onUnlink(person)}>Stop watching</Button>
        </div>
      </div>
      {day.error ? (
        day.error.status === 403 ? (
          <Empty action={<Link className="link" to="/plan">See plans</Link>}>{first}'s doses are hidden while your plan is inactive.</Empty>
        ) : (
          <ErrorBox error={day.error} onRetry={day.reload} what={`${first}'s doses`} />
        )
      ) : !day.data ? (
        <Skeleton w="100%" h={74} />
      ) : doses.length === 0 ? (
        <Empty>{first} has no doses scheduled today.</Empty>
      ) : (
        <>
          <div className="inner">
            <div style={{ display: "flex", justifyContent: "space-between", gap: 12, flexWrap: "wrap", marginBottom: 6 }}>
              <span>
                {missed.length ? <><b style={{ fontWeight: 500, color: "var(--negative)" }}>{missed.map((d) => `${d.name} at ${d.time}`).join(", ")}</b> missed. You were sent an alert.</> : `${first} hasn't missed a dose today.`}
              </span>
              <Legend kinds={[...new Set(doses.map((d) => d.kind))]} />
            </div>
            <DayStrip doses={doses} nowMinutes={now.minutes} label={`${first}'s doses today`} />
          </div>
          <div className="rows" style={{ marginTop: 8 }}>
            {doses.map((d) => (
              <div key={d.id} className="row-card">
                <span className="time">{d.time}</span>
                <FormIcon form={d.form} />
                <div className="what"><b>{d.name}</b></div>
                <span className={`pill ${d.kind}`}>{KIND_LABEL[d.kind]}</span>
              </div>
            ))}
          </div>
        </>
      )}
    </section>
  );
}

function Invite() {
  const [email, setEmail] = useState("");
  const [sent, setSent] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const submit = async (e) => {
    e.preventDefault();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return setError("Enter their email address.");
    setBusy(true);
    setError("");
    try {
      await api.post("/users/link-dependent", { dependentEmail: email.trim() });
      setSent(email.trim());
      setEmail("");
    } catch (err) {
      setError(err.status === 403 ? "Inviting someone needs an active plan." : err.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="panel" aria-labelledby="inv-h">
      <div className="panel-head"><h2 id="inv-h">Look after someone</h2></div>
      <p className="muted">They get a request in their own account and choose whether to share their doses with you. It lasts 24 hours.</p>
      <form onSubmit={submit} style={{ marginTop: 16 }} noValidate>
        <div className="field">
          <label htmlFor="inv-email">Their email</label>
          <input id="inv-email" type="email" className="input" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="Their email address" />
        </div>
        {error && <p className="form-error" role="alert">{error}</p>}
        {sent && !error && <p className="form-note" role="status">If {sent} has an account, they'll see your request under Caregiving. Ask them to accept it.</p>}
        <div className="panel-actions"><Button type="submit" variant="secondary" disabled={busy}>{busy ? "Sending…" : "Send request"}</Button></div>
      </form>
    </section>
  );
}

function MyCaregiver({ user, reloadProfile }) {
  const invite = useResource(() => api.get("/users/caregiver-invitation").catch((e) => (e.status === 404 ? null : Promise.reject(e))), []);
  const [error, setError] = useState("");
  const [confirm, setConfirm] = useState(false);
  const respond = async (accept) => {
    setError("");
    try {
      await api.post("/users/caregiver-invitation", { id: invite.data.id, accept });
      invite.set(null);
      await reloadProfile();
    } catch (e) {
      setError(e.status === 409 ? "This request has expired or changed." : e.message);
    }
  };
  const stop = async () => {
    try {
      await api.del("/users/caregiver");
      setConfirm(false);
      await reloadProfile();
    } catch (e) {
      setError(e.message);
    }
  };
  const caregiver = user?.parent;
  return (
    <section className="panel" aria-labelledby="mine-h">
      <div className="panel-head"><h2 id="mine-h">Who looks after you</h2></div>
      {invite.error ? (
        <ErrorBox error={invite.error} onRetry={invite.reload} what="your requests" />
      ) : invite.data ? (
        <div className="inner">
          <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
            <Avatar person={invite.data.sender} />
            <div>
              <b style={{ fontWeight: 500 }}>{invite.data.sender.name}</b>
              <p className="muted" style={{ fontSize: 12 }}>{invite.data.sender.email}</p>
            </div>
          </div>
          <p style={{ marginTop: 12 }}>
            Wants to see your medicines, your doses and missed-dose alerts. They can't change anything. Request ends {shortDate(invite.data.expires)}.
          </p>
          <p className="muted" style={{ marginTop: 8 }}>Anyone can choose this name. Check with them another way before you accept.</p>
          {error && <p className="form-error" role="alert">{error}</p>}
          <div className="panel-actions">
            <Button variant="primary" size="small" onClick={() => respond(true)}>Accept</Button>
            <Button variant="ghost" size="small" onClick={() => respond(false)}>Decline</Button>
          </div>
        </div>
      ) : caregiver ? (
        <>
          <div className="row-card">
            <Avatar person={caregiver} />
            <div className="what"><b>{caregiver.name}</b><span>{caregiver.email}</span></div>
            <Button variant="ghost" size="small" onClick={() => setConfirm(true)}>Stop sharing</Button>
          </div>
          <p className="muted" style={{ marginTop: 10 }}>{caregiver.name?.split(" ")[0]} sees your doses and gets your missed-dose alerts.</p>
        </>
      ) : invite.loading ? (
        <Skeleton w={180} />
      ) : (
        <Empty>No one sees your doses. When someone sends you a request, it shows up here.</Empty>
      )}
      <Dialog open={confirm} onClose={() => setConfirm(false)} title={`Stop sharing with ${caregiver?.name || ""}?`} labelledBy="stop-h">
        <p>They stop seeing your doses and stop getting your alerts straight away. Messages already sent can't be recalled.</p>
        <div className="panel-actions">
          <Button variant="ghost" onClick={() => setConfirm(false)}>Keep sharing</Button>
          <Button variant="danger" onClick={stop}>Stop sharing</Button>
        </div>
      </Dialog>
    </section>
  );
}

export default function Caregiving() {
  const { user, reloadProfile } = useAuth();
  const people = useResource(() => api.get("/users/dependents").then((r) => r.data), []);
  const [unlinking, setUnlinking] = useState(null);
  const [error, setError] = useState("");
  const list = people.data || [];
  const names = list.map((p) => p.name.split(" ")[0]);

  const unlink = async () => {
    setError("");
    try {
      await api.del(`/users/unlink-dependent/${unlinking._id}`);
      people.set((rows) => rows.filter((p) => p._id !== unlinking._id));
      setUnlinking(null);
      reloadProfile();
    } catch (e) {
      setError(e.message);
    }
  };

  return (
    <>
      <div className="title-row">
        <div>
          <h1 className="page-title">Caregiving</h1>
          <p className="subline">
            {people.data ? (list.length ? `You look after ${names.join(" and ")}.` : "You don't look after anyone yet.") : "Loading…"}{" "}
            {user?.parent ? `${user.parent.name?.split(" ")[0]} looks after you.` : ""}
          </p>
        </div>
      </div>
      <div className="grid first" style={{ alignItems: "start" }}>
        <div className="stack span-8">
          {people.error ? (
            <div className="panel"><ErrorBox error={people.error} onRetry={people.reload} what="the people you look after" /></div>
          ) : !people.data ? (
            <div className="panel"><Skeleton w={200} /></div>
          ) : list.length === 0 ? (
            <section className="panel" aria-labelledby="none-h">
              <div className="panel-head"><h2 id="none-h">People you look after</h2></div>
              <Empty>When someone accepts your request, their day shows here.</Empty>
            </section>
          ) : (
            list.map((p) => <Person key={p._id} person={p} onUnlink={setUnlinking} />)
          )}
        </div>
        <div className="stack span-4">
          <Invite />
          <MyCaregiver user={user} reloadProfile={reloadProfile} />
        </div>
      </div>
      <Dialog open={!!unlinking} onClose={() => setUnlinking(null)} title={`Stop watching ${unlinking?.name || ""}?`} labelledBy="unlink-h">
        <p>You'll stop seeing their doses and getting their missed-dose alerts. To start again they'll need to accept a new request.</p>
        {error && <p className="form-error" role="alert">{error}</p>}
        <div className="panel-actions">
          <Button variant="ghost" onClick={() => setUnlinking(null)}>Cancel</Button>
          <Button variant="danger" onClick={unlink}>Stop watching</Button>
        </div>
      </Dialog>
    </>
  );
}
