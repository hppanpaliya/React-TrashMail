import { getBrowserStorage } from "../utils/browserStorage";
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import api from "../api";
import { useAuth } from "./AuthContext";

const mediaQuery = "(prefers-color-scheme: dark)";
const choices = ["system", "light", "dark"];
export const ThemeContext = createContext({ darkMode: true, theme: "system", setTheme: () => {}, setDarkMode: () => {}, toggleDarkMode: () => {} });

function localTheme() {
  try {
    const stored = getBrowserStorage().getItem("darkMode");
    if (stored !== null) return stored === "true" ? "dark" : "light";
  } catch {
    // Storage may be unavailable.
  }
  return "system";
}

export const ThemeProvider = ({ children }) => {
  const { user, token, demo } = useAuth() || {};
  const account = user?._id && token && !demo ? token : null;
  const [deviceTheme, setDeviceTheme] = useState(localTheme);
  const [demoTheme, setDemoTheme] = useState(null);
  const [override, setOverride] = useState(null);
  const [operation, setOperation] = useState(null);
  const pending = useRef(null);
  const [systemDark, setSystemDark] = useState(() => window.matchMedia?.(mediaQuery).matches ?? true);
  const serverTheme = choices.includes(user?.theme) ? user.theme : "system";
  const theme = account ? (override?.account === account ? override.theme : serverTheme) : demo ? (demoTheme ?? deviceTheme) : deviceTheme;
  const darkMode = theme === "system" ? systemDark : theme === "dark";

  useEffect(() => {
    const media = window.matchMedia?.(mediaQuery);
    const refresh = () => setSystemDark(media?.matches ?? true);
    media?.addEventListener?.("change", refresh);
    return () => media?.removeEventListener?.("change", refresh);
  }, []);

  useLayoutEffect(() => {
    document.documentElement.classList.toggle("dark", darkMode);
    document.querySelector('meta[name="theme-color"]')?.setAttribute("content", darkMode ? "#0a0a0a" : "#fafafa");
  }, [darkMode]);

  const setTheme = useCallback(
    async (value) => {
      if (!choices.includes(value)) return;
      if (demo) {
        setDemoTheme(value);
        return;
      }
      if (!account) {
        setDeviceTheme(value);
        try {
          if (value === "system") getBrowserStorage().removeItem("darkMode");
          else getBrowserStorage().setItem("darkMode", String(value === "dark"));
        } catch {
          // The current page can still use the setting.
        }
        return;
      }
      if (pending.current === account) return;
      pending.current = account;
      setOperation({ account, saving: true });
      try {
        await api.put("/api/auth/me/theme", { theme: value }, { headers: { Authorization: "Bearer " + account } });
        if (pending.current !== account) return;
        setOverride({ account, theme: value });
        setOperation(null);
      } catch {
        if (pending.current === account) setOperation({ account, error: "Could not save your theme. Try again." });
      } finally {
        if (pending.current === account) pending.current = null;
      }
    },
    [account, demo]
  );

  const setDarkMode = useCallback((value) => setTheme(value ? "dark" : "light"), [setTheme]);
  const toggleDarkMode = useCallback(() => setDarkMode(!darkMode), [darkMode, setDarkMode]);
  const saving = Boolean(account && operation?.account === account && operation.saving);
  const error = account && operation?.account === account ? operation.error : null;
  const value = useMemo(
    () => ({ darkMode, theme, setTheme, setDarkMode, toggleDarkMode, saving, error }),
    [darkMode, theme, setTheme, setDarkMode, toggleDarkMode, saving, error]
  );
  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
};

export const useTheme = () => useContext(ThemeContext);
