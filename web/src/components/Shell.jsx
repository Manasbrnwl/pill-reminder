import { useEffect, useState } from "react";
import { NavLink, useLocation } from "react-router-dom";
import { AnimatePresence, motion } from "motion/react";
import { useAuth } from "../lib/auth";
import { SAMPLE } from "../lib/api";
import { Avatar } from "./ui";
import { BrandMark, CloseIcon, MenuIcon, PeopleIcon, PillIcon, PlanIcon, SettingsIcon, SignOutIcon, TodayIcon } from "./icons";

const NAV = [
  { to: "/today", label: "Today", icon: TodayIcon },
  { to: "/medicines", label: "Medicines", icon: PillIcon },
  { to: "/caregiving", label: "Caregiving", icon: PeopleIcon },
];
const UTIL = [
  { to: "/plan", label: "Plan", icon: PlanIcon },
  { to: "/settings", label: "Settings", icon: SettingsIcon },
];

function Links({ items }) {
  return items.map(({ to, label, icon: Icon }) => (
    <NavLink key={to} to={to}>
      <Icon />
      {label}
    </NavLink>
  ));
}

function Brand() {
  return (
    <NavLink to="/today" className="brand" aria-label="Medicine Reminder, today">
      <BrandMark />
      <span className="brand-name">Medicine Reminder</span>
    </NavLink>
  );
}

function Foot({ user, signOut }) {
  return (
    <div className="sidebar-foot">
      {SAMPLE && <p className="sample-note">Sample data. No server is connected, so nothing you do here is saved.</p>}
      <div className="user-row">
        <Avatar person={user} />
        <div className="who">
          <b>{user?.name}</b>
          <span>{user?.subscription?.status === "Premium" ? "Premium" : user?.subscription?.status === "Free" ? "Free trial" : "Plan expired"}</span>
        </div>
        <button className="btn ghost small" onClick={signOut} aria-label="Sign out" style={{ marginLeft: "auto", padding: "0 8px" }}>
          <SignOutIcon />
        </button>
      </div>
    </div>
  );
}

export default function Shell({ children }) {
  const { user, signOut } = useAuth();
  const [menu, setMenu] = useState(false);
  const location = useLocation();
  useEffect(() => {
    setMenu(false);
    window.scrollTo(0, 0);
  }, [location.pathname]);
  const screen = [...NAV, ...UTIL].find((n) => location.pathname.startsWith(n.to))?.label || "Medicine Reminder";
  const scope = user?.dependents?.length ? `You and ${user.dependents.length === 1 ? user.dependents[0].name.split(" ")[0] : `${user.dependents.length} people`}` : "Just you";

  return (
    <div className="shell">
      <aside className="sidebar" aria-label="Main">
        <Brand />
        <p className="scope">{scope}</p>
        <nav className="nav">
          <Links items={NAV} />
          <span className="nav-label">Account</span>
          <Links items={UTIL} />
        </nav>
        <Foot user={user} signOut={signOut} />
      </aside>

      <header className="phonebar">
        <BrandMark />
        <span className="screen-name">{screen}</span>
        <button className="icon-btn" aria-label="Open menu" aria-expanded={menu} onClick={() => setMenu(true)}>
          <MenuIcon />
        </button>
      </header>

      <AnimatePresence>
        {menu && (
          <motion.div
            className="sheet"
            role="dialog"
            aria-modal="true"
            aria-label="Menu"
            initial={{ opacity: 0, y: -12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
          >
            <div className="sheet-top">
              <Brand />
              <button className="icon-btn" aria-label="Close menu" onClick={() => setMenu(false)}>
                <CloseIcon />
              </button>
            </div>
            <nav className="nav">
              <Links items={NAV} />
              <span className="nav-label">Account</span>
              <Links items={UTIL} />
            </nav>
            <Foot user={user} signOut={signOut} />
          </motion.div>
        )}
      </AnimatePresence>

      <main className="canvas">
        <div className="column">{children}</div>
      </main>
    </div>
  );
}
