import { getBrowserStorage } from "../../utils/browserStorage";
import { useEffect, useState } from "react";
import Button from "../ui/Button";
import Input from "../ui/Input";

function readViews(storageKey, filterOptions, sortOptions) {
  try {
    const views = JSON.parse(getBrowserStorage().getItem(storageKey));
    if (Array.isArray(views)) {
      return views.filter((view) =>
        typeof view?.name === "string" && view.name.trim() && typeof view.searchTerm === "string" &&
        filterOptions.some(({ value }) => value === view.filterRead) &&
        sortOptions.some(({ value }) => value === view.sortBy)
      );
    }
  } catch {
    // The browser may block access, or the stored value may be damaged.
  }
  return [];
}

export default function SavedMailViews({ storageKey, currentView, filterOptions, sortOptions, onApply }) {
  const [views, setViews] = useState(() => readViews(storageKey, filterOptions, sortOptions));
  const [name, setName] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    const syncViews = (event) => {
      if (event.storageArea === getBrowserStorage() && (event.key === storageKey || event.key === null)) {
        setViews(readViews(storageKey, filterOptions, sortOptions));
      }
    };
    window.addEventListener("storage", syncViews);
    return () => window.removeEventListener("storage", syncViews);
  }, [storageKey, filterOptions, sortOptions]);

  const writeViews = (next) => {
    try {
      getBrowserStorage().setItem(storageKey, JSON.stringify(next));
      setViews(next);
      setError("");
      return true;
    } catch {
      setError("Could not store saved views on this device.");
      return false;
    }
  };

  const saveView = (event) => {
    event.preventDefault();
    const viewName = name.trim();
    if (!viewName) return;
    const latest = readViews(storageKey, filterOptions, sortOptions);
    if (latest.some((view) => view.name.toLowerCase() === viewName.toLowerCase())) {
      setError("A saved view already uses that name.");
      return;
    }
    if (writeViews([...latest, { name: viewName, ...currentView }])) setName("");
  };

  const removeView = (nameToRemove) => {
    const latest = readViews(storageKey, filterOptions, sortOptions);
    writeViews(latest.filter((view) => view.name !== nameToRemove));
  };

  return (
    <details className="mt-2 text-sm text-muted">
      <summary className="w-fit cursor-pointer rounded focus-ring">Saved views (this device)</summary>
      <div className="mt-2 max-w-lg rounded-xl border border-hairline bg-raised p-3">
        <form onSubmit={saveView} className="flex items-end gap-2">
          <Input
            className="min-w-0 flex-1"
            label="View name"
            value={name}
            maxLength={60}
            onChange={(event) => {
              setName(event.target.value);
              setError("");
            }}
          />
          <Button type="submit" disabled={!name.trim()}>Save view</Button>
        </form>
        {error && <p className="mt-2 text-danger" role="alert">{error}</p>}
        {views.length > 0 && (
          <ul className="mt-2 max-h-56 space-y-1 overflow-auto">
            {views.map((view) => (
              <li key={view.name} className="flex items-start gap-2">
                <Button variant="ghost" className="h-auto min-h-10 min-w-0 flex-1 justify-start break-all text-left" onClick={() => onApply(view)}>
                  {view.name}
                </Button>
                <Button variant="ghost" aria-label={`Remove saved view ${view.name}`} onClick={() => removeView(view.name)}>
                  Remove
                </Button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </details>
  );
}
