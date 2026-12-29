import { StrictMode, lazy, Suspense } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { MotionConfig } from "motion/react";
import "./styles.css";
import { AuthProvider, useAuth } from "./lib/auth";
import Shell from "./components/Shell";
import SignIn from "./pages/SignIn";
import Today from "./pages/Today";

const Medicines = lazy(() => import("./pages/Medicines"));
const NewReminder = lazy(() => import("./pages/NewReminder"));
const Caregiving = lazy(() => import("./pages/Caregiving"));
const Plan = lazy(() => import("./pages/Plan"));
const Settings = lazy(() => import("./pages/Settings"));

function Private({ children }) {
  const { user, ready } = useAuth();
  if (!ready) return null;
  if (!user) return <Navigate to="/signin" replace />;
  return (
    <Shell>
      <Suspense fallback={null}>{children}</Suspense>
    </Shell>
  );
}

function Public({ children }) {
  const { user, ready } = useAuth();
  if (!ready) return null;
  return user ? <Navigate to="/today" replace /> : children;
}

createRoot(document.getElementById("root")).render(
  <StrictMode>
    <MotionConfig reducedMotion="user">
      <AuthProvider>
        <BrowserRouter>
          <Routes>
            <Route path="/signin" element={<Public><SignIn mode="signin" /></Public>} />
            <Route path="/register" element={<Public><SignIn mode="register" /></Public>} />
            <Route path="/today" element={<Private><Today /></Private>} />
            <Route path="/medicines" element={<Private><Medicines /></Private>} />
            <Route path="/reminders/new" element={<Private><NewReminder /></Private>} />
            <Route path="/caregiving" element={<Private><Caregiving /></Private>} />
            <Route path="/plan" element={<Private><Plan /></Private>} />
            <Route path="/settings" element={<Private><Settings /></Private>} />
            <Route path="*" element={<Navigate to="/today" replace />} />
          </Routes>
        </BrowserRouter>
      </AuthProvider>
    </MotionConfig>
  </StrictMode>
);
