import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { AnimatePresence, motion } from "motion/react";
import { api, SAMPLE } from "../lib/api";
import { useAuth } from "../lib/auth";
import { BrandMark } from "../components/icons";
import { Button, Segmented } from "../components/ui";
import DayStrip, { Legend } from "../components/DayStrip";

const PREVIEW = [
  { id: "a", minute: 450, time: "07:30", kind: "taken", name: "Levothyroxine" },
  { id: "b", minute: 510, time: "08:30", kind: "taken", name: "Metformin" },
  { id: "c", minute: 780, time: "13:00", kind: "missed", name: "Vitamin D3" },
  { id: "d", minute: 1230, time: "20:30", kind: "due", name: "Metformin" },
  { id: "e", minute: 1290, time: "21:30", kind: "later", name: "Atorvastatin" },
];

function Field({ label, hint, ...props }) {
  return (
    <div className="field">
      <label htmlFor={props.id}>{label}</label>
      <input className="input" {...props} />
      {hint && <span className="hint">{hint}</span>}
    </div>
  );
}

const fade = { initial: { opacity: 0, y: 6 }, animate: { opacity: 1, y: 0 }, exit: { opacity: 0, y: -4 }, transition: { duration: 0.18 } };

export default function SignIn({ mode }) {
  const navigate = useNavigate();
  const { finishSignIn } = useAuth();
  const [method, setMethod] = useState("password"); // password | code | reset
  const [step, setStep] = useState("ask"); // ask | code
  const [form, setForm] = useState({ name: "", email: SAMPLE ? "meera.iyer@example.com" : "", password: "", phone: "", otp: "" }); // taste-skill-ignore: reserved sample domain
  const [userId, setUserId] = useState(null);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const register = mode === "register";

  const run = async (fn) => {
    setBusy(true);
    setError("");
    try {
      await fn();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  const done = async (res) => {
    await finishSignIn(res);
    navigate("/today", { replace: true });
  };

  const submit = (e) => {
    e.preventDefault();
    run(async () => {
      if (register) {
        return done(await api.post("/users", { name: form.name, email: form.email, password: form.password, phone: form.phone || undefined }));
      }
      if (method === "password") return done(await api.post("/users/login", { email: form.email, password: form.password }));
      if (step === "ask") {
        const res = await api.post("/users/request-otp", { email: form.email, purpose: method === "code" ? "login" : "reset" });
        setUserId(res.data.userId);
        setStep("code");
        setNote(`We sent a 6-digit code to ${form.email}. It works for 10 minutes.`);
        return undefined;
      }
      if (method === "code") return done(await api.post("/users/verify-otp", { userId, otp: form.otp }));
      return done(await api.post("/users/forgot-password", { userId, otp: form.otp, password: form.password }));
    });
  };

  const switchMethod = (m) => {
    setMethod(m);
    setStep("ask");
    setError("");
    setNote("");
  };

  const button = register
    ? "Create account"
    : method === "password"
      ? "Sign in"
      : step === "ask"
        ? "Email me a code"
        : method === "code"
          ? "Sign in with code"
          : "Set new password";

  return (
    <div className="auth">
      <div className="auth-form">
        <Link to="/signin" className="brand" style={{ padding: 0 }}>
          <BrandMark />
          <span className="brand-name">Medicine Reminder</span>
        </Link>
        <div className="inner-col">
          <h1>{register ? "Create your account" : method === "reset" ? "Reset your password" : "Sign in"}</h1>
          <p className="lead">
            {register ? "Your 15-day free trial starts today. No card needed." : "Your doses for today are one step away."}
          </p>

          {!register && (
            <div style={{ marginTop: 24 }}>
              <Segmented
                id="method"
                label="How to sign in"
                value={method === "reset" ? "code" : method}
                onChange={switchMethod}
                options={[
                  { value: "password", label: "Password" },
                  { value: "code", label: "Email code" },
                ]}
              />
            </div>
          )}

          <form onSubmit={submit} noValidate>
            <AnimatePresence mode="wait" initial={false}>
              <motion.div key={`${method}-${step}-${mode}`} {...fade}>
                {register && <Field id="name" label="Your name" autoComplete="name" value={form.name} onChange={set("name")} required />}
                {(register || step === "ask") && (
                  <Field id="email" label="Email" type="email" autoComplete="email" value={form.email} onChange={set("email")} required />
                )}
                {(register || method === "password") && (
                  <Field
                    id="password"
                    label="Password"
                    type="password"
                    autoComplete={register ? "new-password" : "current-password"}
                    value={form.password}
                    onChange={set("password")}
                    hint={register ? "At least 6 characters." : undefined}
                    required
                  />
                )}
                {register && <Field id="phone" label="Phone (optional)" type="tel" autoComplete="tel" value={form.phone} onChange={set("phone")} />}
                {step === "code" && (
                  <Field id="otp" label="6-digit code" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={form.otp} onChange={set("otp")} required />
                )}
                {step === "code" && method === "reset" && (
                  <Field id="newpass" label="New password" type="password" autoComplete="new-password" value={form.password} onChange={set("password")} hint="At least 6 characters." required />
                )}
              </motion.div>
            </AnimatePresence>

            {note && !error && <p className="form-note">{note}</p>}
            {error && <p className="form-error" role="alert">{error}</p>}

            <div style={{ marginTop: 20 }}>
              <Button variant="primary" block type="submit" disabled={busy}>
                {busy ? "One moment…" : button}
              </Button>
            </div>
          </form>

          <p className="switch">
            {register ? (
              <>Already have an account? <Link className="text-btn" to="/signin">Sign in</Link></>
            ) : (
              <>
                New here? <Link className="text-btn" to="/register">Create an account</Link>
                {method === "password" && <> · <button className="text-btn" type="button" onClick={() => switchMethod("reset")}>Forgot password</button></>}
              </>
            )}
          </p>
          {SAMPLE && <p className="sample-note" style={{ margin: "24px 0 0" }}>Sample data: no server is connected. Any details sign you in to a sample account.</p>}
        </div>
      </div>

      <aside className="auth-aside" aria-label="What you'll see">
        <h2>Every dose of the day, on one line.</h2>
        <p>Take each one inside its five-minute window, see what was missed, and watch a parent's doses from your own phone.</p>
        <div className="inner">
          <div className="panel-head" style={{ marginBottom: 6 }}>
            <h2 style={{ fontFamily: "var(--font)", fontSize: 14, lineHeight: "20px", fontWeight: 600 }}>A day, for example</h2>
            <div className="right"><Legend kinds={["taken", "due", "later", "missed"]} /></div>
          </div>
          <DayStrip doses={PREVIEW} nowMinutes={1232} label="Example day: five doses, two taken, one missed, one due now" />
        </div>
      </aside>
    </div>
  );
}
