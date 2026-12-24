import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { ApiError } from "../api/client";
import * as titlesApi from "../api/titles";
import type { Title } from "../api/titles";
import { CatalogSkeleton } from "../components/CatalogSkeleton";
import { Poster } from "../components/FilmTile";
import { LoadFailed } from "../components/LoadFailed";
import { PageTitle } from "../components/PageTitle";
import { WatchLine } from "../components/WatchLine";
import { WatchRegion } from "../components/WatchRegion";
import { useAuth } from "../features/auth/AuthContext";
import { useAvailability } from "../features/watch/useAvailability";
import { describeTitle } from "../lib/describe";

/**
 * What you meant to watch, with the one thing a list of names can't tell you:
 * where each of them is tonight.
 */
export function WatchlistPage() {
  const { accessToken } = useAuth();
  const [items, setItems] = useState<Title[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const ids = useMemo(() => (items ?? []).map((t) => t.id), [items]);
  const { region, setRegion, items: availability } = useAvailability(ids);

  useEffect(() => {
    if (!accessToken) return;
    let cancelled = false;
    // Clear the previous failure before retrying, or the error outlives the
    // request that succeeded.
    setError(null);
    setItems(null);
    (async () => {
      try {
        const data = await titlesApi.getWatchlist(accessToken);
        if (!cancelled) setItems(data);
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof ApiError ? err.message : "Try again in a moment.");
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [accessToken, reloadKey]);

  return (
    <section className="browse" aria-labelledby="watchlist-heading">
      <PageTitle>Watchlist</PageTitle>
      <h1 id="watchlist-heading">Watchlist</h1>
      {error && (
        <LoadFailed
          what="your watchlist"
          message={error}
          onRetry={() => setReloadKey((n) => n + 1)}
        />
      )}
      {!items && !error && <CatalogSkeleton count={6} label="Loading your watchlist" />}
      {items?.length === 0 && (
        <div className="empty" role="status">
          <h2>Nothing saved yet</h2>
          <p>Choose &ldquo;Want to watch&rdquo; on a pick and it waits for you here.</p>
          <Link className="btn primary" to="/">
            Tonight&rsquo;s picks
          </Link>
        </div>
      )}
      {items && items.length > 0 && (
        <>
          <ul className="saved" aria-label="Watchlist">
            {items.map((title) => (
              <li key={title.id}>
                <Link to={`/titles/${title.id}`} state={{ title }} className="saved-link">
                  <Poster title={title} sizes="96px" />
                  <span className="saved-text">
                    <strong className="saved-name">{title.name}</strong>
                    <span className="saved-facts">{describeTitle(title)}</span>
                  </span>
                </Link>
                <WatchLine region={region} availability={availability[title.id]} />
              </li>
            ))}
          </ul>
          <WatchRegion region={region} onChange={setRegion} />
        </>
      )}
    </section>
  );
}
