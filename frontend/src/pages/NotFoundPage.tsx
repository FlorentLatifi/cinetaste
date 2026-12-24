import { Link } from "react-router-dom";
import { FilmFrame } from "../components/FilmFrame";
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
      <main id="main-content" className="boot" tabIndex={-1}>
        <FilmFrame as="h1">There is no page at this address.</FilmFrame>
        <div className="boot-more">
          <p>The link may be old, or a letter is missing.</p>
          <div className="boot-actions">
            <Link className="btn primary" to="/">
              {user ? "Tonight’s picks" : "Go to the front page"}
            </Link>
            <Link className="btn" to={user ? "/search" : "/login"}>
              {user ? "Search" : "Sign in"}
            </Link>
          </div>
        </div>
      </main>
      <SiteFooter />
    </div>
  );
}
