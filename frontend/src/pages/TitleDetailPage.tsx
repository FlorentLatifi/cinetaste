import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation, useNavigate, useParams } from "react-router-dom";
import { ApiError } from "../api/client";
import * as titlesApi from "../api/titles";
import type { Credit, Title, TitleDetail } from "../api/titles";
import {
  ActionToast,
  ACTION_TOAST_MS,
  toastMessage,
  type FeedbackAction,
} from "../components/ActionToast";
import { Cut } from "../components/Cut";
import { EmptyFrame } from "../components/EmptyFrame";
import { FilmTile } from "../components/FilmTile";
import { Headline } from "../components/Headline";
import { LoadFailed } from "../components/LoadFailed";
import { PageTitle } from "../components/PageTitle";
import { Portrait } from "../components/Portrait";
import { RatingIcon } from "../components/RatingIcon";
import { Reason } from "../components/Reason";
import { Stage } from "../components/Stage";
import { WaitingFrame } from "../components/WaitingFrame";
import { useAuth } from "../features/auth/AuthContext";
import { POST_WATCH_RATINGS, ratingLabel, type RatingEvent } from "../features/taste/ratingScale";
import {
  canClearFromToggle,
  NO_STATUS,
  offersNotForMe,
  offersSkipRating,
  offersWatchlist,
  statusAfter,
  undoRequests,
  type ViewerStatus,
} from "../features/taste/titleStatus";
import { WhereToWatch } from "../features/watch/WhereToWatch";
import type { LovedFilm } from "../lib/citation";
import { describeTitle, filmList } from "../lib/describe";
import { columnStretch } from "../lib/headlineShape";
import { yearOf } from "../lib/poster";
import { typeset } from "../lib/typeset";

/** What a page that links here already knows, so the film is there at once. */
type Passed = { title?: Title; line?: string; loved?: LovedFilm[] } | null;

function people(credits: Credit[]) {
  const crew = credits.filter((c) => c.credit_type === "crew");
  const withJob = (jobs: string[]) => [
    ...new Set(crew.filter((c) => jobs.includes((c.job || "").toLowerCase())).map((c) => c.name)),
  ];
  return {
    cast: credits.filter((c) => c.credit_type === "cast").slice(0, 8),
    directors: withJob(["director"]),
    creators: withJob(["creator"]),
    writers: withJob(["writer", "screenplay"]),
  };
}

/** "loved it", "it was ok"… for a rated title, or null. */
function ratedLabel(status: ViewerStatus): string | null {
  if (status.rating) return ratingLabel(status.rating as FeedbackAction) ?? null;
  // Opinions recorded without the rating scale (feed shortcuts, older events).
  if (status.state === "like") return "Liked it";
  if (status.state === "dislike") return "Didn't like it";
  if (status.state === "rated") return "Rated";
  if (status.state === "watched") return "no rating";
  return null;
}

