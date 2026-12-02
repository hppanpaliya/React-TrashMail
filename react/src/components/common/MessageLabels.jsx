import { useCallback, useState } from "react";
import { Tag, X } from "lucide-react";
import api from "../../api";
import Button from "../ui/Button";
import Dialog from "../ui/Dialog";
import IconButton from "../ui/IconButton";
import Input from "../ui/Input";

const MessageLabels = ({ messageUrl, initialLabels }) => {
  const [labels, setLabels] = useState(initialLabels);
  const [label, setLabel] = useState("");
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const close = useCallback(() => setOpen(false), []);

  const update = async (method, name) => {
    setBusy(true);
    setError("");
    try {
      const { data } = await api.request({ url: `${messageUrl}/labels`, method, data: { label: name } });
      setLabels(data);
      if (method === "post") setLabel("");
    } catch (failure) {
      setError(failure.response?.data?.error || "Could not update message labels. Try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <IconButton label="Message labels" size="sm" className="min-h-10 min-w-10" tone={labels.length ? "accent" : "default"} onClick={() => setOpen(true)}>
        <Tag aria-hidden="true" />
      </IconButton>
      <Dialog open={open} onClose={close} title="Message labels">
        <p className="mb-3 text-sm text-muted">Labels are private to your account.</p>
        <form className="flex items-end gap-2" onSubmit={(event) => {
          event.preventDefault();
          update("post", label);
        }}>
          <Input label="Label name" value={label} onChange={(event) => setLabel(event.target.value)} maxLength={40} required className="min-w-0 flex-1" />
          <Button type="submit" variant="primary" disabled={busy || !label.trim()}>Add label</Button>
        </form>
        {error && <p className="mt-2 text-sm text-danger" role="alert">{error}</p>}
        <p className="mt-3 text-xs text-muted" role="status">{labels.length ? `${labels.length} of 10 labels` : "No labels yet."}</p>
        {labels.length > 0 && (
          <ul className="mt-2 flex flex-wrap gap-2" aria-label="Your labels">
            {labels.map((name) => (
              <li key={name} className="max-w-full">
                <Button aria-label={`Remove label ${name}`} className="h-auto min-h-10 max-w-full py-1" onClick={() => update("delete", name)} disabled={busy}>
                  <span className="min-w-0 break-all">{name}</span><X aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
                </Button>
              </li>
            ))}
          </ul>
        )}
      </Dialog>
    </>
  );
};

export default MessageLabels;
