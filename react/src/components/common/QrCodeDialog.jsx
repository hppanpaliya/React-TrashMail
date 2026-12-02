import { lazy, Suspense, useEffect, useState } from "react";
import Dialog from "../ui/Dialog";
import Switch from "../ui/Switch";
import { watchPath } from "../../utils/routes";

const QRCodeSVG = lazy(() => import("qrcode.react").then(module => ({ default: module.QRCodeSVG })));

// QR code for an email address, scannable on a phone.
// Optionally encodes the /watch/:emailId URL instead — handy for opening
// the ultra-compact watch view on a wearable or another device.
const QrCodeDialog = ({ open, onClose, value, title = "Scan email address" }) => {
  const [watchMode, setWatchMode] = useState(false);

  // Reset the toggle whenever the dialog opens or the target value changes,
  // so a mode chosen for one email never leaks to the next.
  useEffect(() => {
    setWatchMode(false);
  }, [open, value]);

  const isAddress = typeof value === "string" && value.includes("@");
  const showWatchMode = watchMode && isAddress;
  const encoded = showWatchMode ? `${window.location.origin}${watchPath(value)}` : value || "";

  return (
    <Dialog open={open} onClose={onClose} title={showWatchMode ? "Scan to open watch view" : title} maxWidth="max-w-xs">
      <div className="flex flex-col items-center gap-4 pt-1">
        <div className="rounded-2xl bg-white p-3 leading-none shadow-card">
          <Suspense fallback={<div className="h-52 w-52" role="status" aria-label="Loading QR code" />}>
            <QRCodeSVG value={encoded} size={208} bgColor="#ffffff" fgColor="#000000" marginSize={1} />
          </Suspense>
        </div>
        <p className="max-w-full break-all text-center text-xs text-muted">{encoded}</p>
        {isAddress && (
          <Switch checked={watchMode} onChange={setWatchMode} label={<span className="text-[13px] text-muted">Encode watch view link</span>} />
        )}
      </div>
    </Dialog>
  );
};

export default QrCodeDialog;
