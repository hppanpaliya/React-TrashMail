import { useEffect, useState } from "react";
import api from "../../../api";
import Button from "../../ui/Button";

export default function DomainVerification({ domain }) {
  const endpoint = `/api/admin/settings/domains/${encodeURIComponent(domain)}/verification`;
  const [challenge, setChallenge] = useState();
  const [pending, setPending] = useState("load");
  const [message, setMessage] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    api
      .get(endpoint, { signal: controller.signal })
      .then(({ data }) => setChallenge(data.challenge))
      .catch(() => {
        if (!controller.signal.aborted) setMessage("Could not load the TXT challenge. Reload this page to try again.");
      })
      .finally(() => {
        if (!controller.signal.aborted) setPending(null);
      });
    return () => controller.abort();
  }, [endpoint]);

  const submit = async (action) => {
    setPending(action);
    setMessage("");
    try {
      const { data } = await api.post(`${endpoint}/${action}`);
      setChallenge(data.challenge);
      if (action === "check") {
        setMessage(data.matched ? "The DNS resolver found the expected TXT value." : "The DNS resolver did not find a matching TXT value.");
      }
    } catch (error) {
      setMessage(error.response?.data?.message || "Could not complete the TXT request. Try again shortly.");
    } finally {
      setPending(null);
    }
  };

  return (
    <section className="mt-5 border-t border-hairline pt-4">
      <h3 className="text-sm font-semibold text-ink">Verify DNS control</h3>
      <p className="mt-1 text-sm text-muted">
        Publish an optional TXT challenge to record when this installation’s DNS resolver could see it. Mail access is governed by the installation’s
        configured domains and account permissions.
      </p>
      {challenge && (
        <>
          <dl className="mt-3 grid gap-1 text-sm text-muted">
            <dt className="font-medium text-ink">TXT record name</dt>
            <dd className="break-all font-mono">{challenge.host}</dd>
            <dt className="mt-1 font-medium text-ink">TXT value</dt>
            <dd className="break-all font-mono">{challenge.value}</dd>
          </dl>
          <p className="mt-2 text-xs text-faint">
            {challenge.verifiedAt ? (
              <>
                Last verified <time dateTime={challenge.verifiedAt}>{new Date(challenge.verifiedAt).toLocaleString()}</time>
              </>
            ) : (
              "Awaiting a matching DNS record."
            )}
          </p>
        </>
      )}
      <div className="mt-3 flex flex-wrap gap-2">
        {challenge && (
          <Button disabled={Boolean(pending)} onClick={() => submit("check")}>
            {pending === "check" ? "Checking TXT…" : "Verify TXT"}
          </Button>
        )}
        <Button disabled={challenge === undefined || Boolean(pending)} onClick={() => submit("challenge")}>
          {pending === "challenge" ? "Generating…" : challenge ? "Rotate TXT challenge" : "Generate TXT challenge"}
        </Button>
      </div>
      <p role="status" className="mt-2 text-sm text-muted">
        {pending === "load" ? "Loading TXT verification…" : message}
      </p>
    </section>
  );
}
