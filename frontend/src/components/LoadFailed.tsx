import type { ReactNode } from "react";

type Props = {
  /** What the person was trying to see, e.g. "your watchlist". */
  what: string;
  message: string;
  onRetry: () => void;
  /** Another way on, when retrying is not what they want. */
  children?: ReactNode;
};

/**
 * A failed load with a way out of it.
 *
 * Recoverable failures are the common case (a dropped connection, an API
 * still waking up), so the recovery belongs on screen next to what went wrong.
 */
export function LoadFailed({ what, message, onRetry, children }: Props) {
  return (
    <div className="empty" role="alert">
      <h2>{what.charAt(0).toUpperCase() + what.slice(1)} didn&rsquo;t load</h2>
      <p>{message}</p>
      <div className="empty-actions">
        <button type="button" className="btn primary" onClick={onRetry}>
          Try again
        </button>
        {children}
      </div>
    </div>
  );
}
