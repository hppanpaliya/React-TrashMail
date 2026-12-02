import { useCallback, useEffect, useState } from "react";
import api, { isCanceled } from "../../api";
import { useAuth } from "../../context/AuthContext";
import Button from "../ui/Button";
import Input from "../ui/Input";

export default function MailboxForwarding({ path }) {
  const demo = useAuth()?.demo;
  const [settings, setSettings] = useState(null);
  const [address, setAddress] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const endpoint = `${path}/forwarding`;

  const refresh = useCallback(
    async (signal) => {
      const { data } = await api.get(endpoint, { signal });
      setSettings(data);
    },
    [endpoint]
  );

  useEffect(() => {
    const controller = new AbortController();
    refresh(controller.signal).catch((err) => {
      if (!isCanceled(err)) setError("Could not load forwarding settings.");
    });
    return () => controller.abort();
  }, [refresh]);

  async function change(action) {
    setBusy(true);
    setError("");
    try {
      if (action === "remove") await api.delete(endpoint);
      else await api.post(`${endpoint}/${action}`, action === "request" ? { address } : { code });
      setCode("");
      if (action !== "request") setAddress("");
      await refresh();
    } catch (err) {
      setError(err.response?.data?.message || "Could not update forwarding.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="mt-4 border-t border-hairline pt-4">
      <h3 className="mb-2 text-sm font-semibold text-ink">Forwarding</h3>
      {settings && !settings.configured && <p className="text-sm text-muted">Forwarding is unavailable on this domain.</p>}
      {settings?.forwarding && (
        <p className="mb-2 break-all text-sm text-muted">
          Forwarding to {settings.forwarding.address}
          {settings.forwarding.lastStatus && ` · Last relay result: ${settings.forwarding.lastStatus}`}
        </p>
      )}
      {settings?.configured && (
        <form
          className="flex flex-wrap gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            void change("request");
          }}
        >
          <Input
            type="email"
            aria-label="Forwarding address"
            placeholder={demo ? "name@sample.example" : "Forwarding address"}
            required
            maxLength={254}
            value={address}
            onChange={(event) => setAddress(event.target.value)}
          />
          <Button type="submit" disabled={busy}>
            {demo ? "Generate sample code" : "Send confirmation code"}
          </Button>
        </form>
      )}
      {settings?.configured && settings.pending && (
        <form
          className="mt-3 flex flex-wrap gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            void change("confirm");
          }}
        >
          <p className="w-full break-all text-sm text-muted">
            {settings.pending.demoCode
              ? <>Sample code for {settings.pending.address} is <code>{settings.pending.demoCode}</code>.</>
              : <>Enter the code sent to {settings.pending.address}.</>}
          </p>
          <Input
            aria-label="Forwarding confirmation code"
            placeholder="Confirmation code"
            required
            minLength={24}
            maxLength={24}
            value={code}
            onChange={(event) => setCode(event.target.value)}
          />
          <Button type="submit" disabled={busy}>
            Confirm forwarding
          </Button>
        </form>
      )}
      {(settings?.forwarding || settings?.pending) && (
        <Button className="mt-3" size="sm" variant="dangerOutline" disabled={busy} onClick={() => void change("remove")}>
          {settings.forwarding ? "Disable forwarding" : "Cancel confirmation"}
        </Button>
      )}
      {error && (
        <p role="alert" className="mt-2 text-sm text-danger">
          {error}
        </p>
      )}
    </section>
  );
}
