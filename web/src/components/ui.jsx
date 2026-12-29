import { useEffect, useRef } from "react";
import { AnimatePresence, motion } from "motion/react";
import { AlertIcon } from "./icons";

// Motion here is feedback only: a press, a dialog opening, a row changing.
export const press = { whileTap: { scale: 0.97 }, transition: { type: "spring", stiffness: 600, damping: 30 } };

export function Button({ variant = "secondary", size, block, className = "", children, ...props }) {
  const cls = ["btn", variant, size, block && "block", className].filter(Boolean).join(" ");
  return (
    <motion.button className={cls} {...(props.disabled ? {} : press)} {...props}>
      {children}
    </motion.button>
  );
}

// A person's stable tint, from their id. Identity, not data: stays pale.
const TINTS = [
  ["#e3efed", "#0d3f3a"],
  ["#f3e7d8", "#5a3a12"],
  ["#e4e8f3", "#26355c"],
  ["#efe4ee", "#562a4f"],
];
export function Avatar({ person, size = 30 }) {
  const name = person?.name || "?";
  const key = String(person?._id || name);
  const [bg, ink] = TINTS[[...key].reduce((a, c) => a + c.charCodeAt(0), 0) % TINTS.length];
  const initials = name.split(/\s+/).map((w) => w[0]).slice(0, 2).join("").toUpperCase();
  return (
    <span className="avatar" style={{ background: bg, color: ink, width: size, height: size }} aria-hidden="true">
      {initials}
    </span>
  );
}

export function ErrorBox({ error, onRetry, what = "this" }) {
  return (
    <div className="error-box" role="alert">
      <AlertIcon />
      <span>
        Couldn't load {what}. {error?.message}
      </span>
      {onRetry && (
        <button className="text-btn" onClick={onRetry}>
          Retry
        </button>
      )}
    </div>
  );
}

export function Empty({ children, action }) {
  return (
    <div className="empty">
      <span>{children}</span>
      {action}
    </div>
  );
}

export function Skeleton({ w = 80, h = 14 }) {
  return <span className="skeleton" style={{ width: w, height: h }} />;
}

export function Dialog({ open, onClose, title, children, labelledBy = "dialog-title" }) {
  const ref = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const previous = document.activeElement;
    ref.current?.querySelector("input, select, textarea, button")?.focus();
    const onKey = (e) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      previous?.focus?.();
    };
  }, [open, onClose]);

  return (
    <AnimatePresence>
      {open && (
        <>
          <motion.div className="scrim" onClick={onClose} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.16 }} />
          <motion.div
            ref={ref}
            className="dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby={labelledBy}
            initial={{ opacity: 0, y: 8, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 4, scale: 0.98 }}
            transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
          >
            <h2 id={labelledBy}>{title}</h2>
            {children}
          </motion.div>
        </>
      )}
    </AnimatePresence>
  );
}

export function Toast({ message }) {
  return (
    <AnimatePresence>
      {message && (
        <motion.div
          key={message}
          className="toast"
          role="status"
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: 6 }}
          transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
        >
          {message}
        </motion.div>
      )}
    </AnimatePresence>
  );
}

export function Toggle({ checked, onChange, label }) {
  return (
    <button type="button" role="switch" aria-checked={checked} aria-label={label} className="toggle" onClick={() => onChange(!checked)}>
      <motion.span className="knob" animate={{ x: checked ? 14 : 0 }} transition={{ type: "spring", stiffness: 700, damping: 35 }} />
    </button>
  );
}

export function Segmented({ options, value, onChange, label, id }) {
  return (
    <div className="segmented" role="group" aria-label={label}>
      {options.map((o) => (
        <button key={o.value} type="button" aria-pressed={value === o.value} onClick={() => onChange(o.value)}>
          {value === o.value && <motion.span layoutId={`seg-${id}`} className="seg-bg" transition={{ type: "spring", stiffness: 500, damping: 38 }} />}
          {o.icon}
          <span>{o.label}</span>
        </button>
      ))}
    </div>
  );
}

export const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
export const rupees = (n) =>
  `₹${Number(n).toLocaleString("en-IN", { minimumFractionDigits: Number.isInteger(n) ? 0 : 2, maximumFractionDigits: 2 })}`;
