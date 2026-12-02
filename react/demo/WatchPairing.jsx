import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import api, { isCanceled } from "./api";
import Button from "../src/components/ui/Button";
import { watchPath } from "../src/utils/routes";

export default function WatchPairing() {
  const { code } = useParams();
  const navigate = useNavigate();
  const resource = `/api/demo-watch-pair/${encodeURIComponent(code)}`;
  const [address, setAddress] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    api.get(resource, { signal: controller.signal }).then(({ data }) => setAddress(data.address)).catch(err => {
      if (!isCanceled(err)) setError("This sample pairing code is unavailable.");
    });
    return () => controller.abort();
  }, [resource]);

  async function pair() {
    setBusy(true);
    try {
      const { data } = await api.post(resource);
      navigate(watchPath(data.address), { replace: true });
    } catch {
      setError("This sample pairing code is unavailable.");
      setBusy(false);
    }
  }

  return (
    <main className="dark min-h-dvh bg-base p-4 text-ink">
      <h1 className="font-semibold">Pair a watch</h1>
      {error ? <p role="alert" className="mt-2 text-sm text-danger">{error}</p> : address ? (
        <>
          <p className="my-3 break-all text-sm">Open {address} in the sample Watch reader.</p>
          <Button variant="primary" disabled={busy} onClick={pair}>Pair watch</Button>
        </>
      ) : <p role="status" className="mt-2 text-sm text-muted">Checking sample code…</p>}
      <Link to="/watch" className="mt-3 block w-fit text-sm text-accent underline">Watch inboxes</Link>
    </main>
  );
}
