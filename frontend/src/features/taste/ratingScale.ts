/**
 * The rating scale, defined once.
 *
 * The picks, the film page, onboarding and the undo message all used different
 * words for the same button ("Good" / "I like it so much" / "Rated I like it so
 * much"), which made the product feel inconsistent and the confirmation look
 * like it recorded something else.
 *
 * Event names are the API contract (see backend app/domain/taste_signals.py);
 * only the wording lives here, and the drawing in components/RatingIcon.
 */
import type { FeedbackAction } from "../../components/ActionToast";

export type RatingEvent =
  | "rate_4"
  | "rate_3"
  | "rate_2"
  | "mid"
  | "rate_1"
  | "haven't_seen";

export type RatingOption = {
  event: RatingEvent;
  /** Button text. */
  label: string;
  /** How the action is confirmed ("Loved it: Arrival"). */
  done: string;
};

/** Best first. Every event the API may send back, also the ones no button gives any more. */
export const RATING_SCALE: readonly RatingOption[] = [
  { event: "rate_4", label: "Loved it", done: "Loved it" },
  { event: "rate_3", label: "Really liked it", done: "Really liked it" },
  { event: "rate_2", label: "Liked it", done: "Liked it" },
  { event: "mid", label: "It was ok", done: "It was ok" },
  { event: "haven't_seen", label: "Haven't seen it", done: "Not seen" },
  { event: "rate_1", label: "Didn't like it", done: "Didn't like it" },
] as const;

/**
 * The quick scale, worst → best: four steps, one tap each.
 *
 * Used wherever someone rates a film they have seen (onboarding, "Seen it",
 * the film page). Five steps made "Liked it" and "Really liked
 * it" a coin toss that told the profile little; four distinct answers are
 * faster to choose and carry the same signal. "Liked it" (rate_2) is still a
 * valid event, so older ratings keep their meaning.
 */
export const ONBOARDING_RATINGS: readonly RatingOption[] = [
  "rate_1",
  "mid",
  "rate_3",
  "rate_4",
].map((event) => RATING_SCALE.find((o) => o.event === event)!);

/** The "How was it?" row, worst → best. */
export const POST_WATCH_RATINGS = ONBOARDING_RATINGS;

export const RATING_DONE_LABELS = Object.fromEntries(
  RATING_SCALE.map((o) => [o.event, o.done]),
) as Record<RatingEvent, string>;

export function ratingLabel(event: FeedbackAction): string | undefined {
  return RATING_SCALE.find((o) => o.event === event)?.label;
}
