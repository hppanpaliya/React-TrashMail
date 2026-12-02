import { useEffect, useState } from "react";
import api, { isCanceled } from "../../../api";
import Button from "../../ui/Button";
import Input from "../../ui/Input";

const path = "/api/message-rules";
const errorText = (error, fallback) => error.response?.data?.error || fallback;

export default function MessageRules() {
  const [rules, setRules] = useState(null);
  const [preview, setPreview] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    api.get(path, { signal: controller.signal })
      .then(({ data }) => setRules(data))
      .catch((error) => {
        if (!isCanceled(error)) setError(errorText(error, "Could not load message rules."));
      });
    return () => controller.abort();
  }, []);

  async function run(action, fallback) {
    setBusy(true);
    setError("");
    setStatus("");
    try {
      await action();
    } catch (error) {
      setError(errorText(error, fallback));
    } finally {
      setBusy(false);
    }
  }

  function submitRule(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = Object.fromEntries(new FormData(form));
    setPreview(null);
    if (event.nativeEvent.submitter?.value !== "save") {
      return run(async () => {
        const { data } = await api.post(`${path}/preview`, fields);
        setPreview(data);
      }, "Could not test this rule.");
    }
    return run(async () => {
      const { data } = await api.post(path, fields);
      setRules(data);
      setStatus("Rule saved and enabled.");
      form.reset();
    }, "Could not save this rule.");
  }

  function toggle(rule) {
    return run(async () => {
      const { data } = await api.patch(`${path}/${rule._id}`, { enabled: !rule.enabled });
      setRules(data);
      setStatus(rule.enabled ? "Rule disabled." : "Rule enabled.");
    }, "Could not update this rule.");
  }

  function remove(rule) {
    return run(async () => {
      const { data } = await api.delete(`${path}/${rule._id}`);
      setRules(data);
      setStatus("Rule deleted.");
    }, "Could not delete this rule.");
  }

  return (
    <section className="mt-8 grid gap-4" aria-labelledby="message-rules-heading">
      <h2 id="message-rules-heading" className="text-xl font-semibold text-ink">Message rules</h2>
      <div className="glass min-w-0 rounded-3xl p-5 shadow-card sm:p-6">
        <p className="text-sm text-muted">Automatically add a private label to new messages in one inbox. Enter sender text, subject text, or both. When you fill in both fields, both must match. Matching ignores case.</p>
        <form className="mt-4" onSubmit={submitRule} onChange={() => setPreview(null)}>
          <fieldset className="grid min-w-0 gap-3" disabled={busy || !rules}>
            <div className="grid gap-3 sm:grid-cols-2">
              <Input label="Inbox address" type="email" name="emailId" maxLength={254} required />
              <Input label="Label to add" name="label" maxLength={40} required />
              <Input label="Sender contains" name="sender" maxLength={120} />
              <Input label="Subject contains" name="subject" maxLength={120} />
            </div>
            <div className="flex flex-wrap gap-2">
              <Button type="submit" value="preview" className="min-h-11">Test rule</Button>
              <Button type="submit" value="save" variant="primary" className="min-h-11">Save and enable</Button>
            </div>
          </fieldset>
        </form>
        {error && <p className="mt-3 text-sm text-danger" role="alert">{error}</p>}
        {!rules && !error && <p className="mt-3 text-sm text-muted" role="status">Loading rules…</p>}
        {status && <p className="mt-3 text-sm text-muted" role="status">{status}</p>}
        {preview && (
          <div className="mt-4 border-t border-hairline pt-3 text-sm text-muted">
            <p role="status">{preview.matched} of {preview.scanned} recent messages matched.</p>
            {preview.matched > preview.samples.length && <p>Showing the latest {preview.samples.length} matches.</p>}
            <ul className="divide-y divide-hairline">
              {preview.samples.map(({ id, sender, subject }) => (
                <li key={id} className="py-2 [overflow-wrap:anywhere]">
                  <p className="text-ink">{subject || "No subject"}</p>
                  <p>{sender || "Unknown sender"}</p>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
      {rules && (
        <div className="glass min-w-0 rounded-3xl p-5 shadow-card sm:p-6">
          <h3 className="font-semibold text-ink">Saved rules</h3>
          {rules.length === 0 && <p className="mt-2 text-sm text-muted">No rules saved.</p>}
          <ul className="mt-2 divide-y divide-hairline">
            {rules.map((rule) => (
              <li key={rule._id} className="flex flex-wrap items-center justify-between gap-2 py-3">
                <div className="min-w-0 [overflow-wrap:anywhere]">
                  <p className="text-sm font-medium text-ink">{rule.label} · {rule.enabled ? "Enabled" : "Disabled"}</p>
                  <p className="text-sm text-muted">{rule.emailId}</p>
                  {rule.sender && <p className="text-sm text-muted">Sender contains “{rule.sender}”</p>}
                  {rule.subject && <p className="text-sm text-muted">Subject contains “{rule.subject}”</p>}
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button className="min-h-11" disabled={busy} onClick={() => toggle(rule)} aria-label={`${rule.enabled ? "Disable" : "Enable"} ${rule.label} rule for ${rule.emailId}`}>
                    {rule.enabled ? "Disable" : "Enable"}
                  </Button>
                  <Button className="min-h-11" variant="dangerOutline" disabled={busy} onClick={() => remove(rule)} aria-label={`Delete ${rule.label} rule for ${rule.emailId}`}>
                    Delete
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
