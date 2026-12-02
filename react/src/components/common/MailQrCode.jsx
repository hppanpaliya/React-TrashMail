import { lazy, Suspense } from "react";

const QRCodeSVG = lazy(() => import("qrcode.react").then(module => ({ default: module.QRCodeSVG })));

export default function MailQrCode({ value, label }) {
  return (
    <div className="mx-auto w-fit max-w-full rounded-2xl bg-white p-3 leading-none shadow-card">
      <Suspense fallback={<div className="h-52 w-52" role="status" aria-label="Loading QR code" />}>
        <QRCodeSVG value={value} size={208} bgColor="#ffffff" fgColor="#000000" marginSize={4} role="img" aria-label={label} className="h-auto max-w-full" />
      </Suspense>
    </div>
  );
}
