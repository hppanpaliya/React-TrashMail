import { lazy, Suspense, useCallback, useState } from "react";
import { BrowserRouter as Router, Route, Routes, Navigate, useLocation } from "react-router-dom";
import Generate from "./components/pages/Generate";
import Inbox from "./components/Inbox";
import InboxEmail from "./components/pages/InboxEmail";
import InboxList from "./components/pages/InboxList";
import AllEmailList from "./components/pages/AllEmailList";
import Login from "./components/pages/Login";
import SsoComplete from "./components/pages/Login/SsoComplete";
import Signup from "./components/pages/Signup";
import Settings from "./components/pages/Settings";

import WatchView from "./components/pages/WatchView";
import AppShell from "./components/layout/AppShell";
import ErrorBoundary from "./components/ErrorBoundary";
import CommandPalette from "./components/common/CommandPalette";
import ShortcutsDialog from "./components/common/ShortcutsDialog";
import Spinner from "./components/ui/Spinner";
import useGlobalShortcuts from "./hooks/useGlobalShortcuts";
import { LocaleProvider } from "./context/LocaleContext";
import { ThemeProvider } from "./context/ThemeContext";
import { AuthProvider, useAuth } from "./context/AuthContext";
import { SnackbarProvider } from "./context/SnackbarContext";
import { ConfigProvider } from "./context/ConfigContext";

const AdminDashboard = lazy(() => import("./components/pages/AdminDashboard"));

const CenteredLoader = () => (
  <div className="flex min-h-[50dvh] items-center justify-center">
    <Spinner className="h-6 w-6" />
  </div>
);

const PrivateRoute = ({ children }) => {
  const { token, loading } = useAuth();

  if (loading) return <CenteredLoader />;

  return token ? children : <Navigate to="/login" replace />;
};

const AdminRoute = ({ children }) => {
  const { token, user, loading } = useAuth();

  if (loading) return <CenteredLoader />;
  if (!token) return <Navigate to="/login" replace />;
  // Fail closed: null/unknown user is NOT an admin.
  if (!user || user.role !== "admin") return <Navigate to="/" replace />;

  return children;
};

// Keep authenticated users out of the auth pages.
const PublicOnlyRoute = ({ children }) => {
  const { token, loading } = useAuth();
  const { pathname, state } = useLocation();

  if (loading) return <CenteredLoader />;

  return token ? <Navigate to={pathname === "/login" && state?.returnTo === "/settings" ? "/settings" : "/"} replace /> : children;
};

const SettingsRoute = () => {
  const { token, user, loading } = useAuth();
  if (loading || (token && !user)) return <CenteredLoader />;
  return user?.role === "admin" ? <Navigate to="/admin?section=settings" replace /> : <Settings />;
};

// Remount the reader on navigation so image consent stays with the open message.
const MailRoutes = () => {
  const location = useLocation();

  return (
    <Routes key={location.pathname} location={location}>
      <Route
        path="/login"
        element={
          <PublicOnlyRoute>
            <Login />
          </PublicOnlyRoute>
        }
      />
      <Route
        path="/signup"
        element={
          <PublicOnlyRoute>
            <Signup />
          </PublicOnlyRoute>
        }
      />
      <Route path="/sso/complete" element={<SsoComplete />} />
      <Route path="/settings" element={<SettingsRoute />} />
      <Route path="/integrations" element={<Navigate to="/settings" replace />} />
      <Route
        path="/admin"
        element={
          <AdminRoute>
            <Suspense fallback={<CenteredLoader />}><AdminDashboard /></Suspense>
          </AdminRoute>
        }
      />
      <Route
        path="/"
        element={
          <PrivateRoute>
            <Generate />
          </PrivateRoute>
        }
      />
      <Route
        path="/generate"
        element={
          <PrivateRoute>
            <Generate />
          </PrivateRoute>
        }
      />
      <Route
        path="/inbox"
        element={
          <PrivateRoute>
            <Inbox />
          </PrivateRoute>
        }
      />
      <Route
        path="/inbox/:emailId/:email_id"
        element={
          <PrivateRoute>
            <InboxEmail />
          </PrivateRoute>
        }
      />
      <Route
        path="/inbox/:emailId/"
        element={
          <PrivateRoute>
            <InboxList />
          </PrivateRoute>
        }
      />
      <Route
        path="/all"
        element={
          <AdminRoute>
            <AllEmailList />
          </AdminRoute>
        }
      />
    </Routes>
  );
};

const AppContent = ({ showcaseControls, watchPairing }) => {
  const { pathname } = useLocation();
  const { token } = useAuth();
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);

  const openPalette = useCallback(() => setPaletteOpen(true), []);
  const openShortcuts = useCallback(() => setShortcutsOpen(true), []);

  // Watch routes render bare: no app chrome, palette, or shortcuts.
  const isWatch = pathname === "/watch" || pathname.startsWith("/watch/");
  useGlobalShortcuts({ enabled: Boolean(token) && !isWatch, onOpenPalette: openPalette, onOpenHelp: openShortcuts });

  if (isWatch) {
    return (
      <Routes>
        {watchPairing && <Route path="/watch/pair/:code" element={watchPairing} />}
        <Route
          path="/watch"
          element={
            <PrivateRoute>
              <WatchView />
            </PrivateRoute>
          }
        />
        <Route
          path="/watch/:emailId"
          element={
            <PrivateRoute>
              <WatchView />
            </PrivateRoute>
          }
        />
      </Routes>
    );
  }

  return (
    <AppShell onOpenPalette={token ? openPalette : undefined}>
      {showcaseControls}
      <MailRoutes />
      <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} onShowShortcuts={openShortcuts} />
      <ShortcutsDialog open={shortcutsOpen} onClose={() => setShortcutsOpen(false)} />
    </AppShell>
  );
};

// Router sits outermost so every provider below may safely use router hooks.
const App = ({ RouterComponent = Router, showcaseControls, watchPairing }) => {
  return (
    <RouterComponent>
      <AuthProvider>
        <ConfigProvider>
          <ThemeProvider>
            <LocaleProvider>
              <SnackbarProvider>
                <ErrorBoundary>
                  <AppContent showcaseControls={showcaseControls} watchPairing={watchPairing} />
                </ErrorBoundary>
              </SnackbarProvider>
            </LocaleProvider>
          </ThemeProvider>
        </ConfigProvider>
      </AuthProvider>
    </RouterComponent>
  );
};

export default App;
