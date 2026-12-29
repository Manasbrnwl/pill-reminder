import { createContext, useCallback, useContext, useEffect, useState } from "react";
import { api, getToken, setToken, SAMPLE } from "./api";

const AuthContext = createContext(null);

// With no server configured the app opens on the sample account, so a preview
// link shows the product at once. Signing out stays signed out for this tab.
const SAMPLE_OUT = "mr.sample-signed-out";
if (SAMPLE && !getToken() && !sessionStorage.getItem(SAMPLE_OUT)) setToken("sample");

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [ready, setReady] = useState(!getToken());

  const loadProfile = useCallback(async () => {
    const res = await api.get("/users/profile");
    setUser(res.data);
    return res.data;
  }, []);

  useEffect(() => {
    if (getToken()) {
      loadProfile()
        .catch(() => setToken(null))
        .finally(() => setReady(true));
    }
    const onSignedOut = () => setUser(null);
    window.addEventListener("mr:signed-out", onSignedOut);
    return () => window.removeEventListener("mr:signed-out", onSignedOut);
  }, [loadProfile]);

  // Every sign-in route returns { data: { ...user, token } }.
  const finishSignIn = useCallback(
    async (res) => {
      setToken(res.data.token);
      return loadProfile();
    },
    [loadProfile]
  );

  const signOut = useCallback(async () => {
    try {
      await api.get("/users/logout");
    } catch {
      // The token is dropped locally either way.
    }
    if (SAMPLE) sessionStorage.setItem(SAMPLE_OUT, "1");
    setToken(null);
    setUser(null);
  }, []);

  return (
    <AuthContext.Provider value={{ user, ready, finishSignIn, signOut, reloadProfile: loadProfile }}>
      {children}
    </AuthContext.Provider>
  );
}

export const useAuth = () => useContext(AuthContext);
