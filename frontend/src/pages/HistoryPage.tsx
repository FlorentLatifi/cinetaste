import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { ApiError } from "../api/client";
import * as titlesApi from "../api/titles";
import type { HistoryItem } from "../api/titles";
import { CatalogSkeleton } from "../components/CatalogSkeleton";
import { FilmTile } from "../components/FilmTile";
import { Headline } from "../components/Headline";
import { LoadFailed } from "../components/LoadFailed";
import { PageTitle } from "../components/PageTitle";
import { useAuth } from "../features/auth/AuthContext";
import { prefersReducedMotion } from "../features/taste/snapshot";
import { historyBadgeLabel } from "../features/taste/titleStatus";
import { typeset } from "../lib/typeset";

const PAGE_SIZE = 20;

const FILTERS: { id: string; label: string; state?: string }[] = [
  { id: "all", label: "Everything" },
  { id: "like", label: "Liked", state: "like" },
  { id: "rated", label: "It was ok", state: "rated" },
  { id: "dislike", label: "Didn\u2019t like", state: "dislike" },
  { id: "watched", label: "Seen, no rating", state: "watched" },
  { id: "watchlist", label: "Watchlist", state: "watchlist" },
  { id: "not_interested", label: "Not for you", state: "not_interested" },
];

// English like the rest of the page. "undefined" would mean the visitor's own
// locale, and browsers that don't carry it (Albanian, in Chrome) write
// "2026 M12 20".
const DAY = new Intl.DateTimeFormat("en-GB", { year: "numeric", month: "short", day: "numeric" });

function formatWhen(iso: string): string {
  const when = new Date(iso);
  return Number.isNaN(when.getTime()) ? iso.slice(0, 10) : DAY.format(when);
}

function resolveFilter(raw: string | null): (typeof FILTERS)[number] {
  const found = FILTERS.find((f) => f.id === raw);
  return found ?? FILTERS[0];
}

