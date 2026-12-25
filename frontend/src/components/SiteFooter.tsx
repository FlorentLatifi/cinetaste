import { Link } from "react-router-dom";
import { ContrastToggle } from "./ContrastToggle";
import { ThemeToggle } from "./ThemeToggle";

/**
 * The attribution line is not decoration: TMDb's terms of use require both the
 * wordmark and this exact disclaimer on anything built with their API, and
 * JustWatch must be credited wherever its availability data appears.
 *
 * The official SVG lives, unmodified, at `public/tmdb.svg`; if the file is
 * ever removed it hides itself and the text still satisfies the requirement.
 */
export function SiteFooter() {
  return (
    <footer className="site-footer">
      <div className="site-footer-inner wrap">
        <div className="site-footer-sources">
          <img
            src="/tmdb.svg"
            alt=""
            aria-hidden="true"
            className="tmdb-mark"
            width={60}
            height={26}
            onError={(e) => {
              e.currentTarget.style.display = "none";
            }}
          />
          <p>
            This product uses the{" "}
            <a href="https://www.themoviedb.org/" target="_blank" rel="noreferrer noopener">
              TMDB
            </a>{" "}
            API but is not endorsed or certified by TMDB. Where to watch comes from{" "}
            <a href="https://www.justwatch.com/" target="_blank" rel="noreferrer noopener">
              JustWatch
            </a>
            .
          </p>
        </div>
        <ul className="site-footer-links">
          <li>
            <Link to="/privacy">Privacy</Link>
          </li>
          <li>
            <Link to="/terms">Terms</Link>
          </li>
          <li>
            <a
              href="https://github.com/FlorentLatifi/cinetaste"
              target="_blank"
              rel="noreferrer noopener"
            >
              Source code
            </a>
          </li>
          <li>
            <ThemeToggle />
          </li>
          <li>
            <ContrastToggle />
          </li>
        </ul>
      </div>
    </footer>
  );
}
