import { useCallback, useState } from "react";
import api from "../../api";
import Button from "../ui/Button";
import Dialog from "../ui/Dialog";
import { useSnackbar } from "../../context/SnackbarContext";
import { useAuth } from "../../context/AuthContext";

export default function ReplyToSender({ messageUrl, recipient, onResult }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const showSnackbar = useSnackbar();
  const demo = useAuth()?.demo;
  const close = useCallback(() => setOpen(false), []);

  async function send(event) {
    event.preventDefault();
    if (!text.trim() || busy) return;
    setBusy(true);
    setError("");
    try {
      await api.post(`${messageUrl}/reply`, { text });
      onResult("accepted");
      showSnackbar(demo ? "Sample reply recorded." : "Relay accepted the reply.", "success");
    } catch (err) {
      const message = err.response?.data?.message || "Could not confirm the reply. Check its status before trying again.";
      if ([409, 502].includes(err.response?.status)) {
        onResult("unconfirmed");
        showSnackbar(message, "error");
      } else {
        setError(message);
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Button size="sm" variant="outline" onClick={() => setOpen(true)}>
        Reply
      </Button>
      <Dialog open={open} onClose={close} title="Reply to sender">
        <form className="mt-3 space-y-3" onSubmit={send}>
          <p className="break-all text-sm text-muted">{demo ? "Simulate a reply to" : "Send a reply to"} {recipient}.</p>
          <label className="block text-sm text-ink">
            Reply message
            <textarea
              className="mt-1 w-full rounded-xl border border-hairline bg-raised p-2 focus-ring"
              rows={5}
              value={text}
              onChange={(event) => setText(event.target.value)}
              maxLength={4000}
              required
            />
          </label>
          {error && (
            <p role="alert" className="text-sm text-danger">
              {error}
            </p>
          )}
          <Button type="submit" variant="primary" disabled={busy || !text.trim()}>
            {busy ? "Sending…" : "Send reply"}
          </Button>
        </form>
      </Dialog>
    </>
  );
}
