import { Link, useLocation, useNavigate } from "react-router-dom";
import { PenLine, Inbox, Mails, ShieldCheck, SunMedium, MoonStar, LogOut, Command, Settings } from "lucide-react";
import { useAuth } from "../../context/AuthContext";
import { useLocale } from "../../context/LocaleContext";
import LanguageSelect from "../common/LanguageSelect";
import { useTheme } from "../../context/ThemeContext";
import IconButton from "../ui/IconButton";
import { cx } from "../../utils/cx";

const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform || "");

// Ambient page backdrop: a soft accent glow up top plus a faint dot grid that
// fades out downward. Fully on-screen at every viewport size.
export const Backdrop = () => (
  <div aria-hidden="true" className="pointer-events-none fixed inset-0 z-[-1] overflow-hidden">
    <div className="absolute -top-40 left-1/2 h-[480px] w-[720px] max-w-full -translate-x-1/2 rounded-full bg-accent opacity-[0.05] blur-3xl dark:opacity-[0.07]" />
    <div className="absolute inset-0 bg-[radial-gradient(var(--tm-hairline)_1px,transparent_1px)] [background-size:24px_24px] [mask-image:linear-gradient(to_bottom,black,transparent_70%)]" />
  </div>
);

const Wordmark = ({ className }) => (
  <Link to="/" className={cx("font-display text-2xl font-bold leading-none text-ink focus-ring rounded-md", className)}>
    React Trash Mail
  </Link>
);

const NAV_ITEMS = [
  { to: "/generate", label: "Generate", icon: PenLine },
  { to: "/inbox", label: "Inbox", icon: Inbox },
];

const useNav = () => {
  const { user } = useAuth();
  if (!user) return NAV_ITEMS;
  return user.role === "admin"
    ? [...NAV_ITEMS, { to: "/all", label: "All Mail", icon: Mails }, { to: "/admin", label: "Admin", icon: ShieldCheck }]
    : [...NAV_ITEMS, { to: "/settings", label: "Settings", icon: Settings }];
};

const isActive = (pathname, to) => pathname === to || pathname.startsWith(to + "/") || (pathname === "/" && to === "/generate");

const RailNavItem = ({ to, label, icon: Icon, active }) => (
  <Link
    to={to}
    aria-current={active ? "page" : undefined}
    className={cx(
      "flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm transition-colors duration-150 focus-ring",
      active ? "bg-accent-soft font-semibold text-accent" : "text-muted hover:bg-raised hover:text-ink"
    )}
  >
    <Icon aria-hidden="true" className="h-[18px] w-[18px] shrink-0" />
    {label}
  </Link>
);

const ThemeToggle = ({ size = "md" }) => {
  const { t } = useLocale();
  const { darkMode, toggleDarkMode } = useTheme();
  return (
    <IconButton label={t(darkMode ? "Switch to light mode" : "Switch to dark mode")} size={size} onClick={toggleDarkMode}>
      {darkMode ? <SunMedium /> : <MoonStar />}
    </IconButton>
  );
};

const SkipLink = ({ label }) => (
  <a href="#main-content" onClick={event => {
    event.preventDefault();
    document.getElementById("main-content")?.focus();
  }} className="sr-only focus:not-sr-only focus:fixed focus:start-4 focus:top-4 focus:z-50 focus:rounded-lg focus:bg-raised focus:px-4 focus:py-2 focus:text-ink focus-ring">
    {label}
  </a>
);

