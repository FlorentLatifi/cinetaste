import { useEffect, useRef, useState } from "react";
import type { RecommendationItem } from "../api/titles";
import { POST_WATCH_RATINGS } from "../features/taste/ratingScale";
import { typeset } from "../lib/typeset";
import type { FeedbackAction } from "./ActionToast";
import { RatingIcon } from "./RatingIcon";

type Props = {
  item: RecommendationItem;
  onAct: (item: RecommendationItem, event: FeedbackAction) => void;
  /** Open the rating row (e.g. from the S shortcut). */
  ratingOpen?: boolean;
  onRatingOpenChange?: (open: boolean) => void;
  /** Announce the W / S / N shortcuts. Off where nothing listens for them. */
  shortcuts?: boolean;
};

/**
 * What you can do with a recommendation.
 *
 * Most picks are films the person has *not* seen, so the first question is
 * "do you want to watch it?", not "how would you rate it?". Rating is one
 * step away behind "Seen it" for the picks they already know.
 */
export function PickActions({
  item,
  onAct,
  ratingOpen,
  onRatingOpenChange,
  shortcuts = true,
}: Props) {
  const [localOpen, setLocalOpen] = useState(false);
  const open = ratingOpen ?? localOpen;
  const setOpen = onRatingOpenChange ?? setLocalOpen;
  const firstRating = useRef<HTMLButtonElement>(null);
  const seenButton = useRef<HTMLButtonElement>(null);
  const wasOpen = useRef(open);
  const name = item.title.name;

  useEffect(() => {
    if (open && !wasOpen.current) firstRating.current?.focus();
    if (!open && wasOpen.current) seenButton.current?.focus();
    wasOpen.current = open;
  }, [open]);

  if (open) {
    return (
      <div className="rate" role="group" aria-label={`Rate ${name}`}>
        <div className="rate-head">
          <p>How was it?</p>
          <button type="button" className="text-button" onClick={() => setOpen(false)}>
            Back
          </button>
        </div>
        <div className="rate-row">
          {POST_WATCH_RATINGS.map((option, i) => (
            <button
              key={option.event}
              ref={i === 0 ? firstRating : undefined}
              type="button"
              className="rate-btn"
              aria-label={`${option.label} — ${name}`}
              onClick={() => onAct(item, option.event)}
            >
              <RatingIcon event={option.event} />
              <span>{typeset(option.label)}</span>
            </button>
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="choice" role="group" aria-label={`Actions for ${name}`}>
      <button
        type="button"
        className="btn primary"
        aria-label={`Want to watch — ${name}`}
        aria-keyshortcuts={shortcuts ? "w" : undefined}
        onClick={() => onAct(item, "watchlist")}
      >
        Want to watch
      </button>
      <button
        ref={seenButton}
        type="button"
        className="btn"
        aria-label={`Seen it — rate ${name}`}
        aria-keyshortcuts={shortcuts ? "s" : undefined}
        aria-expanded={false}
        onClick={() => setOpen(true)}
      >
        Seen it
      </button>
      <button
        type="button"
        className="btn"
        aria-label={`Not for me — ${name}`}
        aria-keyshortcuts={shortcuts ? "n" : undefined}
        onClick={() => onAct(item, "not_interested")}
      >
        Not for me
      </button>
    </div>
  );
}
