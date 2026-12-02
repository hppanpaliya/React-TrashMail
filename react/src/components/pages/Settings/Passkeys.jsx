import { useLocale } from "../../../context/LocaleContext";
import { useEffect, useState } from "react";
import api, { isCanceled } from "../../../api";
import { useAuth } from "../../../context/AuthContext";
import { useAuthMethodConfig } from "../../../hooks/useAuthMethodConfig";
import Button from "../../ui/Button";
import Input from "../../ui/Input";

const path = "/api/auth/passkeys";

function PasskeyManager() {
  const { t } = useLocale();
  const { demo } = useAuth() || {};
  const [keys, setKeys] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const supported = demo || Boolean(window.PublicKeyCredential);

  useEffect(() => {
    const controller = new AbortController();
    api.get(path, { signal: controller.signal })
      .then(({ data }) => setKeys(data))
      .catch((failure) => {
        if (!isCanceled(failure)) setError("Could not load your passkeys.");
      });
    return () => controller.abort();
  }, []);

  async function run(action, fallback) {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await action();
    } catch (failure) {
      setError(failure.response?.data?.error || fallback);
    } finally {
      setBusy(false);
    }
  }

  function enroll(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const name = new FormData(form).get("name");
    return run(async () => {
      let enrollment = { name };
      if (!demo) {
        const { data: options } = await api.post(`${path}/enroll/options`);
        const { startRegistration } = await import("@simplewebauthn/browser");
        const response = await startRegistration({ optionsJSON: options });
        enrollment = { name, challenge: options.challenge, response };
      }
      const { data } = await api.post(`${path}/enroll/verify`, enrollment);
      setKeys(data);
      setMessage(demo ? "Sample passkey added." : "Passkey added.");
      form.reset();
    }, "Could not add a passkey. Start again when you are ready.");
  }

  function revoke(key) {
    return run(async () => {
      const { data } = await api.delete(`${path}/${key.id}`);
      setKeys(data);
      setMessage("Passkey revoked.");
    }, "Could not revoke this passkey.");
  }

  return (
    <section className="mt-8 grid gap-4" aria-labelledby="passkey-heading">
      <h2 id="passkey-heading" className="text-xl font-semibold text-ink">{t("Passkeys")}</h2>
      <div className="glass min-w-0 rounded-3xl p-5 shadow-card sm:p-6">
        <p className="text-sm text-muted">Sign in with a device PIN, biometric verification, or security key. You can still sign in using your password.</p>
        {supported ? (
          <form onSubmit={enroll} className="mt-4 grid items-end gap-3 sm:grid-cols-[minmax(0,1fr)_auto]">
            <Input label={t("Passkey name")} name="name" placeholder="Work laptop" maxLength={60} required disabled={busy || !keys} />
            <Button type="submit" variant="primary" disabled={busy || !keys}>{t("Add passkey")}</Button>
          </form>
        ) : <p className="mt-3 text-sm text-muted">Use a browser that supports passkeys to add one.</p>}
        {error && <p role="alert" className="mt-3 text-sm text-danger">{error}</p>}
        {message && <p role="status" className="mt-3 text-sm text-muted">{message}</p>}
        {!keys && !error && <p role="status" className="mt-3 text-sm text-muted">Loading passkeys…</p>}
        {keys?.length === 0 && <p className="mt-3 text-sm text-muted">No passkeys added.</p>}
        {keys?.length > 0 && (
          <ul className="mt-2 divide-y divide-hairline">
            {keys.map((key) => (
              <li key={key.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
                <div className="min-w-0 [overflow-wrap:anywhere]">
                  <p className="text-sm font-medium text-ink">{key.name}</p>
                  <p className="text-xs text-muted">Added {new Date(key.createdAt).toLocaleDateString()}</p>
                </div>
                <Button className="min-h-11" variant="dangerOutline" aria-label={t("Revoke {name}", { name: key.name })} disabled={busy} onClick={() => revoke(key)}>{t("Revoke")}</Button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}

export default function Passkeys() {
  const config = useAuthMethodConfig(`${path}/config`);
  return config?.enabled ? <PasskeyManager /> : null;
}
