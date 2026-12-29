import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api } from "../lib/api";
import { useAuth } from "../lib/auth";
import { Button, Dialog, Toggle } from "../components/ui";

const CHANNELS = [
  { key: "push", title: "Push notifications", text: "On the phone where you use the app. Each dose rings at its time." },
  { key: "email", title: "Email", text: "A copy of each reminder and missed-dose alert, to your email address." },
  { key: "sms", title: "Text message", text: "Text messages are switched off on the server for now." , off: true },
];

function useSaved() {
  const [stamp, setStamp] = useState("");
  useEffect(() => {
    if (!stamp) return undefined;
    const t = setTimeout(() => setStamp(""), 2400);
    return () => clearTimeout(t);
  }, [stamp]);
  return [stamp, setStamp];
}

export default function Settings() {
  const { user, reloadProfile, signOut } = useAuth();
  const navigate = useNavigate();
  const [profile, setProfile] = useState({ name: user?.name || "", phone: user?.phone || "" });
  const [prefs, setPrefs] = useState(user?.notificationPreferences || {});
  const [password, setPassword] = useState("");
  const [saved, setSaved] = useSaved();
  const [prefSaved, setPrefSaved] = useSaved();
  const [pwSaved, setPwSaved] = useSaved();
  const [errors, setErrors] = useState({});
  const [del, setDel] = useState(false);
  const [confirmText, setConfirmText] = useState("");

  const run = async (key, body, onDone) => {
    setErrors((e) => ({ ...e, [key]: "" }));
    try {
      await api.put("/users/profile", body);
      await reloadProfile();
      onDone();
    } catch (e) {
      setErrors((x) => ({ ...x, [key]: e.message }));
    }
  };

  const setPref = (key, value) => {
    const next = { ...prefs, [key]: value };
    setPrefs(next);
    run("prefs", { notificationPreferences: next }, () => setPrefSaved("Saved"));
  };

  const removeAccount = async () => {
    try {
      await api.del("/users");
      await signOut();
      navigate("/signin", { replace: true });
    } catch (e) {
      setErrors((x) => ({ ...x, del: e.message }));
    }
  };

  return (
    <>
      <div className="title-row">
        <div>
          <h1 className="page-title">Settings</h1>
          <p className="subline">Signed in as {user?.email}.</p>
        </div>
      </div>

      <section className="settings-section">
        <div className="about">
          <h2>Profile</h2>
          <p>Your name is what the people who look after you see on your alerts.</p>
        </div>
        <form
          className="settings-panel"
          onSubmit={(e) => {
            e.preventDefault();
            run("profile", { name: profile.name.trim(), phone: profile.phone.trim() }, () => setSaved("Saved"));
          }}
        >
          <div className="field">
            <label htmlFor="s-name">Name</label>
            <input id="s-name" className="input" value={profile.name} onChange={(e) => setProfile({ ...profile, name: e.target.value })} autoComplete="name" />
          </div>
          <div className="field-row">
            <div className="field">
              <label htmlFor="s-email">Email</label>
              <input id="s-email" className="input" value={user?.email || ""} readOnly aria-describedby="s-email-hint" />
              <span className="hint" id="s-email-hint">Changing your email isn't available yet.</span>
            </div>
            <div className="field">
              <label htmlFor="s-phone">Phone</label>
              <input id="s-phone" className="input" type="tel" value={profile.phone} onChange={(e) => setProfile({ ...profile, phone: e.target.value })} autoComplete="tel" />
            </div>
          </div>
          {errors.profile && <p className="form-error" role="alert">{errors.profile}</p>}
          <div className="panel-actions">
            <Button type="submit" variant="secondary">Save profile</Button>
            <span className="muted" role="status">{saved}</span>
          </div>
        </form>
      </section>

      <section className="settings-section">
        <div className="about">
          <h2>Reminders</h2>
          <p>How each dose reaches you. Changes save as you switch them.</p>
          <p className="muted" role="status" style={{ marginTop: 8 }}>{prefSaved}</p>
        </div>
        <div className="settings-panel">
          {CHANNELS.map((c) => (
            <div className="switch-row" key={c.key}>
              <div className="text">
                <b>{c.title}</b>
                <p>{c.text}</p>
              </div>
              {c.off ? <span className="pill later">Off</span> : <Toggle checked={!!prefs[c.key]} onChange={(v) => setPref(c.key, v)} label={c.title} />}
            </div>
          ))}
          {errors.prefs && <p className="form-error" role="alert">{errors.prefs}</p>}
        </div>
      </section>

      <section className="settings-section">
        <div className="about">
          <h2>Password</h2>
          <p>{user?.firebaseUid ? "You sign in with Google, so there's no password to change here." : "At least 6 characters. You stay signed in on this device."}</p>
        </div>
        <form
          className="settings-panel"
          onSubmit={(e) => {
            e.preventDefault();
            if (password.length < 6) return setErrors((x) => ({ ...x, pw: "Use at least 6 characters." }));
            run("pw", { password }, () => { setPassword(""); setPwSaved("Password changed"); });
          }}
        >
          <div className="field">
            <label htmlFor="s-pw">New password</label>
            <input id="s-pw" className="input" type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} />
          </div>
          {errors.pw && <p className="form-error" role="alert">{errors.pw}</p>}
          <div className="panel-actions">
            <Button type="submit" variant="secondary">Change password</Button>
            <span className="muted" role="status">{pwSaved}</span>
          </div>
        </form>
      </section>

      <section className="settings-section">
        <div className="about">
          <h2>Delete account</h2>
          <p>Removes your account, medicines and reminders. People you share with stop seeing your doses.</p>
        </div>
        <div className="settings-panel">
          <div className="panel-actions" style={{ marginTop: 0 }}>
            <Button variant="danger" onClick={() => setDel(true)}>Delete my account</Button>
            <Button variant="ghost" onClick={signOut}>Sign out</Button>
          </div>
        </div>
      </section>

      <Dialog open={del} onClose={() => setDel(false)} title="Delete your account?" labelledBy="del-acc-h">
        <p>This can't be undone. Type DELETE to confirm.</p>
        <input className="input" style={{ marginTop: 14 }} aria-label="Type DELETE to confirm" value={confirmText} onChange={(e) => setConfirmText(e.target.value)} />
        {errors.del && <p className="form-error" role="alert">{errors.del}</p>}
        <div className="panel-actions">
          <Button variant="ghost" onClick={() => setDel(false)}>Keep my account</Button>
          <Button variant="danger" disabled={confirmText !== "DELETE"} onClick={removeAccount}>Delete account</Button>
        </div>
      </Dialog>
    </>
  );
}