export function TitleDetailPage() {
  const { titleId } = useParams<{ titleId: string }>();
  const { accessToken } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [detail, setDetail] = useState<TitleDetail | null>(null);
  const [similar, setSimilar] = useState<Title[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [reloadKey, setReloadKey] = useState(0);
  const [loadFailure, setLoadFailure] = useState<ApiError | null>(null);
  const [busy, setBusy] = useState(false);
  // What the viewer has already done with this title, as the API reports it.
  const [status, setStatus] = useState<ViewerStatus>(NO_STATUS);
  // The status before the last action, so Undo can put it back exactly.
  const [undoTo, setUndoTo] = useState<ViewerStatus | null>(null);
  const [rateOpen, setRateOpen] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [undoBusy, setUndoBusy] = useState(false);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const rateFirstRef = useRef<HTMLButtonElement>(null);

  const passed = location.state as Passed;
  const preview = passed?.title && passed.title.id === titleId ? passed.title : null;
  // The reason belongs to the pick that was opened, not to the film: from a
  // grid or a link there is none.
  const line = preview ? passed?.line : undefined;
  const loved = (line && passed?.loved) || [];
  const current = detail && detail.id === titleId ? detail : null;
  const title: Title | null = current ?? preview;

  useEffect(() => {
    return () => {
      if (toastTimer.current) clearTimeout(toastTimer.current);
    };
  }, []);

  useEffect(() => {
    if (!accessToken || !titleId) return;
    let cancelled = false;
    setLoading(true);
    setSimilar([]);
    setStatus(NO_STATUS);
    setUndoTo(null);
    setRateOpen(false);
    setToast(null);
    setError(null);
    setLoadFailure(null);
    (async () => {
      try {
        const data = await titlesApi.getTitle(accessToken, titleId);
        if (cancelled) return;
        setDetail(data);
        setStatus({ state: data.my_state ?? null, rating: data.my_rating ?? null });
        try {
          const sims = await titlesApi.getSimilarTitles(accessToken, titleId, 10);
          if (!cancelled) setSimilar(sims);
        } catch {
          if (!cancelled) setSimilar([]);
        }
      } catch (err) {
        if (!cancelled) {
          setLoadFailure(
            err instanceof ApiError ? err : new ApiError(0, "unknown", "Something went wrong."),
          );
          setDetail(null);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [accessToken, titleId, reloadKey]);

  const who = useMemo(() => people(current?.credits ?? []), [current?.credits]);

  function dismissToast() {
    if (toastTimer.current) {
      clearTimeout(toastTimer.current);
      toastTimer.current = null;
    }
    setToast(null);
  }

  function showToast(message: string) {
    if (toastTimer.current) clearTimeout(toastTimer.current);
    setToast(message);
    toastTimer.current = setTimeout(() => {
      setToast(null);
      toastTimer.current = null;
    }, ACTION_TOAST_MS);
  }

  async function act(event: FeedbackAction | "clear") {
    if (!accessToken || !current || busy) return;
    // `clear` drops every earlier event for the title, rating included. The
    // toggles that send it are only rendered without a rating; this is the
    // backstop so no button can ever erase one.
    if (event === "clear" && !canClearFromToggle(status)) return;
    setBusy(true);
    setError(null);
    const before = status;
    try {
      await titlesApi.interact(accessToken, current.id, event);
      setStatus(statusAfter(before, event));
      setRateOpen(false);
      if (event === "clear") {
        setUndoTo(null);
        dismissToast();
      } else {
        setUndoTo(before);
        showToast(toastMessage(event, current.name));
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "That didn't save. Try again.");
    } finally {
      setBusy(false);
    }
  }

  function openRatePanel() {
    setRateOpen(true);
    setError(null);
    requestAnimationFrame(() => rateFirstRef.current?.focus());
  }

  /** Put back exactly what was there before the last action. */
  async function undoLast() {
    if (!accessToken || !current || !undoTo || undoBusy) return;
    setUndoBusy(true);
    setError(null);
    // What the server holds so far, so a half-finished undo is shown as it is.
    let reached = status;
    try {
      // Usually one request (re-send what was there). `clear` is only used to
      // step back from a rating to an unrated state, never to erase a rating.
      for (const event of undoRequests(undoTo, status)) {
        await titlesApi.interact(accessToken, current.id, event);
        reached = statusAfter(reached, event);
      }
      setStatus(undoTo);
      setUndoTo(null);
      setRateOpen(false);
      dismissToast();
    } catch (err) {
      setStatus(reached);
      setError(err instanceof ApiError ? err.message : "Undo didn't work. Try again.");
    } finally {
      setUndoBusy(false);
    }
  }

  if (!loading && !current) {
    // A 404 means the film is not in the catalog and retrying cannot help.
    // Anything else (a timeout, a 500, a dropped connection) is worth another
    // attempt, and "not found" would be a lie about it.
    if (loadFailure && loadFailure.status !== 404) {
      return (
        <LoadFailed
          what="this film"
          message={loadFailure.message}
          onRetry={() => setReloadKey((n) => n + 1)}
        >
          <Link className="btn" to="/">
            Tonight&rsquo;s picks
          </Link>
        </LoadFailed>
      );
    }
    return (
      <div className="boot cinema">
        <PageTitle>Film not found</PageTitle>
        <EmptyFrame as="h1" line="This film isn’t here.">
          <p>It may have been removed. Search for it by name, or go back to tonight&rsquo;s picks.</p>
          <div className="boot-actions">
            <Link className="btn primary" to="/search">
              Search
            </Link>
            <Link className="btn" to="/">
              Tonight&rsquo;s picks
            </Link>
          </div>
        </EmptyFrame>
      </div>
    );
  }

  if (!title) {
    return <WaitingFrame title="Loading the film">One moment.</WaitingFrame>;
  }

  const year = yearOf(title);
  const rated = ratedLabel(status);
  const themes = (current?.keywords ?? []).slice(0, 6);

  return (
    <article className="title-page" aria-busy={loading || undefined}>
      <PageTitle>{year ? `${title.name} (${year})` : title.name}</PageTitle>

      <div className="title-stage cinema">
        <div className="wrap">
          <button
            type="button"
            className="title-back"
            // Opened straight from a link there is nothing to go back to.
            onClick={() => (location.key === "default" ? navigate("/") : navigate(-1))}
          >
            <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
              <path d="M15 5l-7 7 7 7" />
            </svg>
            Back
          </button>
        </div>

        <div className="bleed">
          <Stage paired={loved.length > 0}>
            <Cut title={title} loved={loved} priority />
            <h1 className="stage-title">
              <Headline>{title.name}</Headline>
            </h1>
            {line && <Reason>{line}</Reason>}

            <div className="stage-info">
              <p className="stage-facts">
                {describeTitle(title)}
                {title.vote_average > 0 && (
                  <>
                    . <span className="nowrap">Rated {title.vote_average.toFixed(1)}</span>
                    <span className="sr-only"> out of 10</span> on TMDB
                  </>
                )}
                .
              </p>

              <div className="choice" role="group" aria-label={`Actions for ${title.name}`}>
                {offersWatchlist(status) && (
                  <button
                    type="button"
                    className={status.state === "watchlist" ? "btn is-on" : "btn primary"}
                    disabled={busy || !current}
                    aria-pressed={status.state === "watchlist"}
                    aria-label={
                      status.state === "watchlist"
                        ? `On your watchlist — remove ${title.name}`
                        : `Want to watch — ${title.name}`
                    }
                    onClick={() => void act(status.state === "watchlist" ? "clear" : "watchlist")}
                  >
                    {status.state === "watchlist" ? "On your watchlist" : "Want to watch"}
                  </button>
                )}
                <button
                  type="button"
                  className={rated ? "btn is-on" : "btn"}
                  disabled={busy || !current}
                  aria-expanded={rateOpen}
                  aria-controls={rateOpen ? "title-rate" : undefined}
                  onClick={() => (rateOpen ? setRateOpen(false) : openRatePanel())}
                >
                  {rated ? `Seen it: ${rated.charAt(0).toLowerCase()}${rated.slice(1)}` : "Seen it"}
                  <span className="sr-only"> — rate {title.name}</span>
                </button>
                {offersNotForMe(status) && (
                  <button
                    type="button"
                    className={status.state === "not_interested" ? "btn is-on" : "btn"}
                    disabled={busy || !current}
                    aria-pressed={status.state === "not_interested"}
                    aria-label={
                      status.state === "not_interested"
                        ? `Not for you — undo for ${title.name}`
                        : `Not for me — ${title.name}`
                    }
                    onClick={() =>
                      void act(status.state === "not_interested" ? "clear" : "not_interested")
                    }
                  >
                    {status.state === "not_interested" ? "Not for you" : "Not for me"}
                  </button>
                )}
              </div>

              {rateOpen && (
                <div id="title-rate" className="rate" role="group" aria-label={`Rate ${title.name}`}>
                  <div className="rate-head">
                    <p>How was it?</p>
                    {offersSkipRating(status) && (
                      <button
                        type="button"
                        className="text-button"
                        disabled={busy}
                        onClick={() => void act("watched")}
                      >
                        Seen it, no rating
                      </button>
                    )}
                  </div>
                  <div className="rate-row">
                    {POST_WATCH_RATINGS.map((option, i) => (
                      <button
                        key={option.event}
                        ref={i === 0 ? rateFirstRef : undefined}
                        type="button"
                        className="rate-btn"
                        disabled={busy}
                        aria-pressed={status.rating === option.event}
                        aria-label={`${option.label} — ${title.name}`}
                        onClick={() => void act(option.event)}
                      >
                        <RatingIcon event={option.event as RatingEvent} />
                        <span>{typeset(option.label)}</span>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {error && (
                <p className="form-error" role="alert">
                  {error}
                </p>
              )}
            </div>

            <p className="stage-story">
              {title.overview || "Nobody has written a summary of this one yet."}
            </p>
          </Stage>
        </div>
      </div>

      <div className="title-more wrap">
        {titleId && <WhereToWatch accessToken={accessToken} titleId={titleId} />}

        {current && (
          <section className="title-credits" aria-labelledby="credits-heading">
            <h2 id="credits-heading">Who made it</h2>
            <dl className="rows">
              <CreditRow label="Directed by" names={who.directors} />
              <CreditRow label="Created by" names={who.creators} />
              <CreditRow label="Written by" names={who.writers} />
              <CreditRow label="Themes" names={themes} />
            </dl>
          </section>
        )}
      </div>

      {who.cast.length > 0 && (
        <section className="title-section wrap" aria-labelledby="cast-heading">
          <h2 id="cast-heading">Cast</h2>
          <ul className="cast">
            {who.cast.map((c) => (
              <li key={`${c.name}-${c.character || c.billing_order}`}>
                <Portrait name={c.name} src={c.profile_url} />
                <p className="cast-name" style={{ fontStretch: `${columnStretch(c.name)}%` }}>
                  {c.name}
                </p>
                {c.character && <p className="cast-role">{c.character}</p>}
              </li>
            ))}
          </ul>
        </section>
      )}

      {similar.length > 0 && (
        <section className="title-section wrap" aria-labelledby="similar-heading">
          <h2 id="similar-heading">More like this</h2>
          <ul className="film-row">
            {similar.map((t) => (
              <li key={t.id}>
                <FilmTile title={t} headingLevel="h3" />
              </li>
            ))}
          </ul>
        </section>
      )}

      {toast && (
        <ActionToast
          message={toast}
          undoBusy={undoBusy}
          onUndo={() => void undoLast()}
          onDismiss={dismissToast}
        />
      )}
    </article>
  );
}

function CreditRow({ label, names }: { label: string; names: string[] }) {
  if (names.length === 0) return null;
  return (
    <div>
      <dt>{label}</dt>
      <dd>{filmList(names, 6)}</dd>
    </div>
  );
}
