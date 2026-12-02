import { useEffect, useState } from "react";
import { Webhook, Send, Trash2, CheckCircle2, AlertCircle } from "lucide-react";
import Dialog from "../ui/Dialog";
import Input from "../ui/Input";
import Button from "../ui/Button";
import Switch from "../ui/Switch";
import Spinner from "../ui/Spinner";
import api, { isCanceled } from "../../api";
import { useAuth } from "../../context/AuthContext";
import { useSnackbar } from "../../context/SnackbarContext";
import { formatAbsoluteTime } from "../../utils/time";

const EMPTY_FORM = { url: "", secret: "", enabled: true };

// Client-side sanity check only; the backend keeps the real SSRF protection.
// https is required except for localhost (self-host/testing convenience).
const validateWebhookUrl = (raw) => {
  const value = raw.trim();
  if (!value) return "Please enter a webhook URL";
  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    return "Enter a valid URL (e.g. https://example.com/hooks/trashmail)";
  }
  const isLocalhost = parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1";
  if (parsed.protocol !== "https:" && !(parsed.protocol === "http:" && isLocalhost)) {
    return "Webhook URL must use https://";
  }
  return null;
};

// Per-inbox webhook settings. GET 404 means "not configured" → empty form.
const WebhookDialog = ({ open, onClose, emailId }) => {
  const { demo } = useAuth() || {};
  const showSnackbar = useSnackbar();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [replaying, setReplaying] = useState(null);
  const [configured, setConfigured] = useState(false);
  const [form, setForm] = useState(EMPTY_FORM);
  const [hasSecret, setHasSecret] = useState(false);
  const [status, setStatus] = useState(null);
  const [deliveryResult, setDeliveryResult] = useState(null);
  const [unavailable, setUnavailable] = useState(false);
  const endpoint = `/api/webhooks/${encodeURIComponent(emailId)}`;

  useEffect(() => {
    if (!open) return undefined;

    const controller = new AbortController();
    setLoading(true);
    setDeliveryResult(null);
    setUnavailable(false);

    api
      .get(endpoint, { signal: controller.signal })
      .then(({ data }) => {
        const { url, enabled, hasSecret: secretSet } = data || {};
        setConfigured(true);
        setForm({ url: url || "", secret: "", enabled: Boolean(enabled) });
        setHasSecret(Boolean(secretSet));
        setStatus(data);
        setLoading(false);
      })
      .catch((error) => {
        if (isCanceled(error)) return;
        if (error.response?.status === 404) {
          // Not configured yet — start from an empty form.
          setConfigured(false);
          setForm(EMPTY_FORM);
          setHasSecret(false);
          setStatus(null);
        } else {
          setUnavailable(true);
        }
        setLoading(false);
      });

    return () => controller.abort();
  }, [open, endpoint]);

  const handleSave = async () => {
    const url = form.url.trim();
    const urlError = validateWebhookUrl(url);
    if (urlError) {
      showSnackbar(urlError, "warning");
      return;
    }
    setSaving(true);
    try {
      const body = { url, enabled: form.enabled };
      if (form.secret) body.secret = form.secret;
      const { data } = await api.put(endpoint, body);
      setStatus(data);
      setConfigured(true);
      if (form.secret) setHasSecret(true);
      setForm((prev) => ({ ...prev, secret: "" }));
      showSnackbar("Webhook saved", "success");
    } catch (error) {
      console.error("Error saving webhook:", error);
      showSnackbar("Failed to save webhook", "error");
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    setSaving(true);
    try {
      await api.delete(endpoint);
      setConfigured(false);
      setForm(EMPTY_FORM);
      setHasSecret(false);
      setStatus(null);
      setDeliveryResult(null);
      showSnackbar("Webhook removed", "success");
    } catch (error) {
      console.error("Error deleting webhook:", error);
      showSnackbar("Failed to remove webhook", "error");
    } finally {
      setSaving(false);
    }
  };

  const handleTest = async () => {
    setTesting(true);
    setDeliveryResult(null);
    try {
      const response = await api.post(`${endpoint}/test`);
      setDeliveryResult({ kind: "test", ok: response.data?.ok === true });
      await api.get(endpoint).then(({ data }) => setStatus(data)).catch(() => {});
    } catch {
      setDeliveryResult({ kind: "test", ok: false });
    } finally {
      setTesting(false);
    }
  };

  const busy = saving || testing || Boolean(replaying);
  const canReplay = status?.enabled && form.enabled && form.url.trim() === status.url && !form.secret;

  const handleReplay = async (eventId) => {
    setReplaying(eventId);
    setDeliveryResult(null);
    try {
      const { data } = await api.post(`${endpoint}/replay/${eventId}`);
      setDeliveryResult({ kind: "replay", ok: data?.ok === true });
    } catch {
      setDeliveryResult({ kind: "replay", ok: false });
    } finally {
      await api.get(endpoint).then(({ data }) => setStatus(data)).catch(() => {});
      setReplaying(null);
    }
  };

  return (
    <Dialog open={open} onClose={onClose} title="Webhook" maxWidth="max-w-md">
      {loading ? (
        <div className="flex justify-center py-10">
          <Spinner />
        </div>
      ) : unavailable ? (
        <p className="py-4 text-sm text-muted">Webhooks aren&apos;t available on this server yet.</p>
      ) : (
        <div className="flex flex-col gap-4 pt-1">
          <p className="text-[13px] leading-relaxed text-muted">
            {demo ? "Simulate webhook delivery for " : "POST each new email for "}
            <span className="break-all font-medium text-ink">{emailId}</span>{demo ? " in this demo." : " to your endpoint."}
          </p>

          <Input
            label="Webhook URL"
            type="url"
            placeholder="https://example.com/hooks/trashmail"
            icon={Webhook}
            value={form.url}
            onChange={(event) => setForm((prev) => ({ ...prev, url: event.target.value }))}
          />

          <Input
            label={hasSecret ? "Signing secret (set — leave blank to keep)" : "Signing secret (optional)"}
            type="password"
            placeholder={hasSecret ? "••••••••" : "shared secret"}
            autoComplete="off"
            value={form.secret}
            onChange={(event) => setForm((prev) => ({ ...prev, secret: event.target.value }))}
          />

          <Switch checked={form.enabled} onChange={(enabled) => setForm((prev) => ({ ...prev, enabled }))} label="Deliveries enabled" />

          {configured && (
            <div className="rounded-xl border border-hairline bg-raised px-3 py-2.5 text-xs text-muted">
              <p className="font-medium text-ink">Last delivery attempt</p>
              {status?.lastStatus ? (
                <>
                  <p className={`mt-1 font-medium ${status.lastStatus === "success" ? "text-success" : "text-danger"}`}>
                    {status.lastStatus === "success" ? "Delivered" : "Failed"}
                    {status.lastDeliveryKind === "test" && " · Test delivery"}
                    {status.lastDeliveryKind === "replay" && " · Replay"}
                    {status.lastAttempts && ` · ${status.lastAttempts} ${status.lastAttempts === 1 ? "attempt" : "attempts"}`}
                  </p>
                  {(status.deliveryHistory?.length > 1 || status.deliveryHistory?.some((entry) => entry.replayAvailable)) && (
                    <details className="mt-2">
                      <summary className="cursor-pointer rounded focus-ring">Recent deliveries</summary>
                      <ol className="mt-1 divide-y divide-hairline">
                        {status.deliveryHistory.map((entry, index) => (
                          <li key={index} className="py-1.5">
                            <time dateTime={entry.at}>{formatAbsoluteTime(entry.at)}</time>
                            {" · "}{entry.kind === "test" ? "Test" : entry.kind === "replay" ? "Replay" : "Email"} · {entry.status === "success" ? "Delivered" : "Failed"}
                            {" · "}{entry.attempts} {entry.attempts === 1 ? "attempt" : "attempts"}
                            {entry.replayAvailable && (
                              <Button
                                size="sm" className="ml-2 min-h-10" disabled={busy || !canReplay}
                                aria-label={`Replay delivery from ${formatAbsoluteTime(entry.at)}`}
                                onClick={() => handleReplay(entry.eventId)}
                              >
                                {replaying === entry.eventId ? "Replaying…" : "Replay"}
                              </Button>
                            )}
                          </li>
                        ))}
                      </ol>
                    </details>
                  )}
                  {status.lastAttemptAt && (
                    <time className="mt-1 block tabular-nums" dateTime={status.lastAttemptAt}>
                      {formatAbsoluteTime(status.lastAttemptAt)}
                    </time>
                  )}
                </>
              ) : (
                <p className="mt-1">No delivery attempts recorded yet.</p>
              )}
            </div>
          )}

          {deliveryResult && (
            <div
              role="status"
              className={`flex items-start gap-2 rounded-xl border px-3 py-2.5 text-[13px] ${
                deliveryResult.ok ? "border-success/40 bg-success/10 text-success" : "border-danger/40 bg-danger/10 text-danger"
              }`}
            >
              {deliveryResult.ok ? (
                <CheckCircle2 aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0" />
              ) : (
                <AlertCircle aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0" />
              )}
              <span>{deliveryResult.kind === "replay"
                ? (deliveryResult.ok ? "Webhook replay succeeded" : "Webhook replay failed or is unavailable")
                : (deliveryResult.ok ? "Test delivery succeeded" : "Test delivery failed")}</span>
            </div>
          )}

          <div className="mt-1 flex flex-wrap items-center justify-between gap-2">
            {configured ? (
              <Button variant="dangerOutline" size="sm" onClick={handleDelete} disabled={busy}>
                <Trash2 aria-hidden="true" className="h-4 w-4" />
                Remove
              </Button>
            ) : (
              <span />
            )}
            <div className="flex gap-2">
              <Button variant="outline" size="sm" onClick={handleTest} disabled={busy || !configured}>
                <Send aria-hidden="true" className="h-4 w-4" />
                {testing ? "Testing…" : "Send test"}
              </Button>
              <Button variant="primary" size="sm" onClick={handleSave} disabled={busy}>
                {saving ? "Saving…" : "Save"}
              </Button>
            </div>
          </div>
        </div>
      )}
    </Dialog>
  );
};

export default WebhookDialog;
