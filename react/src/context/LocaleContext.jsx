import { getBrowserStorage } from "../utils/browserStorage";
import { createContext, useContext, useEffect, useMemo, useState } from "react";
import es from "../locales/es";

const languageKey = "uiLanguage";
const supported = ["en", "es"];
const selectLocale = (language = "") => {
  const base = language.toLowerCase().split("-")[0];
  return supported.includes(base) ? base : "en";
};

function translate(locale, message, values) {
  const template = locale === "es" && Object.hasOwn(es, message) ? es[message] : message;
  if (!values) return template;
  return template.replace(/\{(\w+)\}/g, (match, key) => values[key] ?? match);
}

const LocaleContext = createContext({ locale: "en", setLocale: () => {}, t: (message, values) => translate("en", message, values) });

export function LocaleProvider({ children }) {
  const [locale, setLocale] = useState(() => selectLocale(getBrowserStorage().getItem(languageKey) || navigator.language));
  useEffect(() => {
    document.documentElement.lang = locale;
  }, [locale]);

  const value = useMemo(() => ({
    locale,
    setLocale: (next) => {
      if (!supported.includes(next)) return;
      getBrowserStorage().setItem(languageKey, next);
      setLocale(next);
    },
    t: (message, values) => translate(locale, message, values),
  }), [locale]);

  return <LocaleContext.Provider value={value}>{children}</LocaleContext.Provider>;
}

export const useLocale = () => useContext(LocaleContext);