export function HistoryPage() {
  const { accessToken } = useAuth();
  const [params, setParams] = useSearchParams();
  const filter = useMemo(
    () => resolveFilter(params.get("state")),
    [params],
  );
  const [items, setItems] = useState<HistoryItem[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  const sentinelRef = useRef<HTMLDivElement | null>(null);
  const nextCursorRef = useRef<string | null>(null);
  const loadingMoreRef = useRef(false);
  const loadPageRef = useRef<(opts: { cursor?: string | null; append: boolean }) => Promise<void>>(
    async () => {},
  );

  const loadPage = useCallback(
    async (opts: { cursor?: string | null; append: boolean }) => {
      if (!accessToken) return;
      if (opts.append) {
        if (loadingMoreRef.current) return;
        loadingMoreRef.current = true;
        setLoadingMore(true);
      } else {
        setLoading(true);
      }
      setError(null);
      try {
        const data = await titlesApi.getHistory(accessToken, {
          state: filter.state,
          limit: PAGE_SIZE,
          cursor: opts.cursor ?? undefined,
        });
        setItems((prev) => (opts.append ? [...prev, ...data.items] : data.items));
        setNextCursor(data.next_cursor);
        nextCursorRef.current = data.next_cursor;
      } catch (err) {
        setError(err instanceof ApiError ? err.message : "Try again in a moment.");
        if (!opts.append) {
          setItems([]);
          setNextCursor(null);
          nextCursorRef.current = null;
        }
      } finally {
        setLoading(false);
        setLoadingMore(false);
        loadingMoreRef.current = false;
      }
    },
    [accessToken, filter.state],
  );

  useEffect(() => {
    loadPageRef.current = loadPage;
  }, [loadPage]);

  useEffect(() => {
    nextCursorRef.current = null;
    void loadPage({ append: false });
  }, [loadPage]);

  // Infinite scroll: when the sentinel enters the viewport, fetch next page.
  // Honors prefers-reduced-motion — button-only pagination for those users.
  useEffect(() => {
    const node = sentinelRef.current;
    if (!node || !nextCursor) return;
    if (prefersReducedMotion()) return;

    const observer = new IntersectionObserver(
      (entries) => {
        const hit = entries.some((e) => e.isIntersecting);
        if (!hit || loadingMoreRef.current) return;
        const cursor = nextCursorRef.current;
        if (!cursor) return;
        void loadPageRef.current({ cursor, append: true });
      },
      { root: null, rootMargin: "200px 0px", threshold: 0 },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [nextCursor, items.length]);

  function setFilter(next: (typeof FILTERS)[number]) {
    if (next.id === "all") {
      setParams({}, { replace: true });
    } else {
      setParams({ state: next.id }, { replace: true });
    }
  }

  async function clearItem(titleId: string) {
    if (!accessToken) return;
    setBusyId(titleId);
    setError(null);
    try {
      await titlesApi.interact(accessToken, titleId, "clear");
      setItems((prev) => prev.filter((i) => i.title.id !== titleId));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "That didn't save. Try again.");
    } finally {
      setBusyId(null);
    }
  }

  return (
    <section className="browse wrap" aria-labelledby="history-heading">
      <PageTitle>History</PageTitle>
      <header className="browse-head">
        <h1 id="history-heading">
          <Headline>History</Headline>
        </h1>
        <p>
          Every film you&rsquo;ve given an answer to. Remove one and it no longer counts towards
          your picks.
        </p>
      </header>

      <div className="filters" role="group" aria-label="Show">
        {FILTERS.map((f) => (
          <button
            key={f.id}
            type="button"
            className="filter"
            aria-pressed={f.id === filter.id}
            onClick={() => setFilter(f)}
          >
            {f.label}
          </button>
        ))}
      </div>

      {error && !loading && (
        <LoadFailed
          what="your history"
          message={error}
          onRetry={() => void loadPage({ append: false })}
        />
      )}

      {loading && <CatalogSkeleton count={12} label="Loading history" />}

      {!loading && !error && items.length === 0 && (
        <div className="empty" role="status">
          <h2>{filter.id === "all" ? "Nothing yet" : "None of these yet"}</h2>
          <p>
            {filter.id === "all"
              ? "Films appear here as soon as you rate or save one."
              : "Choose another answer above, or go through tonight’s picks."}
          </p>
          <Link className="btn primary" to="/">
            Tonight&rsquo;s picks
          </Link>
        </div>
      )}

      {!loading && items.length > 0 && (
        <>
          <ul className="film-grid" aria-label="Film history">
            {items.map((item) => {
              const name = item.title.name;
              const busy = busyId === item.title.id;
              return (
                <li
                  key={item.title.id}
                  className={item.state === "watchlist" ? undefined : "is-past"}
                >
                  <FilmTile title={item.title}>
                    <p className="film-answer">
                      <strong>{typeset(historyBadgeLabel(item))}</strong>,{" "}
                      <span className="nowrap">{formatWhen(item.updated_at)}</span>
                    </p>
                    <button
                      type="button"
                      className="text-button"
                      disabled={busy}
                      onClick={() => void clearItem(item.title.id)}
                    >
                      {busy ? "Removing…" : "Remove"}
                      <span className="sr-only"> {name} from your history</span>
                    </button>
                  </FilmTile>
                </li>
              );
            })}
          </ul>

          {loadingMore && <CatalogSkeleton count={6} label="Loading more history" />}

          {nextCursor && (
            <div className="browse-more">
              {/* Watched by the observer above: near it, the next page loads. */}
              <div ref={sentinelRef} aria-hidden="true" />
              <button
                type="button"
                className="btn"
                disabled={loadingMore}
                onClick={() => void loadPage({ cursor: nextCursor, append: true })}
              >
                {loadingMore ? "Loading…" : "Show more"}
              </button>
            </div>
          )}
        </>
      )}
    </section>
  );
}
