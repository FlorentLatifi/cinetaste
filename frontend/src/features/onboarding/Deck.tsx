import type { ReactNode } from "react";
import type { OnboardingAction, Title } from "../../api/titles";
import { Poster } from "../../components/Poster";
import { RatingIcon } from "../../components/RatingIcon";
import { WaitingFrame } from "../../components/WaitingFrame";
import { posterSrc, yearOf } from "../../lib/poster";
import type { RatingEvent } from "../taste/ratingScale";
import { BATCH_SIZE, RATE_OPTIONS } from "./constants";
import { useOnboardingDeck, type ChosenFilm, type DeckMode } from "./useOnboardingDeck";

type Props = {
  mode: DeckMode;
  /** The heading and what goes with it, above the films. */
  children: ReactNode;
};

/**
 * A wall of posters to answer.
 *
 * A guest taps the films they love: one tap each, nothing to learn first. An
 * account answers on the four-step scale under each poster, because dislikes
 * teach the profile as much as likes do. Either way a poster left alone means
 * "haven't seen it" and costs nothing, and the bar at the bottom holds the
 * films chosen so far and the one button that matters.
 */
export function Deck({ mode, children }: Props) {
  const guest = mode === "guest";
  const deck = useOnboardingDeck(mode);

  /** The button goes away with its film, so the focus moves to the next one. */
  function remove(titleId: string) {
    deck.unrate(titleId);
    requestAnimationFrame(() => {
      // Already on another control. Safari gives a clicked button no focus, so
      // there it is on the page around it rather than on the body.
      if (document.activeElement?.matches("a, button, input, select")) return;
      const rest = document.querySelectorAll<HTMLElement>(".dock-film");
      (rest[rest.length - 1] ?? document.getElementById("films"))?.focus({ preventScroll: true });
    });
  }

  if (deck.submitting) {
    return (
      <WaitingFrame title="Working out your taste" loved={deck.chosen.slice(-3)}>
        Going through your films.
      </WaitingFrame>
    );
  }

  return (
    <>
      <section
        id="films"
        className={guest ? "deck deck-guest wrap" : "deck wrap"}
        aria-label="Choose films"
        tabIndex={-1}
      >
        {children}
        {deck.carriedCount > 0 && (
          <p className="deck-carried" role="status">
            {deck.carriedCount} answer{deck.carriedCount === 1 ? "" : "s"} came with you from
            before you signed up.{" "}
            <button type="button" className="text-button" onClick={deck.discardCarried}>
              Not yours? Start fresh
            </button>
          </p>
        )}

        {deck.loading ? (
          <DeckSkeleton />
        ) : deck.cards.length === 0 ? (
          <p className="note" role="alert">
            {deck.error || "No films to show yet. Try again in a minute."}
          </p>
        ) : (
          <ul className="deck-grid" aria-label="Films to rate">
            {deck.cards.map((title, index) => (
              <Tile
                key={title.id}
                title={title}
                simple={guest}
                eager={index < 6}
                answer={deck.reactionFor(title.id)}
                onRate={(action) => deck.rate(title, action)}
              />
            ))}
          </ul>
        )}

        {deck.cards.length > 0 && (
          <div className="deck-more">
            {deck.exhausted ? (
              <p className="note">That&rsquo;s every film in the deck.</p>
            ) : (
              <button
                type="button"
                className="btn"
                onClick={() => void deck.loadMore()}
                disabled={deck.loadingMore}
              >
                {deck.loadingMore ? "Loading…" : "Show more films"}
              </button>
            )}
          </div>
        )}
      </section>

      <Dock
        chosen={deck.chosen}
        needed={deck.minRatings}
        missingLikes={
          deck.ratedCount >= deck.minRatings
            ? Math.max(0, deck.minPositive - deck.positiveCount)
            : 0
        }
        ready={deck.canFinish}
        error={deck.cards.length > 0 ? deck.error : null}
        onRemove={remove}
        onFinish={() => void deck.finish()}
      />
    </>
  );
}

function DeckSkeleton() {
  return (
    <div className="skeleton" role="status">
      <p className="sr-only">Loading films</p>
      <ul className="deck-grid" aria-hidden="true">
        {Array.from({ length: BATCH_SIZE }, (_, i) => (
          <li key={i} className="tile">
            <span className="poster" />
            <span className="skeleton-line" />
            <span className="skeleton-line" />
          </li>
        ))}
      </ul>
    </div>
  );
}

const LEFT_TO_CHOOSE = ["", "One more", "Two more", "Three more", "Four more", "Five more", "Six more"];

