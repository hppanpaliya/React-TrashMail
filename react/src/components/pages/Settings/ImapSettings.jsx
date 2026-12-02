import { useEffect, useState } from "react";
import api, { isCanceled } from "../../../api";
import { useSnackbar } from "../../../context/SnackbarContext";
import { copyText } from "../../../utils/clipboard";
import Button from "../../ui/Button";
import Select from "../../ui/Select";

const mailboxesPath = "/api/private-mailboxes";

function Credentials({ address }) {
  const path = `${mailboxesPath}/${encodeURIComponent(address)}/imap`;
  const [credential, setCredential] = useState(undefined);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const notify = useSnackbar();

  useEffect(() => {
    const controller = new AbortController();
    api.get(path, { signal: controller.signal })
      .then(({ data }) => setCredential(data))
      .catch((error) => {
        if (!isCanceled(error)) setError("Could not load the IMAP credential.");
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [path]);

  async function changeCredential(revoke) {
    setBusy(true);
    setError("");
    try {
      if (revoke) {
        await api.delete(path);
        setCredential(null);
        notify("IMAP credential revoked.");
      } else {
        const { data } = await api.put(path);
        setCredential(data);
        notify("IMAP credential created.");
      }
    } catch {
      setError("Could not update the IMAP credential. Try again.");
    } finally {
      setBusy(false);
    }
  }

  async function copyPassword() {
    const copied = await copyText(credential.password);
    notify(copied ? "IMAP password copied." : "Could not copy the IMAP password.", copied ? "success" : "error");
  }

  if (loading) return <p role="status" className="text-sm text-muted">Loading IMAP credential…</p>;
  if (credential === undefined) return <p role="alert" className="text-sm text-danger">{error}</p>;

  return (
    <>
      {credential && (
        <div className="space-y-2 rounded-xl border border-hairline bg-raised p-3 text-sm">
          <p className="break-all">Username <code>{credential.username}</code></p>
          <p>Expires {new Date(credential.expiresAt).toLocaleDateString()}</p>
          {credential.password && (
            <>
              <p>Save this app password. It is shown once.</p>
              <code className="block break-all">{credential.password}</code>
              <Button className="min-h-11" onClick={copyPassword}>Copy IMAP password</Button>
            </>
          )}
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        <Button disabled={busy} onClick={() => changeCredential(false)}>
          {credential ? "Replace IMAP credential" : "Create IMAP credential"}
        </Button>
        {credential && (
          <Button disabled={busy} variant="dangerOutline" onClick={() => changeCredential(true)}>Revoke IMAP credential</Button>
        )}
      </div>
      {error && <p role="alert" className="text-sm text-danger">{error}</p>}
    </>
  );
}

export default function ImapSettings({ server }) {
  const [mailboxes, setMailboxes] = useState(null);
  const [address, setAddress] = useState("");
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    api.get(mailboxesPath, { signal: controller.signal }).then(({ data }) => {
      const owned = data.filter(mailbox => mailbox.role === "owner");
      setMailboxes(owned);
      setAddress(owned[0]?.address ?? "");
    }).catch((error) => {
      if (!isCanceled(error)) setFailed(true);
    });
    return () => controller.abort();
  }, []);

  return (
    <section className="glass grid min-w-0 gap-3 rounded-3xl p-5 shadow-card sm:p-6" aria-labelledby="imap-heading">
      <h3 id="imap-heading" className="font-semibold text-ink">Read-only IMAP</h3>
      <p className="text-sm text-muted">
        Open an owned private mailbox in an IMAP client using TLS. A credential expires within 30 days. Replacing it revokes the previous one.
      </p>
      <p className="break-all text-sm text-muted">Server <code>{server.host}</code> · Port <code>{server.port}</code> · SSL/TLS</p>
      {failed && <p role="alert" className="text-sm text-danger">Could not load your private mailboxes.</p>}
      {!mailboxes && !failed && <p role="status" className="text-sm text-muted">Loading private mailboxes…</p>}
      {mailboxes?.length === 0 && <p className="text-sm text-muted">Create a private mailbox before setting up IMAP.</p>}
      {address && (
        <>
          <Select
            aria-label="IMAP private mailbox"
            value={address}
            onChange={event => setAddress(event.target.value)}
            options={mailboxes.map(mailbox => ({ value: mailbox.address, label: mailbox.address }))}
          />
          <Credentials key={address} address={address} />
        </>
      )}
    </section>
  );
}
