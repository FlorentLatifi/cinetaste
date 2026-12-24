import { useEffect, useId, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { ApiError } from "../api/client";
import * as titlesApi from "../api/titles";
import type { ExternalTitle } from "../api/titles";
import { Poster } from "./FilmTile";

type Props = {
  accessToken: string;
  query: string;
  /** Search straight away (the catalog had nothing) rather than on request. */
  auto: boolean;
};

/** TMDb numbers films and series separately, so the id alone can name two results. */
const keyOf = (item: ExternalTitle) => `${item.media_type}-${item.tmdb_id}`;

/**
 * "Not here?": search all of TMDb and add a missing film to rate it.
 *
 * The catalog is what was fetched ahead of time, so a film someone loves can
 * simply not be there. Without this they had no way to tell us about it.
 */
export function ExternalSearchResults({ accessToken, query, auto }: Props) {
  const navigate = useNavigate();
  const headingId = useId();
  const [requested, setRequested] = useState(auto);
  const [results, setResults] = useState<ExternalTitle[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [adding, setAdding] = useState<string | null>(null);

  // A new query starts over; an empty catalog result searches without a click.
  useEffect(() => {
    setRequested(auto);
    setResults(null);
    setError(null);
  }, [query, auto]);

  useEffect(() => {
    if (!requested) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    titlesApi
      .searchExternalTitles(accessToken, query)
      .then((rows) => {
        if (!cancelled) setResults(rows);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setError(
          err instanceof ApiError && err.status === 503
            ? "The wider search isn't available right now."
            : err instanceof ApiError
              ? err.message
              : "The wider search didn't go through.",
        );
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [requested, accessToken, query]);

  async function add(item: ExternalTitle) {
    setAdding(keyOf(item));
    setError(null);
    try {
      const { id } = await titlesApi.importTitle(accessToken, item.media_type, item.tmdb_id);
      navigate(`/titles/${id}`);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "That film couldn't be added. Try again.");
      setAdding(null);
    }
  }

  return (
    <section className="wider" aria-labelledby={headingId}>
      <h2 id={headingId}>Not here?</h2>
      {!requested && (
        <>
          <p>We don&rsquo;t have every film yet. You can look further and add the one you mean.</p>
          <button type="button" className="btn" onClick={() => setRequested(true)}>
            Search everything for “{query}”
          </button>
        </>
      )}
      {loading && (
        <p className="note" role="status">
          Searching every film and series…
        </p>
      )}
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      {results && !loading && results.length === 0 && (
        <p role="status">Nothing called “{query}” anywhere. Check the spelling.</p>
      )}
      {results && results.length > 0 && (
        <>
          <p>Add the one you mean, then rate it.</p>
          <ul className="film-grid" aria-label="Films and series on TMDB">
            {results.map((item) => {
              const named = `${item.name}${item.year ? ` (${item.year})` : ""}`;
              return (
                <li key={keyOf(item)}>
                  <article className="film">
                    <Poster
                      title={{ name: item.name, poster_path: null, poster_url: item.poster_url }}
                    />
                    <h3 className="film-name">{item.name}</h3>
                    <p className="film-year">
                      {item.year}
                      {item.media_type === "tv" && (item.year ? ", series" : "Series")}
                    </p>
                    {item.title_id ? (
                      <Link
                        className="btn btn-small"
                        to={`/titles/${item.title_id}`}
                        aria-label={`Open ${named}`}
                      >
                        Open
                      </Link>
                    ) : (
                      <button
                        type="button"
                        className="btn btn-small"
                        disabled={adding !== null}
                        // Visible text first (WCAG 2.5.3), then which film it is.
                        aria-label={
                          adding === keyOf(item) ? `Adding… ${named}` : `Add and rate ${named}`
                        }
                        onClick={() => void add(item)}
                      >
                        {adding === keyOf(item) ? "Adding…" : "Add and rate"}
                      </button>
                    )}
                  </article>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </section>
  );
}
