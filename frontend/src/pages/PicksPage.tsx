import { useCallback, useEffect, useRef, useState } from "react";
import { Helmet } from "react-helmet-async";
import { Link, Navigate, useNavigate } from "react-router-dom";
import { ApiError } from "../api/client";
import { getGuestRecommendations } from "../api/guest";
import type { OnboardingReaction, RecommendationItem } from "../api/titles";
import {
  ACTION_TOAST_MS,
  ActionToast,
  toastMessage,
  type FeedbackAction,
} from "../components/ActionToast";
import { LoadFailed } from "../components/LoadFailed";
import { PickActions } from "../components/PickActions";
import { PickCarousel } from "../components/PickCarousel";
import { PublicHeader } from "../components/PublicHeader";
import { SiteFooter } from "../components/SiteFooter";
import { WaitingFrame } from "../components/WaitingFrame";
import { WatchRegion } from "../components/WatchRegion";
import {
  likedFilms,
  loadGuestDraft,
  saveGuestDraft,
  type GuestDraft,
} from "../features/guest/guestDraft";
import { liveHeadStart, liveOr } from "../features/guest/starterDeck";
import { getStarterPicks, joinPicks } from "../features/guest/starterPicks";
import {
  GUEST_MIN_POSITIVE,
  GUEST_MIN_RATINGS,
  isPositive,
  isRating,
} from "../features/onboarding/constants";
import { POST_WATCH_RATINGS } from "../features/taste/ratingScale";
import { useAvailability } from "../features/watch/useAvailability";
import { filmList } from "../lib/describe";

function hasEnough(draft: GuestDraft): boolean {
  const ratings = draft.reactions.filter((r) => isRating(r.action));
  return (
    ratings.length >= GUEST_MIN_RATINGS &&
    ratings.filter((r) => isPositive(r.action)).length >= GUEST_MIN_POSITIVE
  );
}

/** The last answer, with everything needed to take it back. */
type Done = { item: RecommendationItem; index: number; before: GuestDraft; message: string };

/**
 * Picks for someone without an account, from the films they tapped.
 *
 * Its own address, so Back returns to the films, a reload keeps the evening,
 * and the visitor count shows how many people got this far. Nothing is stored
 * on the server: the answers live in this browser and go into the account if
 * they create one.
 */
