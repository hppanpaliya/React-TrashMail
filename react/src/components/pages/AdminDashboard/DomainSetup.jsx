import { useEffect, useState } from "react";
import api from "../../../api";
import Button from "../../ui/Button";
import Select from "../../ui/Select";

const mxStatus = {
  found: "MX records found by this installation’s DNS resolver.",
  empty: "The resolver found no MX records for this domain.",
  "not-found": "The resolver could not find this domain in DNS. Check its spelling and delegation.",
  "null-mx": "This domain publishes a null MX record and declares that it accepts no email.",
};

export default function DomainSetup() {
  const [settings, setSettings] = useState(null);
  const [domain, setDomain] = useState("");
  const [result, setResult] = useState(null);
  const [loading, setLoading] = useState(true);
  const [checking, setChecking] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    api
      .get("/api/admin/settings/domains", { signal: controller.signal })
      .then(({ data }) => {
        setSettings(data);
        setDomain(data.domains[0] ?? "");
      })
      .catch(() => {})
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, []);

  const checkMx = async () => {
    setChecking(true);
    setResult(null);
    try {
      const { data } = await api.get(`/api/admin/settings/domains/${encodeURIComponent(domain)}/mx`);
      setResult({ message: mxStatus[data.status], records: data.records });
    } catch (error) {
      setResult({ message: error.response?.data?.message || "Could not check MX records. Try again shortly." });
    } finally {
      setChecking(false);
    }
  };

  return (
    <section className="glass max-w-xl rounded-2xl p-5" aria-labelledby="domain-setup-heading">
      <h2 id="domain-setup-heading" className="text-sm font-semibold text-ink">
        Mail Domain Setup
      </h2>
      {loading && (
        <p className="mt-2 text-sm text-muted" role="status">
          Loading configured domains…
        </p>
      )}
      {!loading && !settings && (
        <p className="mt-2 text-sm text-muted" role="status">
          Could not load configured domains.
        </p>
      )}
      {settings && !domain && (
        <p className="mt-2 text-sm text-muted">
          Set <code>ALLOWED_DOMAINS</code> on the mail server and restart it to check a domain here.
        </p>
      )}
      {settings && domain && (
        <>
          <div className="mt-4 flex flex-wrap items-end gap-2">
            <Select
              label="Configured domain"
              value={domain}
              onChange={(event) => {
                setDomain(event.target.value);
                setResult(null);
              }}
              options={settings.domains.map((name) => ({ value: name, label: name }))}
              disabled={checking}
              className="min-w-0 flex-1"
            />
            <Button onClick={checkMx} disabled={checking}>
              {checking ? "Looking up MX…" : "Check MX"}
            </Button>
          </div>
          <ol className="mt-4 list-decimal space-y-2 pl-5 text-sm text-muted">
            <li>
              In your DNS provider, add an MX record for <strong className="break-all text-ink">{domain}</strong> pointing to your public SMTP
              hostname. Use priority 10 for a single server.
            </li>
            <li>
              Give the SMTP hostname an A or AAAA record. Route public TCP port 25 to the JSMails receiver, which listens on port {settings.smtpPort}{" "}
              on this installation.
            </li>
            <li>Send a message from an external mailbox and confirm that it arrives in JSMails.</li>
          </ol>
          <p className="mt-3 text-xs text-faint">
            The MX lookup shows DNS records only. Confirm domain control with your DNS provider and verify delivery with a test message.
          </p>
          <div role="status" className="mt-3 text-sm text-muted">
            {checking && <p>Checking MX records for {domain}…</p>}
            {result && (
              <>
                <p>{result.message}</p>
                {result.records?.length > 0 && (
                  <ul className="mt-2 list-disc space-y-1 pl-5 font-mono text-ink">
                    {result.records.map(({ exchange, priority }, index) => (
                      <li className="break-all" key={index}>
                        {exchange} (priority {priority})
                      </li>
                    ))}
                  </ul>
                )}
              </>
            )}
          </div>
        </>
      )}
    </section>
  );
}
