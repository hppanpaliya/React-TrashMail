import { createRoot } from "react-dom/client";
import { HashRouter, Link, NavLink, Navigate, Route, Routes, useLocation } from "react-router-dom";
import { Mail } from "lucide-react";
import "@fontsource-variable/inter";
import "./index.css";
import InboxList from "../src/components/pages/InboxList";
import InboxEmail from "../src/components/pages/InboxEmail";
import { SnackbarProvider } from "../src/context/SnackbarContext";
import { inboxPath } from "../src/utils/routes";
import fixtures from "./fixtures.json";

const firstInbox = inboxPath(fixtures.inboxes[0].address);

function Demo() {
  const { pathname } = useLocation();
  return (
    <>
      <header className="border-b border-hairline bg-raised">
        <div className="mx-auto max-w-5xl px-4 py-5 sm:px-6">
          <Link to={firstInbox} className="inline-flex items-center gap-2 rounded-md font-display text-lg font-semibold text-ink focus-ring">
            <Mail aria-hidden="true" className="h-5 w-5 text-accent" />
            JSMails demo
          </Link>
          <p className="mt-1 text-sm text-muted">Explore sample inboxes with fictional mail.</p>
          <nav aria-label="Sample inboxes" className="mt-4 flex flex-wrap gap-2">
            {fixtures.inboxes.map(({ name, address }) => (
              <NavLink key={address} to={inboxPath(address)} className={({ isActive }) =>
                "rounded-lg border px-3 py-2 text-sm font-medium focus-ring " +
                (isActive ? "border-accent bg-accent-soft text-accent" : "border-hairline text-ink hover:bg-raised")
              }>
                {name}
              </NavLink>
            ))}
          </nav>
        </div>
      </header>
      <main className="mx-auto min-w-0 max-w-5xl px-4 py-5 sm:px-6">
        <Routes key={pathname}>
          <Route path="/inbox/:emailId" element={<InboxList />} />
          <Route path="/inbox/:emailId/:email_id" element={<InboxEmail />} />
          <Route path="*" element={<Navigate to={firstInbox} replace />} />
        </Routes>
      </main>
    </>
  );
}

createRoot(document.getElementById("root")).render(
  <HashRouter>
    <SnackbarProvider>
      <Demo />
    </SnackbarProvider>
  </HashRouter>
);
