import { useTheme } from "../../../context/ThemeContext";
import Select from "../../ui/Select";

import { useLocale } from "../../../context/LocaleContext";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Copy } from "lucide-react";
import api, { isCanceled } from "../../../api";
import { useAuth } from "../../../context/AuthContext";
import { useSnackbar } from "../../../context/SnackbarContext";
import { copyText } from "../../../utils/clipboard";
import Button from "../../ui/Button";
import Input from "../../ui/Input";
import EmlPreview from "./EmlPreview";
import MessageRules from "./MessageRules";
import LanguageSelect from "../../common/LanguageSelect";
import Passkeys from "./Passkeys";
import TeamSso from "./TeamSso";
import ImapSettings from "./ImapSettings";

const grantsPath = "/api/integrations/grants";
const cardClass = "glass min-w-0 rounded-3xl p-5 shadow-card sm:p-6";
const errorText = (error, fallback) => error.response?.data?.error || fallback;

const IntegrationGrants = ({ token, demo }) => {
  const { t } = useLocale();
  const [grants, setGrants] = useState(null);
  const [listError, setListError] = useState("");
  const [actionError, setActionError] = useState("");
  const [newKey, setNewKey] = useState(null);
  const [busy, setBusy] = useState(null);
  const showSnackbar = useSnackbar();
  const headers = { Authorization: `Bearer ${token}` };

  useEffect(() => {
    const controller = new AbortController();
    api.get(grantsPath, { headers: { Authorization: `Bearer ${token}` }, signal: controller.signal })
      .then(({ data }) => setGrants(data))
      .catch((error) => {
        if (!isCanceled(error)) setListError(errorText(error, "Could not load connections. Reload this page to try again."));
      });
    return () => controller.abort();
  }, [token]);

  const createKey = async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    setBusy("create");
    setActionError("");
    try {
      const { data } = await api.post(grantsPath, Object.fromEntries(new FormData(form)), { headers });
      const { token: key, ...grant } = data;
      setNewKey({ id: grant.id, key, emailId: grant.emailId });
      setGrants((current) => [grant, ...current]);
      form.reset();
      showSnackbar("API key created.");
    } catch (error) {
      setActionError(errorText(error, "Could not create the API key. Try again."));
    } finally {
      setBusy(null);
    }
  };

  const revoke = async (id) => {
    setBusy(id);
    try {
      await api.delete(`${grantsPath}/${id}`, { headers });
      setGrants((current) => current.filter((grant) => grant.id !== id));
      setNewKey((current) => current?.id === id ? null : current);
      showSnackbar("Access revoked.");
    } catch (error) {
      showSnackbar(errorText(error, "Could not revoke access. Try again."), "error");
    } finally {
      setBusy(null);
    }
  };

  const copyKey = async () => {
    const ok = await copyText(newKey.key);
    showSnackbar(ok ? "API key copied." : "Could not copy the API key.", ok ? "success" : "error");
  };

  return (
    <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,20rem),1fr))] items-start gap-4">
      <section className={cardClass} aria-labelledby="integration-key-heading">
        <h3 id="integration-key-heading" className="font-semibold text-ink">{t("Create an API key")}</h3>
        <p className="mt-1 text-sm text-muted">Give a script read-only access to one inbox for 30 days.</p>
        <form className="mt-4 grid gap-3" onSubmit={createKey}>
          <Input label={t("Inbox address")} type="email" name="emailId" maxLength={254} placeholder={demo ? "studio@demo.example" : "inbox@example.com"} required />
          <Input label={t("Key name")} name="name" maxLength={80} placeholder="Build script" />
          <Button type="submit" variant="primary" className="min-h-11 justify-self-start" disabled={Boolean(busy) || !grants}>
            {t(busy === "create" ? "Creating…" : "Create read-only key")}
          </Button>
        </form>
        {actionError && <p className="mt-3 text-sm text-danger" role="alert">{actionError}</p>}
        {newKey && (
          <div className="mt-4 rounded-xl border border-hairline bg-raised p-3">
            <p className="text-sm text-ink">Copy this key for {newKey.emailId}. It is only shown once.</p>
            <code className="mt-2 block break-all text-sm text-muted">{newKey.key}</code>
            <Button className="mt-3 min-h-11" onClick={copyKey}><Copy aria-hidden="true" className="h-4 w-4" /> {t("Copy API key")}</Button>
          </div>
        )}
      </section>
      <section className={cardClass} aria-labelledby="integration-connections-heading">
        <h3 id="integration-connections-heading" className="font-semibold text-ink">{t("Connections")}</h3>
        {listError && <p className="mt-2 text-sm text-danger" role="alert">{listError}</p>}
        {!grants && !listError && <p className="mt-2 text-sm text-muted" role="status">{t("Loading connections…")}</p>}
        {grants?.length === 0 && <p className="mt-2 text-sm text-muted">{t("No active connections.")}</p>}
        {grants?.length > 0 && (
          <ul className="mt-2 divide-y divide-hairline">
            {grants.map(({ id, kind, name, emailId, expiresAt }) => (
              <li key={id} className="flex flex-wrap items-center justify-between gap-2 py-3">
                <div className="min-w-0 [overflow-wrap:anywhere]">
                  <p className="text-sm font-medium text-ink">{name}</p>
                  <p className="text-sm text-muted">{emailId}</p>
                  <p className="text-xs text-muted">{kind === "rest" ? "API key" : "MCP"} · Expires {new Date(expiresAt).toLocaleDateString()}</p>
                </div>
                <Button
                  className="min-h-11"
                  variant="dangerOutline"
                  aria-label={`Revoke ${name} for ${emailId}`}
                  disabled={Boolean(busy)}
                  onClick={() => revoke(id)}
                >
                  {t(busy === id ? "Revoking…" : "Revoke")}
                </Button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
};

export const SettingsSections = () => {
  const { t } = useLocale();
  const { token, loading, demo } = useAuth();
  const { theme, setTheme, saving: savingTheme, error: themeError } = useTheme();
  const [config, setConfig] = useState(null);
  const [error, setError] = useState("");
  const showSnackbar = useSnackbar();

  useEffect(() => {
    const controller = new AbortController();
    api.get("/api/integrations/config", { signal: controller.signal })
      .then(({ data }) => setConfig(data))
      .catch((error) => {
        if (!isCanceled(error)) setError(errorText(error, "Could not load integration settings. Reload this page to try again."));
      });
    return () => controller.abort();
  }, []);

  const copyEndpoint = async () => {
    const ok = await copyText(config.mcpUrl);
    showSnackbar(ok ? "MCP endpoint copied." : "Could not copy the MCP endpoint.", ok ? "success" : "error");
  };

  return (
    <>
      {!loading && token && (
        <section className={cardClass + " mb-6"} aria-labelledby="appearance-heading">
          <h2 id="appearance-heading" className="font-semibold text-ink">Appearance</h2>
          <Select className="mt-3 w-fit" label="Theme" value={theme} disabled={savingTheme}
            onChange={(event) => void setTheme(event.target.value)}
            options={[{ value: "system", label: "System" }, { value: "light", label: "Light" }, { value: "dark", label: "Dark" }]} />
          {themeError && <p className="mt-2 text-sm text-danger" role="alert">{themeError}</p>}
        </section>
      )}

      <div className="mb-6"><LanguageSelect /></div>
      <section className="grid gap-4" aria-labelledby="integrations-heading">
        <h2 id="integrations-heading" className="text-xl font-semibold text-ink">{t("Integrations")}</h2>
        {error && <p className="text-sm text-danger" role="alert">{error}</p>}
        {!config && !error && <p className="text-sm text-muted" role="status">{t("Loading integration settings…")}</p>}
        {config && !config.mcpUrl && (
          <p className={`${cardClass} text-sm text-muted`}>This React Trash Mail instance has disabled MCP and API access.</p>
        )}
        {config?.imap && !loading && token && <ImapSettings key={token} server={config.imap} />}
        {config?.mcpUrl && (
          <>
            <section className={cardClass} aria-labelledby="mcp-heading">
              <h3 id="mcp-heading" className="font-semibold text-ink">MCP endpoint</h3>
              <p className="mt-1 text-sm text-muted">Add this URL to an MCP client. Sign in when prompted and choose the inbox to share.</p>
              <div className="mt-4 flex flex-wrap items-center gap-2">
                <code className="min-w-0 rounded-xl border border-hairline bg-raised px-3 py-2.5 text-sm text-ink [overflow-wrap:anywhere]">{config.mcpUrl}</code>
                <Button className="min-h-11" onClick={copyEndpoint}><Copy aria-hidden="true" className="h-4 w-4" /> {t("Copy endpoint")}</Button>
              </div>
            </section>
            {!loading && token && <IntegrationGrants key={token} token={token} demo={demo} />}
          </>
        )}
      </section>
      {!loading && token && <MessageRules key={`rules-${token}`} />}
      {!loading && token && <Passkeys key={`passkeys-${token}`} />}
      {!loading && token && <TeamSso key={`sso-${token}`} />}
      {!loading && token && <EmlPreview key={token} />}
    </>
  );
};

const Settings = () => {
  const { t } = useLocale();
  const { token } = useAuth();
  return (
    <div className={`mx-auto w-full max-w-6xl pt-4 sm:pt-10 ${token ? "" : "px-4 sm:px-6"}`}>
      <h1 className="font-display text-3xl font-bold text-ink sm:text-4xl">{t("Settings")}</h1>
      {!token && (
        <p className="mt-2 text-sm text-muted">
          <Link to="/login" state={{ returnTo: "/settings" }} className="rounded font-medium text-accent underline focus-ring">{t("Sign in")}</Link>{" "}{t("to manage connections and message rules, and preview test emails.")}
        </p>
      )}
      <div className="mt-6"><SettingsSections /></div>
    </div>
  );
};

export default Settings;
