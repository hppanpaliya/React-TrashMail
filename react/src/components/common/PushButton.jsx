import { useEffect, useState } from "react";
import { Bell, BellRing } from "lucide-react";
import api from "../../api";
import { useSnackbar } from "../../context/SnackbarContext";
import IconButton from "../ui/IconButton";

export default function PushButton({ emailId }) {
  const [status, setStatus] = useState(null);
  const [busy, setBusy] = useState(false);
  const show = useSnackbar();
  const path = "/api/push/" + encodeURIComponent(emailId);
  useEffect(() => {
    let active = true;
    setStatus(null);
    if (!("serviceWorker" in navigator && "PushManager" in window && "Notification" in window)) return;
    (async () => {
      const registration = await navigator.serviceWorker.ready;
      const subscription = await registration.pushManager.getSubscription();
      const { data } = await api.post(path + "/status", { endpoint: subscription?.endpoint });
      if (active && data.publicKey) setStatus({ ...data, registration });
    })().catch(() => {});
    return () => { active = false; };
  }, [path]);

  if (!status) return null;
  const toggle = async () => {
    setBusy(true);
    try {
      if (!status.subscribed && await Notification.requestPermission() !== "granted") {
        show("Allow notifications in your device settings to use inbox alerts", "warning");
        return;
      }
      const manager = status.registration.pushManager;
      let subscription = await manager.getSubscription();
      if (!subscription && !status.subscribed) {
        const key = atob(status.publicKey.replace(/-/g, "+").replace(/_/g, "/"));
        subscription = await manager.subscribe({ userVisibleOnly: true, applicationServerKey: Uint8Array.from(key, c => c.charCodeAt(0)) });
      }
      if (subscription) await api.post(path + (status.subscribed ? "/disable" : "/enable"), subscription.toJSON());
      setStatus(current => current === status ? { ...status, subscribed: !status.subscribed } : current);
      show(status.subscribed ? "Inbox notifications off" : "Inbox notifications on", "success");
    } catch { show("Could not update inbox notifications", "error"); }
    finally { setBusy(false); }
  };
  return <IconButton label={status.subscribed ? "Turn off inbox notifications" : "Notify me for this inbox"} size="sm" disabled={busy} onClick={toggle}>
    {status.subscribed ? <BellRing /> : <Bell />}
  </IconButton>;
}
