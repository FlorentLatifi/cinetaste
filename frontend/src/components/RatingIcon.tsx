import type { RatingEvent } from "../features/taste/ratingScale";

const THUMB =
  "M7 21H4.5a1.5 1.5 0 0 1-1.5-1.5v-7A1.5 1.5 0 0 1 4.5 11H7m0 10V11m0 10h9.3a2 2 0 0 0 1.95-1.56l1.56-7A2 2 0 0 0 17.86 10H13.5l.9-4.3A2.25 2.25 0 0 0 12.2 3L7 11";
const HEART =
  "M12 20.5S3.5 15.4 3.5 9.3A4.8 4.8 0 0 1 12 6.3a4.8 4.8 0 0 1 8.5 3c0 6.1-8.5 11.2-8.5 11.2Z";

/**
 * One thumb that turns: down, level, up. Then a heart.
 *
 * Emoji did this before, and every phone and computer draws them differently.
 * Drawn here, the four steps look like one scale everywhere.
 */
export function RatingIcon({ event }: { event: RatingEvent }) {
  const turn = event === "rate_1" ? "rotate(180 12 12)" : event === "mid" ? "rotate(90 12 12)" : undefined;
  return (
    <svg className="rating-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path d={event === "rate_4" ? HEART : THUMB} transform={turn} />
    </svg>
  );
}
