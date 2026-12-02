import { useCallback, useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import api, { isCanceled } from "../../api";
import { useAuth } from "../../context/AuthContext";
import { inboxPath } from "../../utils/routes";
import Button from "../ui/Button";
import Dialog from "../ui/Dialog";
import Input from "../ui/Input";
import MailboxForwarding from "./MailboxForwarding";
import Select from "../ui/Select";

const apiPath = "/api/private-mailboxes";
const expirationOptions = [
  { value: "", label: "No mailbox expiration" },
  ...[1, 7, 30, 90].map((days) => ({ value: String(days), label: `${days} day${days === 1 ? "" : "s"}` })),
];
const failure = (error, message) => error.response?.data?.message || message;

export function PrivateMailboxes({ domain }) {
  const navigate = useNavigate();
  const [mailboxes, setMailboxes] = useState(null);
  const [days, setDays] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    api
      .get(apiPath, { signal: controller.signal })
      .then(({ data }) => setMailboxes(data))
      .catch((err) => {
        if (!isCanceled(err)) setError("Could not load private mailboxes.");
      });
    return () => controller.abort();
  }, []);

  async function create(event) {
    event.preventDefault();
    setPending(true);
    setError("");
    try {
      const { data } = await api.post(apiPath, { domain, expiresInDays: days === "" ? null : Number(days) });
      navigate(inboxPath(data.address));
    } catch (err) {
      setError(failure(err, "Could not create a private mailbox."));
    } finally {
      setPending(false);
    }
  }

  return (
    <section className="glass mt-6 rounded-3xl p-5 shadow-card sm:p-6">
      <h2 className="text-base font-semibold text-ink">Private mailboxes</h2>
      <p className="mt-1 text-sm text-muted">Create a new address on the selected domain. You can grant teammates read access from the inbox.</p>
      <form className="mt-3 flex flex-wrap items-center gap-2" onSubmit={create}>
        <Select aria-label="Mailbox expiration" value={days} onChange={(event) => setDays(event.target.value)} options={expirationOptions} />
        <Button type="submit" variant="primary" disabled={pending || !domain}>
          Create private mailbox
        </Button>
      </form>
      {error && (
        <p role="alert" className="mt-2 text-sm text-danger">
          {error}
        </p>
      )}
      {!!mailboxes?.length && (
        <ul className="mt-4 space-y-2 text-sm">
          {mailboxes.map(({ address, role, expiresAt }) => (
            <li key={address}>
              <Link to={inboxPath(address)} className="break-all text-accent hover:underline">
                {address}
              </Link>
              <span className="ml-2 text-muted">
                {role === "owner" ? "Owner" : "Reader"}
                {expiresAt && ` · Expires ${new Date(expiresAt).toLocaleDateString()}`}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function ReaderSettings({ address }) {
  const demo = useAuth()?.demo;
  const path = `${apiPath}/${encodeURIComponent(address)}`;
  const [mailbox, setMailbox] = useState(null);
  const [username, setUsername] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const load = useCallback(
    async (signal) => {
      try {
        const { data } = await api.get(path, { signal });
        setMailbox(data);
      } catch (err) {
        if (!isCanceled(err)) setError(failure(err, "Could not load mailbox settings."));
      }
    },
    [path]
  );

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);

  async function update(id) {
    setPending(true);
    setError("");
    try {
      if (id) await api.delete(`${path}/readers/${id}`);
      else await api.put(`${path}/readers`, { username: username.trim() });
      setUsername("");
      await load();
    } catch (err) {
      setError(failure(err, "Could not update mailbox access."));
    } finally {
      setPending(false);
    }
  }

  return (
    <>
      <p className="mb-3 text-sm text-muted">Readers can view and download mail. Only you can delete mail or grant access.</p>
      {mailbox && (
        <p className="mb-3 text-sm text-muted">
          {mailbox.expiresAt ? `Expires ${new Date(mailbox.expiresAt).toLocaleString()}` : "No mailbox expiration"}
        </p>
      )}
      {mailbox?.role === "owner" && (
        <>
          <form
            className="flex flex-wrap gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              void update();
            }}
          >
            <Input
              aria-label="Reader username"
              placeholder={demo ? "samdemo or alexdemo" : "Username"}
              required
              minLength={3}
              maxLength={30}
              value={username}
              onChange={(event) => setUsername(event.target.value)}
            />
            <Button type="submit" disabled={pending}>
              Add reader
            </Button>
          </form>
          <ul className="mt-2 max-h-60 overflow-auto">
            {mailbox.readers.map(({ id, username }) => (
              <li key={id} className="flex items-center justify-between gap-2 py-1 text-sm">
                <span>{username}</span>
                <Button variant="dangerOutline" size="sm" aria-label={`Remove ${username}`} disabled={pending} onClick={() => void update(id)}>
                  Remove
                </Button>
              </li>
            ))}
          </ul>
          <MailboxForwarding path={path} />
        </>
      )}
      {error && (
        <p role="alert" className="mt-2 text-sm text-danger">
          {error}
        </p>
      )}
    </>
  );
}

export function PrivateMailboxAccess({ address }) {
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);

  return (
    <>
      <Button size="sm" variant="outline" onClick={() => setOpen(true)}>
        Mailbox settings
      </Button>
      <Dialog open={open} onClose={close} title="Manage private mailbox">
        {open && <ReaderSettings address={address} />}
      </Dialog>
    </>
  );
}
