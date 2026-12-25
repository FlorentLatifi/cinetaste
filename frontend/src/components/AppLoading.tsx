import { EmptyFrame } from "./EmptyFrame";

type Props = {
  /** The first request is taking long enough that silence is worse than a sentence. */
  slow?: boolean;
  /** We gave up waiting. */
  failed?: boolean;
  onRetry?: () => void;
};

/**
 * What the app shows while it works out whether you are signed in.
 *
 * The API sleeps on its free tier and takes the better part of a minute to
 * wake. A bare spinner for that long reads as broken, so after a few seconds
 * this says what is actually happening. The request is left running, because
 * it is about to succeed: cancelling at five seconds would turn a slow start
 * into a failure.
 */
export function AppLoading({ slow, failed, onRetry }: Props) {
  if (failed) {
    return (
      <div className="boot cinema" role="alert">
        <EmptyFrame as="h1" line="We can’t reach CineTaste.">
          <p>The server didn&rsquo;t answer. Check your connection, or try again in a minute.</p>
          {onRetry && (
            <button type="button" className="btn primary" onClick={onRetry}>
              Try again
            </button>
          )}
        </EmptyFrame>
      </div>
    );
  }

  return (
    <div className="boot cinema" role="status" aria-live="polite">
      <EmptyFrame
        waiting
        line={
          slow ? "Waking the server. The first visit of the day can take half a minute." : "One moment."
        }
      />
    </div>
  );
}
