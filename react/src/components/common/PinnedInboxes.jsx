import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Pencil, Pin } from "lucide-react";
import api, { isCanceled } from "../../api";
import { useAuth } from "../../context/AuthContext";
import { inboxPath } from "../../utils/routes";
import Button from "../ui/Button";
import Dialog from "../ui/Dialog";
import IconButton from "../ui/IconButton";
import Input from "../ui/Input";

const path = "/api/pinned-inboxes";

const PinnedInboxes = ({ address }) => {
  const { token } = useAuth();
  const [pins, setPins] = useState(null);
  const [listError, setListError] = useState(null);
  const [editing, setEditing] = useState(null);
  const [name, setName] = useState("");
  const [saveError, setSaveError] = useState(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!token) return undefined;

    const controller = new AbortController();
    api.get(path, { signal: controller.signal })
      .then(({ data }) => setPins(data))
      .catch((error) => {
        if (!isCanceled(error)) {
          setPins([]);
          setListError("Could not load pinned inboxes.");
        }
      });
    return () => controller.abort();
  }, [token]);

  const startEditing = (pin) => {
    setEditing(pin);
    setName(pin.name || "");
    setSaveError(null);
  };

  const close = useCallback(() => {
    if (!saving) setEditing(null);
  }, [saving]);

  const updatePin = async (remove = false) => {
    if (saving) return;
    setSaving(true);
    setSaveError(null);
    const url = `${path}/${encodeURIComponent(editing.address)}`;
    try {
      const { data } = remove ? await api.delete(url) : await api.put(url, { name });
      setPins(data);
      setListError(null);
      setEditing(null);
    } catch (error) {
      setSaveError(error.response?.data?.error || "Could not update this pin.");
    } finally {
      setSaving(false);
    }
  };

  const currentPin = pins?.find((pin) => pin.address === address);
  const editingExisting = pins?.some((pin) => pin.address === editing?.address);

  return (
    <section className="mt-8" aria-labelledby="pinned-inboxes">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="pinned-inboxes" className="flex items-center gap-1.5 text-sm font-semibold text-ink">
          <Pin aria-hidden="true" className="h-4 w-4" />
          Pinned inboxes
        </h2>
        <Button size="sm" className="min-h-11" disabled={!address || !pins} onClick={() => startEditing(currentPin || { address })}>
          {currentPin ? "Edit current pin" : "Pin this address"}
        </Button>
      </div>
      {listError && <p className="mt-2 text-sm text-danger" role="status">{listError}</p>}
      {pins?.length > 0 && (
        <ul className="glass mt-2 rounded-xl">
          {pins.map((pin) => (
            <li key={pin.address} className="flex min-w-0 items-center gap-1 border-b border-hairline pr-2 last:border-0">
              <Link
                to={inboxPath(pin.address)}
                className="flex min-h-12 min-w-0 flex-1 flex-col justify-center rounded-lg px-3 py-2 text-sm text-ink hover:bg-raised focus-ring"
              >
                {pin.name && <span className="break-words font-semibold">{pin.name}</span>}
                <span className={`break-all ${pin.name ? "text-xs text-muted" : "font-medium"}`}>{pin.address}</span>
              </Link>
              <IconButton label={`Edit pin for ${pin.address}`} onClick={() => startEditing(pin)}>
                <Pencil />
              </IconButton>
            </li>
          ))}
        </ul>
      )}

      <Dialog open={Boolean(editing)} onClose={close} title={editingExisting ? "Edit pinned inbox" : "Pin inbox"}>
        <form onSubmit={(event) => {
          event.preventDefault();
          updatePin();
        }}>
          <p className="mb-3 break-all text-sm text-muted">{editing?.address}</p>
          <Input label="Name (optional)" value={name} onChange={(event) => setName(event.target.value)} maxLength={60} />
          {saveError && <p role="alert" className="mt-2 text-sm text-danger">{saveError}</p>}
          <div className="mt-4 flex flex-wrap items-center gap-2">
            {editingExisting && (
              <Button variant="dangerOutline" disabled={saving} onClick={() => updatePin(true)}>
                Unpin
              </Button>
            )}
            <Button type="submit" variant="primary" disabled={saving} className="ml-auto">
              {editingExisting ? "Save name" : "Pin inbox"}
            </Button>
          </div>
        </form>
      </Dialog>
    </section>
  );
};

export default PinnedInboxes;
