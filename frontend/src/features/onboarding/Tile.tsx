import type { OnboardingAction, Title } from "../../api/titles";
import { Poster } from "../../components/Poster";
import { RatingIcon } from "../../components/RatingIcon";
import { yearOf } from "../../lib/poster";
import type { RatingEvent } from "../taste/ratingScale";
import { RATE_OPTIONS } from "./constants";

/** One film to answer, on the wall of posters or among a guest's search results. */
export function Tile({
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

/** The shape of the films on their way, so nothing moves when they arrive. */
export function TileSkeletons({ count }: { count: number }) {
  return (
    <ul className="deck-grid" aria-hidden="true">
      {Array.from({ length: count }, (_, i) => (
        <li key={i} className="tile">
          <span className="poster" />
          <span className="skeleton-line" />
          <span className="skeleton-line" />
        </li>
      ))}
    </ul>
  );
}