export function PicksPage() {
  const navigate = useNavigate();
  // The films these picks came from. Read once: what happens on the cards
  // adds to the draft, but the line above them should not keep changing.
  const [start] = useState(loadGuestDraft);
  // The pictures beside the reasons do follow: new picks can cite a new answer.
  const [loved, setLoved] = useState(() => likedFilms(start));
  const [items, setItems] = useState<RecommendationItem[] | null>(null);
  const [savedCount, setSavedCount] = useState(start.saved.length);
  const [leaving, setLeaving] = useState<ReadonlySet<string>>(new Set());
  const [done, setDone] = useState<Done | null>(null);
  // A second tap while the card fades out must not answer again.
  const answering = useRef(new Set<string>());
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const enough = hasEnough(start);
  const { region, setRegion, items: availability } = useAvailability(
    items?.map((i) => i.title.id) ?? [],
  );

  useEffect(() => {
    if (!enough) return;
    let cancelled = false;
    setItems(null);
    setError(null);
    (async () => {
      const draft = loadGuestDraft();
      setLoved(likedFilms(draft));
      const live = getGuestRecommendations(draft.reactions, 20).then((data) => data.items);
      live.catch(() => undefined); // Reported below, once the copy has been looked at.
      try {
        const ready = await getStarterPicks(draft.reactions);
        const first = await liveOr(ready, live, liveHeadStart());
        if (cancelled) return;
        // Saved picks are not answers, so either source may offer them again.
        setItems(joinPicks([], first, new Set(draft.saved)));
        if (first !== ready) return;

        const late = await live.catch(() => []);
        if (cancelled) return;
        // By now some of the picks on screen may have been answered or saved.
        const now = loadGuestDraft();
        const done = new Set([...now.saved, ...now.reactions.map((r) => r.title_id)]);
        setItems((prev) => prev && joinPicks(prev, late, done));
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof ApiError ? err.message : "The picks didn't arrive. Try again.");
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [enough, attempt]);

  const ready = items !== null;
  useEffect(() => {
    if (ready) headingRef.current?.focus();
  }, [ready]);

  useEffect(() => {
    if (!done) return;
    const timer = setTimeout(() => setDone(null), ACTION_TOAST_MS);
    return () => clearTimeout(timer);
  }, [done]);

  const remove = useCallback(async (titleId: string) => {
    setLeaving((prev) => new Set(prev).add(titleId));
    await new Promise((r) => setTimeout(r, 180));
    setItems((prev) => prev?.filter((i) => i.title.id !== titleId) ?? prev);
    setLeaving((prev) => {
      const next = new Set(prev);
      next.delete(titleId);
      return next;
    });
  }, []);

  const answer = useCallback((item: RecommendationItem, action: OnboardingReaction["action"]) => {
    const draft = loadGuestDraft();
    const { id, name, poster_path } = item.title;
    saveGuestDraft({
      reactions: [...draft.reactions, { title_id: id, action }],
      saved: draft.saved.filter((s) => s !== id),
      films: { [id]: { name, poster_path } },
    });
  }, []);

  const onPickAction = useCallback(
    async (item: RecommendationItem, event: FeedbackAction) => {
      if (answering.current.has(item.title.id)) return;
      const before = loadGuestDraft();
      const index = items?.indexOf(item) ?? 0;
      if (event === "watchlist") {
        saveGuestDraft({ reactions: before.reactions, saved: [...before.saved, item.title.id] });
        setSavedCount(loadGuestDraft().saved.length);
      } else if (event === "not_interested") {
        answer(item, "not_interested");
      } else {
        const rating = POST_WATCH_RATINGS.find((option) => option.event === event);
        if (!rating) return;
        answer(item, rating.event as OnboardingReaction["action"]);
      }
      answering.current.add(item.title.id);
      await remove(item.title.id);
      answering.current.delete(item.title.id);
      // There is no watchlist without an account, only what this browser keeps.
      const message =
        event === "watchlist" ? `Saved: ${item.title.name}` : toastMessage(event, item.title.name);
      setDone({ item, index, before, message });
    },
    [answer, items, remove],
  );

  const undo = useCallback(() => {
    if (!done) return;
    saveGuestDraft(done.before);
    setSavedCount(done.before.saved.length);
    setItems((prev) => prev && [...prev.slice(0, done.index), done.item, ...prev.slice(done.index)]);
    setDone(null);
  }, [done]);

  if (!enough) return <Navigate to="/" replace />;

  const chosen = likedFilms(start);
  const from = chosen.map((film) => film.name);

  return (
    <div className="page">
      <Helmet>
        <title>Picks for tonight | CineTaste</title>
      </Helmet>
      <a className="skip-link" href="#main-content">
        Skip to main content
      </a>
      <PublicHeader />

      <main
        id="main-content"
        // While waiting the whole page is dark, not only the column of picks.
        className={items === null && !error ? undefined : "tonight cinema"}
        tabIndex={-1}
      >
        {error ? (
          <LoadFailed what="your picks" message={error} onRetry={() => setAttempt((n) => n + 1)}>
            <Link className="btn" to="/">
              Change films
            </Link>
          </LoadFailed>
        ) : items === null ? (
          <WaitingFrame title="Finding picks for you" loved={chosen.slice(-3)}>
            {from.length > 0 ? `Finding films for someone who loves ${filmList(from)}.` : "Finding your films."}
          </WaitingFrame>
        ) : (
          <>
            <header className="tonight-head wrap">
              <h1 ref={headingRef} tabIndex={-1}>
                Picks for tonight
              </h1>
              <p>
                {from.length > 0 ? `From ${filmList(from)}.` : "From the films you chose."}{" "}
                <button type="button" className="text-button" onClick={() => navigate("/")}>
                  Change<span className="sr-only"> films</span>
                </button>
              </p>
            </header>

            {items.length > 0 ? (
              <PickCarousel
                items={items}
                label="Your picks"
                loved={loved}
                leavingIds={leaving}
                region={region}
                availability={availability}
                renderActions={(item) => (
                  <PickActions item={item} onAct={onPickAction} shortcuts={false} />
                )}
              />
            ) : (
              <div className="empty" role="status">
                <h2>That&rsquo;s all of them</h2>
                <p>What you passed on counts too. The next picks leave it out.</p>
                <button
                  type="button"
                  className="btn primary"
                  onClick={() => setAttempt((n) => n + 1)}
                >
                  More picks
                </button>
              </div>
            )}

            <div className="tonight-foot wrap">
              <aside className="keep" aria-label="Keep your picks">
                <p>
                  {savedCount > 0 ? (
                    <>
                      <strong>{savedCount} saved</strong>, only in this browser. An account keeps{" "}
                      {savedCount === 1 ? "it" : "them"} and remembers your taste.
                    </>
                  ) : (
                    <>An account remembers your taste, so tomorrow&rsquo;s picks are better.</>
                  )}
                </p>
                <Link className="btn" to="/register">
                  Create a free account
                </Link>
              </aside>
              <WatchRegion region={region} onChange={setRegion} />
            </div>
          </>
        )}
      </main>
      <SiteFooter />
      {done && (
        <ActionToast message={done.message} onUndo={undo} onDismiss={() => setDone(null)} />
      )}
    </div>
  );
}
