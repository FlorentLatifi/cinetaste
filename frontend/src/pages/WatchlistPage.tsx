import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { ApiError } from "../api/client";
import * as titlesApi from "../api/titles";
import type { Title } from "../api/titles";
import { CatalogSkeleton } from "../components/CatalogSkeleton";
import { Headline } from "../components/Headline";
import { LoadFailed } from "../components/LoadFailed";
import { PageTitle } from "../components/PageTitle";
import { Still } from "../components/Still";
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
    <section className="browse wrap" aria-labelledby="watchlist-heading">
      <PageTitle>Watchlist</PageTitle>
      <header className="browse-head">
        <h1 id="watchlist-heading">
          <Headline>Watchlist</Headline>
        </h1>
        {items && items.length > 0 && <WatchRegion region={region} onChange={setRegion} />}
      </header>
      {error && (
        <LoadFailed
          what="your watchlist"
          message={error}
          onRetry={() => setReloadKey((n) => n + 1)}
        />
      )}
      {!items && !error && <CatalogSkeleton shape="still" count={7} label="Loading your watchlist" />}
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
        <ul className="saved" aria-label="Watchlist">
          {items.map((title, i) => (
            <li key={title.id}>
              <div className="saved-frame">
                <Still
                  title={title}
                  sizes={
                    i === 0
                      ? "(min-width: 64rem) 64vw, (min-width: 48rem) 48vw, 144px"
                      : "(min-width: 64rem) 32vw, (min-width: 48rem) 48vw, 144px"
                  }
                  priority={i === 0}
                />
              </div>
              <h2 className="saved-name">
                <Link to={`/titles/${title.id}`} state={{ title }} className="saved-link">
                  <Headline>{title.name}</Headline>
                </Link>
              </h2>
              <p className="saved-facts">{describeTitle(title)}</p>
              <WatchLine region={region} availability={availability[title.id]} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
