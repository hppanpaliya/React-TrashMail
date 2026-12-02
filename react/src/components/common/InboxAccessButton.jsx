import { useCallback, useEffect, useState } from "react";
import { Rss } from "lucide-react";
import api, { isCanceled, serviceUrl } from "../../api";
import { useAuth } from "../../context/AuthContext";
import { useSnackbar } from "../../context/SnackbarContext";
import { copyText } from "../../utils/clipboard";
import Button from "../ui/Button";
import Dialog from "../ui/Dialog";
import IconButton from "../ui/IconButton";
import Input from "../ui/Input";
import MailQrCode from "./MailQrCode";
import ShareButton from "./ShareButton";

const labels = { pairing: "Pairing code", watch: "Paired watch", rss: "Private RSS feed" };


const InboxAccessDialog = ({ onClose, emailId }) => {
  const showSnackbar = useSnackbar();
  const demo = useAuth()?.demo;
  const [grants, setGrants] = useState(null);
  const [created, setCreated] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const path = `/api/inbox-access/${encodeURIComponent(emailId)}`;

  useEffect(() => {
    const controller = new AbortController();
    api.get(path, { signal: controller.signal }).then(({ data }) => setGrants(data)).catch((err) => {
      if (!isCanceled(err)) setError("Could not load Watch & RSS access.");
    });
    return () => controller.abort();
  }, [path]);

  async function create(kind) {
    setBusy(true);
    setError("");
    try {
      const { data } = await api.post(path, { kind });
      setCreated(data);
      setGrants((current) => [{ id: data.id, expiresAt: data.expiresAt, kind: data.kind }, ...current]);
    } catch {
      setError("Could not create access. Try again.");
    } finally {
      setBusy(false);
    }
  }

  async function revoke(id) {
    setBusy(true);
    setError("");
    try {
      await api.delete(`${path}/${id}`);
      setGrants((current) => current.filter((grant) => grant.id !== id));
      setCreated((current) => current?.id === id ? null : current);
    } catch {
      setError("Could not revoke access. Try again.");
    } finally {
      setBusy(false);
    }
  }

  const secret = created?.code || (created?.feedPath && serviceUrl(created.feedPath));
  const pairingUrl = created?.pairingPath && serviceUrl(created.pairingPath);
  const copy = async (value) => {
    const copied = await copyText(value);
    showSnackbar(copied ? "Copied" : "Could not copy", copied ? "success" : "error");
  };

  return (
    <Dialog open onClose={onClose} title="Watch & RSS access">
      <div className="flex max-h-[65dvh] flex-col gap-4 overflow-y-auto text-sm text-muted">
        <p>Use a pairing code to open this inbox on a watch. Subscribe to a private RSS link to receive new message subjects and senders.</p>

        {error && <p role="alert" className="text-danger">{error}</p>}
        {!grants && !error && <p role="status">Loading access…</p>}
        {grants && (
          <div className="flex flex-wrap gap-2">
            <Button size="sm" disabled={busy} onClick={() => create("pairing")}>Create pairing code</Button>
            <Button size="sm" disabled={busy} onClick={() => create("rss")}>Create private feed</Button>
          </div>
        )}
        {secret && (
          <div className="flex flex-col gap-2 rounded-lg border border-hairline p-3">
            {pairingUrl && <>
              <MailQrCode value={pairingUrl} label="Watch pairing QR code" />
              <a href={pairingUrl} target={demo ? undefined : "_blank"} rel="noreferrer" className="break-all text-accent underline">Open Watch pairing link</a>
            </>}
            <Input label={created.code ? "One-time pairing code" : "Private RSS URL"} readOnly value={secret} onFocus={(event) => event.target.select()} />
            <p>{created.code
              ? demo ? "Open the pairing link in this tab within 10 minutes." : "Open the pairing link or enter the code on your watch within 10 minutes."
              : demo ? "This sample feed contains fixture messages." : "Anyone with this URL can read the feed until it expires or you revoke it."}</p>
            <div className="flex flex-wrap gap-2">
              {pairingUrl && <Button size="sm" onClick={() => copy(pairingUrl)}>Copy pairing link</Button>}
              {pairingUrl && <ShareButton label="Share pairing link" size="sm" data={{ url: pairingUrl }} />}
              {demo && !created.code && <a href={secret} download="sample-feed.xml" className="self-center text-accent underline">Download sample RSS feed</a>}
              <Button size="sm" onClick={() => copy(secret)}>{created.code ? "Copy code" : "Copy RSS URL"}</Button>
            </div>
          </div>
        )}
        {grants?.length > 0 && (
          <ul aria-label="Active Watch and RSS grants" className="divide-y divide-hairline">
            {grants.map((grant) => (
              <li key={grant.id} className="flex items-center justify-between gap-2 py-2">
                <div>
                  <p className="text-ink">{labels[grant.kind]}</p>
                  <time dateTime={grant.expiresAt}>Expires {new Date(grant.expiresAt).toLocaleString()}</time>
                </div>
                <Button size="sm" variant="dangerOutline" disabled={busy} onClick={() => revoke(grant.id)} aria-label={`Revoke ${labels[grant.kind]}`}>Revoke</Button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Dialog>
  );
};

const InboxAccessButton = ({ emailId }) => {
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  return (
    <>
      <IconButton label="Watch & RSS access" size="sm" onClick={() => setOpen(true)}><Rss /></IconButton>
      {open && <InboxAccessDialog emailId={emailId} onClose={close} />}
    </>
  );
};

export default InboxAccessButton;