// App chrome: desktop nav rail + mobile sticky header and bottom tab bar.
// Renders minimal chrome (wordmark + theme toggle) when signed out.
const AppShell = ({ children, onOpenPalette }) => {
  const { token, logout } = useAuth();
  const { t } = useLocale();
  const { pathname, state } = useLocation();
  const navigate = useNavigate();
  const nav = useNav();

  const handleLogout = () => {
    logout();
    navigate("/login");
  };

  const isAdmin = pathname.startsWith("/admin");
  const activePath = pathname.startsWith("/inbox/") && state?.returnTo === "/all" ? "/all" : pathname;

  if (!token) {
    return (
      <div className="min-h-dvh">
        <Backdrop />
        <SkipLink label={t("Skip to main content")} />
        <header className="flex min-h-14 flex-wrap items-center justify-between gap-2 px-4 py-2 sm:px-6">
          <Wordmark />
          <div className="flex items-center gap-2">
            <LanguageSelect compact />
            <ThemeToggle />
          </div>
        </header>
        <main id="main-content" tabIndex={-1}>{children}</main>
      </div>
    );
  }

  return (
    <div className="min-h-dvh">
      <Backdrop />
      <SkipLink label={t("Skip to main content")} />

      {/* Desktop nav rail */}
      <aside className="fixed inset-y-0 start-0 z-30 hidden w-56 flex-col border-e border-hairline bg-raised/60 backdrop-blur-xl md:flex">
        <div className="px-5 pb-2 pt-5">
          <Wordmark className="text-xl" />
        </div>
        <nav aria-label={t("Primary")} className="flex flex-1 flex-col gap-1 px-3 pt-4">
          {nav.map((item) => (
            <RailNavItem key={item.to} {...item} label={t(item.label)} active={isActive(activePath, item.to)} />
          ))}
        </nav>
        <div className="flex flex-col gap-1 px-3 pb-4">
          {onOpenPalette && (
            <button
              type="button"
              onClick={onOpenPalette}
              className="flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm text-muted transition-colors duration-150 hover:bg-raised hover:text-ink focus-ring cursor-pointer"
            >
              <Command aria-hidden="true" className="h-[18px] w-[18px] shrink-0" />
              {t("Commands")}
              <kbd className="ms-auto rounded-md border border-hairline bg-raised px-1.5 py-0.5 font-mono text-[11px] text-faint">
                {isMac ? "⌘K" : "Ctrl K"}
              </kbd>
            </button>
          )}
          <div className="flex items-center justify-between px-1 pt-1">
            <ThemeToggle />
            <IconButton label={t("Sign out")} onClick={handleLogout}>
              <LogOut />
            </IconButton>
          </div>
        </div>
      </aside>

      {/* Mobile sticky header */}
      <header className="sticky top-0 z-30 flex min-h-[calc(3.5rem+env(safe-area-inset-top))] items-center justify-between border-b border-hairline bg-base px-4 pt-[env(safe-area-inset-top)] md:hidden">
        <Wordmark className="text-xl" />
        <div className="flex items-center gap-1">
          <ThemeToggle size="sm" />
          <IconButton label={t("Sign out")} size="sm" onClick={handleLogout}>
            <LogOut />
          </IconButton>
        </div>
      </header>

      {/* Content column */}
      <main id="main-content" tabIndex={-1} className="pb-24 md:pb-12 md:ps-56">
        <div
          className={cx(
            "mx-auto w-full px-4 pt-4 sm:px-6 md:pt-8",
            isAdmin ? "max-w-none lg:px-8 2xl:max-w-[1600px]" : "max-w-6xl"
          )}
        >
          {children}
        </div>
      </main>

      {/* Mobile bottom tab bar */}
      <nav
        aria-label={t("Primary")}
        className="fixed inset-x-0 bottom-0 z-30 border-t border-hairline bg-base pb-[env(safe-area-inset-bottom)] md:hidden"
      >
        <div className="mx-auto flex max-w-md items-stretch justify-around">
          {nav.map(({ to, label, icon: Icon }) => {
            const active = isActive(activePath, to);
            return (
              <Link
                key={to}
                to={to}
                aria-current={active ? "page" : undefined}
                className={cx(
                  "flex min-h-14 flex-1 flex-col items-center justify-center gap-1 px-2 pt-1.5 pb-1 text-[11px] font-medium transition-colors duration-150 focus-ring",
                  active ? "text-accent" : "text-muted hover:text-ink"
                )}
              >
                <Icon aria-hidden="true" className="h-5 w-5" strokeWidth={active ? 2.4 : 2} />
                {t(label)}
              </Link>
            );
          })}
        </div>
      </nav>
    </div>
  );
};

export default AppShell;
