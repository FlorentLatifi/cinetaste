import { Link } from "react-router-dom";
import { EmptyFrame } from "../components/EmptyFrame";
import { PageTitle } from "../components/PageTitle";
import { PublicHeader } from "../components/PublicHeader";
import { SiteFooter } from "../components/SiteFooter";
import { useAuth } from "../features/auth/AuthContext";

/** A real 404: unknown addresses don't quietly become the front page. */
export function NotFoundPage() {
  const { user } = useAuth();

  return (
    <div className="page">
      <PageTitle>Page not found</PageTitle>
      <a className="skip-link" href="#main-content">
        Skip to main content
      </a>
      <PublicHeader />
      <main id="main-content" className="boot cinema" tabIndex={-1}>
        <EmptyFrame as="h1" line="There is no page at this address.">
          <p>The link may be old, or a letter is missing.</p>
          <div className="boot-actions">
            <Link className="btn primary" to="/">
              {user ? "Tonight’s picks" : "Go to the front page"}
            </Link>
            <Link className="btn" to={user ? "/search" : "/login"}>
              {user ? "Search" : "Sign in"}
            </Link>
          </div>
        </EmptyFrame>
      </main>
      <SiteFooter />
    </div>
  );
}
