import type { ReactNode } from "react";
import { NavLink } from "react-router-dom";
import { useAuth } from "../features/auth/AuthContext";
import { Brand } from "./Brand";
import { NavIcon, type NavIconName } from "./NavIcon";
import { SiteFooter } from "./SiteFooter";

const NAV: readonly { to: string; label: string; icon: NavIconName; end?: boolean }[] = [
  { to: "/", label: "Tonight", icon: "tonight", end: true },
  { to: "/search", label: "Search", icon: "search" },
  { to: "/watchlist", label: "Watchlist", icon: "watchlist" },
  { to: "/history", label: "History", icon: "history" },
  { to: "/account", label: "You", icon: "account" },
];

export function AppShell({ children }: { children: ReactNode }) {
  const { user } = useAuth();

  return (
    <div className="page has-tabs">
      <a className="skip-link" href="#main-content">
        Skip to main content
      </a>
      <header className="topbar cinema">
        <div className="topbar-inner wrap">
          <Brand />
          <nav className="topbar-nav" aria-label="Main">
            {NAV.map((item) => (
              <NavLink key={item.to} to={item.to} end={item.end} className="topbar-link">
                {item.icon === "search" && <NavIcon name="search" />}
                {item.label}
              </NavLink>
            ))}
          </nav>
          <span className="sr-only">Signed in as {user?.display_name || user?.email}</span>
        </div>
      </header>
      <main id="main-content" tabIndex={-1}>
        {children}
      </main>
      <SiteFooter />
      {/* On a phone the same places sit under the thumb. */}
      <nav className="tabs cinema" aria-label="Primary">
        {NAV.map((item) => (
          <NavLink key={item.to} to={item.to} end={item.end} className="tab">
            <NavIcon name={item.icon} />
            <span>{item.label}</span>
          </NavLink>
        ))}
      </nav>
    </div>
  );
}