/**
 * The films chosen so far, and the way on once there are enough: the cut
 * before it is made, with the place of the next film still open.
 */
function Dock({
  chosen,
  needed,
  missingLikes,
  ready,
  error,
  onRemove,
  onFinish,
}: {
  chosen: ChosenFilm[];
  needed: number;
  missingLikes: number;
  ready: boolean;
  error: string | null;
  onRemove: (titleId: string) => void;
  onFinish: () => void;
}) {
  if (chosen.length === 0) return null;
  const left = Math.max(0, needed - chosen.length);
  const shown = chosen.slice(-MAX_DOCK_FILMS);
  const status =
    missingLikes > 0
      ? `Now ${missingLikes === 1 ? "one" : missingLikes} you liked`
      : LEFT_TO_CHOOSE[left] || (left > 0 ? `${left} more` : "");

  return (
    <div className="dock cinema" role="region" aria-label="Your films">
      <div className="dock-inner wrap">
        <ul className="dock-films">
          {shown.map((film) => (
            <li key={film.id}>
              <button
                type="button"
                className="dock-film"
                onClick={() => onRemove(film.id)}
                aria-label={`Remove ${film.name || "this film"}`}
                title={film.name ? `Remove ${film.name}` : undefined}
              >
                {posterSrc({ poster_path: film.poster_path, poster_url: null }) ? (
                  <img
                    src={`https://image.tmdb.org/t/p/w92${film.poster_path}`}
                    alt=""
                    decoding="async"
                  />
                ) : (
                  <span aria-hidden="true">{film.name.slice(0, 1)}</span>
                )}
              </button>
            </li>
          ))}
          {Array.from({ length: Math.min(left, MAX_DOCK_FILMS - shown.length) }, (_, i) => (
            <li key={`empty-${i}`} className="dock-empty" aria-hidden="true" />
          ))}
        </ul>
        <span className="dock-cut" aria-hidden="true" />
        <p className="dock-status" aria-live="polite" aria-atomic="true">
          <span className="sr-only">
            {chosen.length} of {needed} chosen.{" "}
          </span>
          <span className={error ? "dock-error" : undefined}>{error ?? status}</span>
        </p>
        {ready && (
          <button type="button" className="btn primary dock-go" onClick={onFinish}>
            Show my picks
          </button>
        )}
      </div>
    </div>
  );
}

const MAX_DOCK_FILMS = 6;

function Tile({
  title,
  simple,
  eager,
  answer,
  onRate,
}: {
  title: Title;
  /** One tap for "I love this"; otherwise the four-step scale. */
  simple: boolean;
  eager: boolean;
  answer: OnboardingAction | undefined;
  onRate: (action: OnboardingAction) => void;
}) {
  const chosen = RATE_OPTIONS.find((o) => o.action === answer);

  const poster = (
    <>
      <Poster
        title={title}
        eager={eager}
        sizes={simple ? "(max-width: 40rem) 31vw, 200px" : "(max-width: 40rem) 46vw, 200px"}
      />
      {/* On the poster of a guest the heart is also the invitation: it shows
          under the pointer before the tap, and stays after it. */}
      {(chosen || simple) && (
        <span className="tile-mark" aria-hidden="true">
          <RatingIcon event={(chosen?.action ?? "rate_4") as RatingEvent} />
        </span>
      )}
    </>
  );

  return (
    <li className={chosen ? "tile is-chosen" : "tile"}>
      {simple ? (
        <button
          type="button"
          className="tile-poster"
          aria-pressed={Boolean(chosen)}
          aria-label={`Loved it — ${title.name}`}
          // Chosen with another rating (from a pick): the tap takes that back.
          onClick={() => onRate(chosen ? (chosen.action as OnboardingAction) : "rate_4")}
        >
          {poster}
        </button>
      ) : (
        <>
          {/* Tapping the poster is what people try first. The labelled button
              under it does the same, so this needs no name of its own. */}
          {/* oxlint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions */}
          <div className="tile-poster" onClick={() => onRate("rate_4")}>
            {poster}
          </div>
          <div className="tile-scale" role="group" aria-label={`Rate ${title.name}`}>
            {RATE_OPTIONS.map((option) => (
              <button
                key={option.action}
                type="button"
                className="tile-rate"
                aria-pressed={answer === option.action}
                aria-label={`${option.label} — ${title.name}`}
                title={option.label}
                onClick={() => onRate(option.action)}
              >
                <RatingIcon event={option.action as RatingEvent} />
              </button>
            ))}
          </div>
        </>
      )}
      <h3 className="tile-name">{title.name}</h3>
      <p className="tile-year">{yearOf(title)}</p>
    </li>
  );
}
