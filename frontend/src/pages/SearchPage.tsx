import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { useSearchParams } from "react-router-dom";
import { ApiError } from "../api/client";
import * as titlesApi from "../api/titles";
import type { Title } from "../api/titles";
import { CatalogSkeleton } from "../components/CatalogSkeleton";
import { ExternalSearchResults } from "../components/ExternalSearchResults";
import { FilmTile } from "../components/FilmTile";
import { Headline } from "../components/Headline";
import { LoadFailed } from "../components/LoadFailed";
import { PageTitle } from "../components/PageTitle";
import { useAuth } from "../features/auth/AuthContext";

export function SearchPage() {
  const { accessToken } = useAuth();
  const [params, setParams] = useSearchParams();
  const asked = params.get("q")?.trim() ?? "";
  const [query, setQuery] = useState(asked);
  const [results, setResults] = useState<Title[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tooShort, setTooShort] = useState(false);
  const [loading, setLoading] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const hintId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const resultsRef = useRef<HTMLHeadingElement>(null);

  // Back and Forward change the address without touching the field.
  useEffect(() => setQuery(asked), [asked]);

  useEffect(() => {
    if (asked.length < 2 || !accessToken) {
      setResults(null);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);
    (async () => {
      try {
        const data = await titlesApi.searchTitles(accessToken, asked);
        if (cancelled) return;
        setResults(data);
        requestAnimationFrame(() => resultsRef.current?.focus());
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof ApiError ? err.message : "The search didn't go through.");
          setResults(null);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [asked, accessToken, reloadKey]);

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    const q = query.trim();
    setTooShort(q.length < 2);
    if (q.length < 2) {
      inputRef.current?.focus();
      return;
    }
    if (q === asked) setReloadKey((n) => n + 1);
    else setParams({ q });
  }

  return (
    <section className="browse wrap" aria-labelledby="search-heading">
      <PageTitle>{asked ? `Search: ${asked}` : "Search"}</PageTitle>
      <div className="search-head">
        <h1 id="search-heading">
          <Headline>Search</Headline>
        </h1>
        <form className="search" onSubmit={onSubmit} role="search">
          <label className="sr-only" htmlFor="search-field">
            Film or series
          </label>
          <input
            ref={inputRef}
            id="search-field"
            type="search"
            name="q"
            placeholder="Film or series"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            autoComplete="off"
            enterKeyHint="search"
            aria-describedby={tooShort ? hintId : undefined}
            aria-invalid={tooShort || undefined}
          />
          <button className="btn primary" type="submit" disabled={loading}>
            Search
          </button>
        </form>
      </div>

      {tooShort && (
        <p id={hintId} className="form-error" role="alert">
          Type at least two letters.
        </p>
      )}

      {!asked && !loading && (
        <p className="note">
          Rate films you know here. Each one makes tonight&rsquo;s picks a little more yours.
        </p>
      )}

      {loading && <CatalogSkeleton count={12} label="Searching" />}

      {error && !loading && (
        <LoadFailed
          what="the results"
          message={error}
          onRetry={() => setReloadKey((n) => n + 1)}
        />
      )}

      {results && !loading && (
        <>
          <h2 ref={resultsRef} tabIndex={-1} className="browse-count">
            {results.length === 0
              ? `Nothing here called “${asked}”`
              : `${results.length} ${results.length === 1 ? "result" : "results"} for “${asked}”`}
          </h2>
          {results.length > 0 && (
            <ul className="film-grid" aria-label="Search results">
              {results.map((title) => (
                <li key={title.id}>
                  <FilmTile title={title} headingLevel="h3" />
                </li>
              ))}
            </ul>
          )}
          {accessToken && (
            <ExternalSearchResults
              accessToken={accessToken}
              query={asked}
              auto={results.length === 0}
            />
          )}
        </>
      )}
    </section>
  );
}
