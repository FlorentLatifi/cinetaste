import { RATING_DONE_LABELS } from "../features/taste/ratingScale";

export type FeedbackAction =
  | "like"
  | "dislike"
  | "watchlist"
  | "not_interested"
  | "watched"
  | "watched_liked"
  | "watched_disliked"
  | "mid"
  | "haven't_seen"
  | "rate_1"
  | "rate_2"
  | "rate_3"
  | "rate_4";

/**
 * What the undo toast says after each action. Ratings reuse the wording of the
 * button the person pressed (features/taste/ratingScale), so the confirmation
 * never sounds like a different rating was recorded.
 */
export const FEEDBACK_ACTION_LABELS: Record<FeedbackAction, string> = {
  like: "Liked",
  dislike: "Didn't like",
  watchlist: "On your watchlist",
  not_interested: "Not for you",
  watched: "Seen",
  watched_liked: "Seen and liked",
  watched_disliked: "Seen, didn't like it",
  ...RATING_DONE_LABELS,
};

/** "On your watchlist: Oldboy". */
export function toastMessage(action: FeedbackAction, name: string): string {
  return `${FEEDBACK_ACTION_LABELS[action]}: ${name}`;
}

export const ACTION_TOAST_MS = 8_000;

type Props = {
  message: string;
  undoBusy?: boolean;
  onUndo: () => void;
  onDismiss: () => void;
};

/** What just happened, with the way back, at the bottom of the screen. */
export function ActionToast({ message, undoBusy = false, onUndo, onDismiss }: Props) {
  return (
    <div className="toast" role="status" aria-live="polite">
      <p>{message}</p>
      <button type="button" className="toast-undo" disabled={undoBusy} onClick={onUndo}>
        {undoBusy ? "Undoing…" : "Undo"}
      </button>
      <button
        type="button"
        className="toast-close"
        aria-label="Dismiss notification"
        onClick={onDismiss}
      >
        <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
          <path d="M6 6l12 12M18 6L6 18" />
        </svg>
      </button>
    </div>
  );
}
