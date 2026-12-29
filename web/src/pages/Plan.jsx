import { useState } from "react";
import { api, SAMPLE } from "../lib/api";
import { useAuth } from "../lib/auth";
import { useResource } from "../lib/useResource";
import { shortDate } from "../lib/time";
import { Button, Dialog, ErrorBox, Skeleton, plural, rupees } from "../components/ui";

function loadRazorpay() {
  if (window.Razorpay) return Promise.resolve(window.Razorpay);
  return new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = "https://checkout.razorpay.com/v1/checkout.js";
    s.onload = () => resolve(window.Razorpay);
    s.onerror = () => reject(new Error("Couldn't load the payment window. Check your connection."));
    document.body.appendChild(s);
  });
}

export default function Plan() {
  const { user, reloadProfile } = useAuth();
  const status = useResource(() => api.get("/subscription/status").then((r) => r.data.subscription), []);
  const types = useResource(() => api.get("/subscription").then((r) => r.data.subscriptionTypes), []);
  const stats = useResource(() => api.get("/reminders/dashboard").then((r) => r.data), []);
  const [choice, setChoice] = useState("3");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const [confirmCancel, setConfirmCancel] = useState(false);

  const sub = status.data;
  const end = sub?.endDate ? new Date(sub.endDate) : null;
  const daysLeft = end ? Math.max(0, Math.ceil((end - Date.now()) / 86400000)) : 0;
  const active = sub && sub.status !== "Expired" && daysLeft > 0;
  const streak = stats.data?.streakPoints ?? 0;
  const premium = (types.data || []).filter((p) => p.months);
  const picked = premium.find((p) => p.id === choice);
  const pay = picked ? picked.discounted_price ?? picked.price : 0;

  const checkout = async () => {
    setBusy(true);
    setError("");
    setNote("");
    try {
      const order = await api.post("/subscription/create-payment-order", { planId: choice });
      const Razorpay = await loadRazorpay();
      const rz = new Razorpay({
        key: order.key_id,
        order_id: order.id,
        amount: order.amount,
        currency: order.currency,
        name: "Medicine Reminder",
        description: `Premium, ${picked.duration}`,
        prefill: { name: user?.name, email: user?.email },
        theme: { color: "#1b6e66" },
        handler: async (r) => {
          try {
            await api.post("/subscription/verify-payment", { order_id: r.razorpay_order_id, payment_id: r.razorpay_payment_id, signature: r.razorpay_signature });
            setNote("Payment confirmed. Premium is on.");
            await Promise.all([status.reload(), reloadProfile(), stats.reload()]);
          } catch (e) {
            setError(`We couldn't confirm the payment yet (${e.message}). If money left your account, it will be applied or refunded. Contact support with order ${order.id}.`);
          }
        },
        modal: { ondismiss: () => setBusy(false) },
      });
      rz.open();
    } catch (e) {
      setError(e.status === 409 ? "An earlier discounted order is still open for a different plan. Finish or wait for it before starting another." : e.message);
    } finally {
      setBusy(false);
    }
  };

  const cancel = async () => {
    try {
      await api.post("/subscription/cancel");
      setConfirmCancel(false);
      status.reload();
    } catch (e) {
      setError(e.message);
      setConfirmCancel(false);
    }
  };

  const statusWord = !sub ? "" : sub.status === "Premium" && active ? "Premium" : sub.status === "Free" && active ? "Free trial" : "Plan ended";

  return (
    <>
      <div className="title-row">
        <div>
          <h1 className="page-title">Plan</h1>
          <p className="subline">
            {sub ? (
              active ? <>{statusWord}, <b>{plural(daysLeft, "day")} left</b>. Ends {shortDate(sub.endDate)}.</> : <>Your plan ended on {shortDate(sub.endDate)}. Reminders still ring; caregiving and new schedules need Premium.</>
            ) : "Loading your plan…"}
          </p>
        </div>
      </div>

      {status.error ? (
        <div className="panel" style={{ marginTop: 32 }}><ErrorBox error={status.error} onRetry={status.reload} what="your plan" /></div>
      ) : (
        <>
          <section className="settings-section">
            <div className="about">
              <h2>Your plan</h2>
              <p>Premium adds caregiving, unlimited reminders and your history. Time you have left carries over when you buy.</p>
            </div>
            <div className="settings-panel">
              {!sub ? <Skeleton w={200} /> : (
                <dl className="kv" style={{ margin: 0 }}>
                  <div><dt>Plan</dt><dd>{statusWord}</dd></div>
                  <div><dt>Started</dt><dd>{shortDate(sub.startDate)}</dd></div>
                  <div><dt>{active ? "Ends" : "Ended"}</dt><dd>{shortDate(sub.endDate)}</dd></div>
                  {sub.status === "Premium" && <div><dt>Renews</dt><dd>{sub.autoRenew ? "Yes" : "No"}</dd></div>}
                </dl>
              )}
              {sub?.status === "Premium" && active && sub.autoRenew && (
                <div className="panel-actions"><Button variant="danger" size="small" onClick={() => setConfirmCancel(true)}>Turn off renewal</Button></div>
              )}
            </div>
          </section>

          <section className="settings-section">
            <div className="about">
              <h2>{active && sub?.status === "Premium" ? "Add more time" : "Go Premium"}</h2>
              <p>
                Each day you take every dose adds ₹0.50 off. Your {plural(streak, "day")} streak takes <b style={{ fontWeight: 500, color: "var(--text)" }}>{rupees(streak * 0.5)}</b> off one order, and the count starts again after you buy.
              </p>
              <p style={{ marginTop: 8 }}>A month is 30 days and a year is 360 days.</p>
            </div>
            <div className="settings-panel">
              {types.error ? (
                <ErrorBox error={types.error} onRetry={types.reload} what="plans" />
              ) : !types.data ? (
                <Skeleton w={240} />
              ) : (
                <>
                  <div className="plan-options" role="group" aria-label="Premium terms">
                    {premium.map((p) => {
                      const price = p.discounted_price ?? p.price;
                      return (
                        <button key={p.id} type="button" className="plan-option" aria-pressed={choice === p.id} onClick={() => setChoice(p.id)}>
                          <b style={{ fontWeight: 500 }}>{p.duration}</b>
                          <span className="per num">About {rupees(Math.round(p.price / p.months))} a month</span>
                          <span className="price">{rupees(price)}</span>
                          {price !== p.price && <span className="was num">{rupees(p.price)}</span>}
                        </button>
                      );
                    })}
                  </div>
                  {error && <p className="form-error" role="alert">{error}</p>}
                  {note && <p className="form-note" role="status">{note}</p>}
                  <div className="panel-actions">
                    <Button variant="primary" onClick={checkout} disabled={busy || SAMPLE}>{busy ? "Opening…" : `Pay ${rupees(pay)}`}</Button>
                    <span className="muted">{SAMPLE ? "Checkout needs a live server. This is sample data." : "Paid securely with Razorpay."}</span>
                  </div>
                </>
              )}
            </div>
          </section>
        </>
      )}

      <Dialog open={confirmCancel} onClose={() => setConfirmCancel(false)} title="Turn off renewal?" labelledBy="cancel-h">
        <p>Premium stays on until {shortDate(sub?.endDate)}. Nothing is refunded and no days are removed.</p>
        <div className="panel-actions">
          <Button variant="ghost" onClick={() => setConfirmCancel(false)}>Keep renewal</Button>
          <Button variant="danger" onClick={cancel}>Turn off renewal</Button>
        </div>
      </Dialog>
    </>
  );
}
