import { createContext, useContext, useState } from "react";

const accounts = {
  admin: { _id: "demo-admin", username: "studio-admin", role: "admin" },
  member: { _id: "demo-member", username: "studio-member", role: "user" },
};
const context = createContext(null);
export const useAuth = () => useContext(context);

export function AuthProvider({ children }) {
  const [persona, setPersona] = useState(() => /^#\/(login|signup)(?:$|\?)/.test(window.location.hash) ? "guest" : "admin");
  const [mailListHistory] = useState(() => new Map());
  const changePersona = next => {
    mailListHistory.clear();
    setPersona(next);
    return { success: true };
  };
  const user = accounts[persona] || null;
  const enter = () => changePersona("admin");
  return <context.Provider value={{
    demo: true, persona, changePersona, mailListHistory, user, token: user ? "showcase-only" : null, loading: false,
    login: enter, loginWithPasskey: enter, completeSsoLogin: enter, signup: () => changePersona("member"), logout: () => changePersona("guest"),
  }}>{children}</context.Provider>;
}
