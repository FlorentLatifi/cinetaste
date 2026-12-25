import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { ActionToast } from "../components/ActionToast";
import { LoadFailed } from "../components/LoadFailed";
import { PickActions } from "../components/PickActions";
import { PickCarousel } from "../components/PickCarousel";
import { WaitingFrame } from "../components/WaitingFrame";
import { WatchRegion } from "../components/WatchRegion";
import { useForYouQueue } from "../features/for-you/useForYouQueue";
import { useLovedFilms } from "../features/for-you/useLovedFilms";
import { useAvailability } from "../features/watch/useAvailability";

export function HomePage() {
  const {
    needsOnboarding,
    items,
    error,
    loading,
    welcome,
    toast,
    undoBusy,
    leaving,
    act,
    undoLast,
    dismissToast,
    reload,
    round,
  } = useForYouQueue();

  const { films: loved } = useLovedFilms({ enabled: !needsOnboarding, round });

  // A ref, not state: the shortcut listener must see the card in view at the
  // moment of the keypress, not as of the last render.
  const active = useRef(0);
  // Which card has its rating row open, so the S shortcut and the button agree.
  const [ratingFor, setRatingFor] = useState<string | null>(null);
  const onActiveChange = useCallback((i: number) => {
    active.current = i;
  }, []);

  useEffect(() => {
    if (loading || needsOnboarding || items.length === 0) return;

    function onKeyDown(e: KeyboardEvent) {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      ) {
        return;
      }
      const item = items[Math.min(active.current, items.length - 1)];
      if (!item) return;
      const key = e.key.toLowerCase();
      if (key === "w") {
        e.preventDefault();
        void act(item, "watchlist");
      } else if (key === "n") {
        e.preventDefault();
        void act(item, "not_interested");
      } else if (key === "s") {
        e.preventDefault();
        setRatingFor(item.title.id);
      } else if (key === "escape" && ratingFor) {
        setRatingFor(null);
      } else if (key === "u" && toast && !undoBusy) {
        e.preventDefault();
        void undoLast();
      }
    }

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [items, loading, needsOnboarding, act, toast, undoBusy, undoLast, ratingFor]);

  const { region, setRegion, items: availability } = useAvailability(
    items.map((i) => i.title.id),
  );

  if (needsOnboarding) {
    return (
      <section className="empty">
        <h1>First, six films you&rsquo;ve seen</h1>
        <p>Your picks are built from them. It takes about a minute.</p>
        <Link className="btn primary" to="/onboarding">
          Choose films
        </Link>
      </section>
    );
  }

  if (loading) {
    return (
      <WaitingFrame
        title={welcome?.fromOnboarding ? "Finding your first picks" : "Finding tonight\u2019s picks"}
        loved={loved.slice(0, 3)}
      >
        Finding something for tonight.
      </WaitingFrame>
    );
  }

  return (
    <section className="tonight cinema" aria-labelledby="tonight-heading">
      <header className="tonight-head wrap">
        <h1 id="tonight-heading">Picks for tonight</h1>
        <p role={welcome?.fromOnboarding ? "status" : undefined}>
          {welcome?.fromOnboarding
            ? `From the ${welcome.ratingsCount ?? ""} films you rated.`.replace("  ", " ")
            : "From everything you\u2019ve rated so far."}{" "}
          <Link to="/account">See your taste</Link>
        </p>
      </header>

      {error && items.length === 0 && (
        <LoadFailed what={"tonight\u2019s picks"} message={error} onRetry={reload}>
          <Link className="btn" to="/watchlist">
            Open your watchlist
          </Link>
        </LoadFailed>
      )}

      {error && items.length > 0 && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}

      {!error && items.length === 0 && (
        <div className="empty" role="status">
          <h2>That&rsquo;s all of them</h2>
          <p>Everything you just told us counts. The next picks are built from it.</p>
          <div className="empty-actions">
            <button type="button" className="btn primary" onClick={reload}>
              New picks
            </button>
            <Link className="btn" to="/watchlist">
              Open your watchlist
            </Link>
          </div>
        </div>
      )}

      {items.length > 0 && (
        <>
          <PickCarousel
            items={items}
            label="Your picks"
            loved={loved}
            linkToDetail
            leavingIds={leaving}
            onActiveChange={onActiveChange}
            region={region}
            availability={availability}
            renderActions={(item) => (
              <PickActions
                item={item}
                onAct={(it, event) => {
                  setRatingFor(null);
                  void act(it, event);
                }}
                ratingOpen={ratingFor === item.title.id}
                onRatingOpenChange={(open) => setRatingFor(open ? item.title.id : null)}
              />
            )}
          />
          <div className="tonight-foot wrap">
            <p className="keys-hint">
              <span className="sr-only">Keyboard shortcuts: </span>
              <kbd>←</kbd> <kbd>→</kbd> browse, <kbd>W</kbd> want to watch, <kbd>S</kbd> seen it,{" "}
              <kbd>N</kbd> not for me, <kbd>U</kbd> undo
            </p>
            <WatchRegion region={region} onChange={setRegion} />
          </div>
        </>
      )}

      {toast && (
        <ActionToast
          message={toast.message}
          undoBusy={undoBusy}
          onUndo={() => void undoLast()}
          onDismiss={dismissToast}
        />
      )}
    </section>
  );
}
