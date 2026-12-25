import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { useAuth } from "../features/auth/AuthContext";
import { Brand } from "./Brand";

/**
 * The dark bar on top of every page that needs no account. One row on any
 * phone: the name on the left, one way in on the right.
 */
export function PublicHeader({ children }: { children?: ReactNode }) {
  const { user } = useAuth();
  return (
    <header className="topbar cinema">
      <div className="topbar-inner wrap">
        <Brand />
        <div className="topbar-end">
          {children ?? (
            <Link className="topbar-link" to={user ? "/account" : "/login"}>
              {user ? "Your account" : "Sign in"}
            </Link>
          )}
        </div>
      </div>
    </header>
  );
}
