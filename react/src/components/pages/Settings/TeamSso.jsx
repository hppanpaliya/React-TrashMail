import { useEffect, useState } from "react";
import api, { isCanceled } from "../../../api";
import { useAuth } from "../../../context/AuthContext";
import { useAuthMethodConfig } from "../../../hooks/useAuthMethodConfig";
import Button from "../../ui/Button";

const path = "/api/auth/sso";

function TeamSsoManager() {
  const { demo } = useAuth() || {};
  const [identity, setIdentity] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    api.get(`${path}/link`, { signal: controller.signal })
      .then(({ data }) => setIdentity(data))
      .catch((failure) => {
        if (!isCanceled(failure)) setError("Could not load your team SSO settings.");
      });
    return () => controller.abort();
  }, []);

  async function changeLink() {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      if (identity.linked || identity.stale) {
        const { data } = await api.delete(`${path}/link`);
        setIdentity(data);
        setNotice("Team account unlinked.");
      } else {
        const { data } = await api.post(`${path}/link/start`);
        if (demo) {
          setIdentity(data);
          setNotice("Sample team account linked.");
        } else {
          window.location.assign(data.redirectUrl);
        }
      }
    } catch (failure) {
      setError(failure.response?.data?.error || "Could not update your team account link.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="mt-8 grid gap-4" aria-labelledby="team-sso-heading">
      <h2 id="team-sso-heading" className="text-xl font-semibold text-ink">Team SSO</h2>
      <div className="glass min-w-0 rounded-3xl p-5 shadow-card sm:p-6">
        <p className="text-sm text-muted">Link your team account to sign in with your team’s identity provider. Your React Trash Mail password remains available for recovery.</p>
        {identity?.linked && <p className="mt-3 text-sm text-ink">Team account linked {new Date(identity.linkedAt).toLocaleDateString()}.</p>}
        {identity?.stale && <p className="mt-3 text-sm text-muted">Your server’s SSO configuration changed. Unlink your team account to link it again.</p>}
        {identity && (
          <Button className="mt-3 min-h-11" disabled={busy} onClick={changeLink}>
            {identity.linked || identity.stale ? "Unlink team account" : "Link team account"}
          </Button>
        )}
        {error && <p role="alert" className="mt-3 text-sm text-danger">{error}</p>}
        {notice && <p role="status" className="mt-3 text-sm text-muted">{notice}</p>}
        {!identity && !error && <p role="status" className="mt-3 text-sm text-muted">Loading team SSO…</p>}
      </div>
    </section>
  );
}

export default function TeamSso() {
  const config = useAuthMethodConfig(`${path}/config`);
  return config?.enabled ? <TeamSsoManager /> : null;
}
