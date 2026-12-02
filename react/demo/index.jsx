import { createRoot } from "react-dom/client";
import { HashRouter, Link, useNavigate } from "react-router-dom";
import { useAuth } from "./session";
import "@fontsource-variable/inter";
import "./index.css";
import App from "../src/App";
import { inboxPath } from "../src/utils/routes";
import fixtures from "./fixtures.json";
import ClientExamples from "./ClientExamples";
import WatchPairing from "./WatchPairing";

function DemoRouter({ children }) {
  return <HashRouter useTransitions={false}>{children}</HashRouter>;
}

function ShowcaseControls() {
  const { persona, changePersona } = useAuth();
  const navigate = useNavigate();
  return (
    <section aria-label="Demo controls" className="mb-4 flex flex-wrap items-center justify-between gap-x-5 gap-y-2 border-b border-hairline pb-3 text-sm">
      <div>
        <strong className="text-ink">React Trash Mail demo</strong>
        <p className="mt-0.5 text-xs text-muted">Fictional workspace. Changes reset on reload.</p>
      </div>
      <label className="flex items-center gap-2 text-muted">
        View as
        <select className="min-h-10 rounded-lg border border-hairline bg-raised px-2 text-ink focus-ring"
          value={persona} onChange={event => {
            const next = event.target.value;
            changePersona(next);
            navigate(next === "admin" ? "/admin" : next === "member" ? "/settings" : "/login");
          }}>
          <option value="admin">Administrator</option>
          <option value="member">Member</option>
          <option value="guest">Signed out</option>
        </select>
      </label>
      {persona !== "guest" && <nav aria-label="Demo examples" className="flex flex-wrap gap-x-4 gap-y-1 text-xs">
        <label className="flex items-center gap-1.5 text-muted">
          Sample inboxes
          <select aria-label="Open sample inbox" className="min-h-9 rounded-md border border-hairline bg-raised px-1.5 text-ink focus-ring" value=""
            onChange={event => navigate(inboxPath(event.target.value))}>
            <option value="" disabled>Choose inbox</option>
            {fixtures.inboxes.map(inbox => <option key={inbox.address} value={inbox.address}>{inbox.name}</option>)}
          </select>
        </label>
        <Link className="py-2 text-accent underline focus-ring" to="/settings">{persona === "admin" ? "Admin settings" : "Account settings"}</Link>
      </nav>}
      {persona !== "guest" && <ClientExamples />}
    </section>
  );
}

// Preserve bookmarks and start a fresh tour with a populated mail list.
if (!window.location.hash) window.history.replaceState(null, "", "#/all");
createRoot(document.getElementById("root")).render(
  <App RouterComponent={DemoRouter} showcaseControls={<ShowcaseControls />} watchPairing={<WatchPairing />} />
);
