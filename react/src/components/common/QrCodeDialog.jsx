import { useState } from "react";
import api, { serviceUrl } from "../../api";
import { useAuth } from "../../context/AuthContext";
import { useSnackbar } from "../../context/SnackbarContext";
import { copyText } from "../../utils/clipboard";
import Button from "../ui/Button";
import Dialog from "../ui/Dialog";
import Switch from "../ui/Switch";
import MailQrCode from "./MailQrCode";
import ShareButton from "./ShareButton";

function OpenQrCodeDialog({ onClose, value, title }) {
  const [watchMode, setWatchMode] = useState(false);
  const [pairing, setPairing] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const showSnackbar = useSnackbar();
  const demo = useAuth()?.demo;

  const createPairing = async () => {
    if (busy) return;
    setBusy(true);
    setError(false);
    setPairing(null);
    try {
      const { data } = await api.post("/api/inbox-access/" + encodeURIComponent(value), { kind: "pairing" });
      setPairing({ url: serviceUrl(data.pairingPath), expiresAt: data.expiresAt });
    } catch { setError(true); }
    finally { setBusy(false); }
  };

  const toggle = (on) => {
    setWatchMode(on);
    if (on && (!pairing || Date.parse(pairing.expiresAt) <= Date.now())) createPairing();
  };

  const encoded = watchMode ? pairing?.url : value;
  return (
    <Dialog open onClose={onClose} title={watchMode ? "Pair a watch" : title} maxWidth="max-w-xs">
      <div className="flex flex-col items-center gap-4 pt-1">
        {encoded && <MailQrCode value={encoded} label={watchMode ? "Watch pairing QR code" : "Email address QR code"} />}
        {watchMode ? (
          <>
            {busy && <p role="status">Creating pairing link…</p>}
            {error && <p role="alert">Could not create a pairing link.</p>}
            {pairing && <>
              <a href={pairing.url} rel="noreferrer" target={demo ? undefined : "_blank"} className="break-all text-xs text-accent underline">{pairing.url}</a>
              <p className="text-center text-xs text-muted">{demo ? "Open this link in this tab" : "Scan or open this link"} and tap Pair watch. One use, valid until {new Date(pairing.expiresAt).toLocaleTimeString()}.</p>
              <div className="flex flex-wrap items-center justify-center gap-2">
                <Button size="sm" onClick={async () => {
                  const copied = await copyText(pairing.url);
                  showSnackbar(copied ? "Pairing link copied" : "Could not copy link", copied ? "success" : "error");
                }}>Copy pairing link</Button>
                <ShareButton label="Share pairing link" size="sm" data={{ url: pairing.url }} />
              </div>
            </>}
            {(error || pairing) && <Button variant="ghost" size="sm" onClick={createPairing}>Create another link</Button>}
          </>
        ) : <p className="max-w-full break-all text-center text-xs text-muted">{value}</p>}
        {value?.includes("@") && <Switch checked={watchMode} onChange={toggle} label="Include Watch pairing link" />}
      </div>
    </Dialog>
  );
}

export default function QrCodeDialog({ open, value, title = "Scan email address", onClose }) {
  return open ? <OpenQrCodeDialog key={value} value={value} title={title} onClose={onClose} /> : null;
}
