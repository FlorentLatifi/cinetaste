import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { Link } from "react-router-dom";
import type { Availability } from "../api/availability";
import type { RecommendationItem } from "../api/titles";
import { citedFilms, type LovedFilm } from "../lib/citation";
import { stillSrc } from "../lib/still";
import { yearOf } from "../lib/poster";
import { Cut } from "./Cut";
import { Facts } from "./Facts";
import { Headline } from "./Headline";
import { Reason } from "./Reason";
import { Stage } from "./Stage";
import { Story } from "./Story";
import { WatchLine } from "./WatchLine";

type Props = {
  items: RecommendationItem[];
  /** Accessible name for the whole carousel. */
  label: string;
  /** The films this person loved, for the pictures beside each reason. */
  loved?: readonly LovedFilm[];
  /** Per-card controls. Receives the card's index for focus bookkeeping. */
  renderActions: (item: RecommendationItem, index: number) => ReactNode;
  /** Open the detail page from the still (signed-in only). */
  linkToDetail?: boolean;
  /** Title ids animating out after an action. */
  leavingIds?: ReadonlySet<string>;
  /** Reports the card in view. */
  onActiveChange?: (index: number) => void;
  /** The country for "where to watch", and what is known about each title there. */
  region?: string | null;
  availability?: Record<string, Availability | null>;
};

/** The one sentence a card shows. Older answers from the API have no subtitle. */
export function pickLine(item: RecommendationItem): string {
  return item.subtitle || item.reasons[0]?.message || "";
}

/**
 * Tonight's picks, one film at a time.
 *
 * Native scroll-snap does the swiping, so touch, trackpad and mouse all work
 * without a gesture library. On a phone the next film shows at the edge; on
 * a wide screen the row of small stills underneath shows the whole evening.
 *
 * Swiping only browses. Deciding is always an explicit button, because a
 * gesture that both scrolls and judges records opinions nobody meant to give.
 */
export function PickCarousel({
  items,
  label,
  loved = [],
  renderActions,
  linkToDetail = false,
  leavingIds,
  onActiveChange,
  region = null,
  availability = {},
}: Props) {
  const trackRef = useRef<HTMLOListElement>(null);
  const stripRef = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState(0);
  const shownIds = useRef<string[]>([]);
  // Films acted on and taken out of the row, in case one is put back.
  const removedIds = useRef<Set<string>>(new Set());
  const frame = useRef<number | null>(null);
  // Mirrors `active` for handlers that must not wait for a re-render.
  const activeRef = useRef(0);
  // While a button or arrow key is scrolling to a card, the scroll events on
  // the way there describe cards being passed, not the one chosen. Without
  // this, a keypress mid-animation could act on the wrong pick.
  const target = useRef<{ index: number; until: number } | null>(null);

  const cards = useCallback(
    () => Array.from(trackRef.current?.children ?? []) as HTMLElement[],
    [],
  );

  const nearestIndex = useCallback(() => {
    const track = trackRef.current;
    if (!track) return 0;
    const start = track.getBoundingClientRect().left;
    let best = 0;
    let bestDistance = Number.POSITIVE_INFINITY;
    cards().forEach((card, i) => {
      const distance = Math.abs(card.getBoundingClientRect().left - start);
      if (distance < bestDistance) {
        best = i;
        bestDistance = distance;
      }
    });
    return best;
  }, [cards]);

  // Reported synchronously, not from an effect: the page's shortcut keys read
  // it from a native listener, which an effect can lag behind by a keypress.
  const select = useCallback(
    (index: number) => {
      activeRef.current = index;
      setActive(index);
      onActiveChange?.(index);
    },
    [onActiveChange],
  );

  const onScroll = useCallback(() => {
    if (frame.current !== null) return;
    frame.current = requestAnimationFrame(() => {
      frame.current = null;
      const nearest = nearestIndex();
      const pending = target.current;
      if (pending) {
        // Arrived, or the person grabbed the row and swiped elsewhere.
        if (nearest === pending.index || Date.now() > pending.until) {
          target.current = null;
        } else {
          return;
        }
      }
      select(nearest);
    });
  }, [nearestIndex, select]);

  useEffect(
    () => () => {
      if (frame.current !== null) cancelAnimationFrame(frame.current);
    },
    [],
  );

  const goTo = useCallback(
    (index: number, { focus = false, instant = false } = {}) => {
      const list = cards();
      if (list.length === 0) return;
      const clamped = Math.max(0, Math.min(index, list.length - 1));
      const card = list[clamped];
      const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
      card.scrollIntoView({
        behavior: reduce || instant ? "auto" : "smooth",
        block: "nearest",
        inline: "start",
      });
      target.current = { index: clamped, until: Date.now() + 900 };
      select(clamped);
      if (focus) {
        card.querySelector<HTMLElement>(".pick-title")?.focus({ preventScroll: true });
      }
    },
    [cards, select],
  );

  // A card was acted on and removed: the one that slid into its place is the
  // natural next thing to look at, so it gets focus and the counter follows.
  // One put back (Undo) is what the person asked for, so the row returns to it:
  // the browser alone would stay on the card it was showing.
  useLayoutEffect(() => {
    const ids = items.map((item) => item.title.id);
    const returned = ids.findIndex((id) => removedIds.current.has(id));
    const shrank = ids.length < shownIds.current.length;
    for (const id of shownIds.current) {
      if (!ids.includes(id)) removedIds.current.add(id);
    }
    shownIds.current = ids;
    if (returned >= 0) {
      removedIds.current.delete(ids[returned]);
      // Firefox moves the row to the card it was showing once it next lays the
      // page out, which would undo the move below. Measuring makes it do so now.
      trackRef.current?.getBoundingClientRect();
      goTo(returned, { focus: true, instant: true });
    } else if (shrank && items.length > 0) {
      const index = Math.min(active, items.length - 1);
      cards()[index]?.querySelector<HTMLElement>(".pick-title")?.focus({ preventScroll: true });
      select(index);
    }
  }, [items, active, cards, select, goTo]);

  // Keep the current small still in view, without moving the page.
  useEffect(() => {
    const strip = stripRef.current;
    const thumb = strip?.children[active] as HTMLElement | undefined;
    if (!strip || !thumb) return;
    strip.scrollTo({ left: thumb.offsetLeft - strip.clientWidth / 2 + thumb.clientWidth / 2 });
  }, [active, items.length]);

  const onKeyDown = useCallback(
    (e: KeyboardEvent<HTMLElement>) => {
      const el = e.target as HTMLElement;
      if (el.closest("input, textarea, select")) return;
      // From the card last chosen, not the one the animation is passing.
      if (e.key === "ArrowRight") {
        e.preventDefault();
        goTo(activeRef.current + 1, { focus: true });
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        goTo(activeRef.current - 1, { focus: true });
      }
    },
    [goTo],
  );

  return (
    // Arrow keys bubble up from the focusable controls inside; the section itself takes no focus.
    // oxlint-disable-next-line jsx-a11y/no-noninteractive-element-interactions
    <section
      className="picks bleed"
      aria-roledescription="carousel"
      aria-label={label}
      onKeyDown={onKeyDown}
    >
      <ol className="picks-track" ref={trackRef} onScroll={onScroll}>
        {items.map((item, index) => (
          <PickCard
            key={item.title.id}
            item={item}
            index={index}
            total={items.length}
            near={Math.abs(index - active) <= 1}
            loved={loved}
            linkToDetail={linkToDetail}
            leaving={leavingIds?.has(item.title.id) ?? false}
            region={region}
            availability={availability[item.title.id]}
            actions={renderActions(item, index)}
          />
        ))}
      </ol>

      <div className="picks-nav">
        <button
          type="button"
          className="picks-arrow"
          onClick={() => goTo(active - 1, { focus: true })}
          disabled={active <= 0}
          aria-label="Previous pick"
        >
          <Chevron />
        </button>
        <p className="picks-position" aria-live="polite" aria-atomic="true">
          <strong>{Math.min(active + 1, items.length)}</strong> of {items.length}
        </p>
        <button
          type="button"
          className="picks-arrow picks-arrow-next"
          onClick={() => goTo(active + 1, { focus: true })}
          disabled={active >= items.length - 1}
          aria-label="Next pick"
        >
          <Chevron />
        </button>
      </div>

      {/* A shortcut for the mouse. The arrows and arrow keys do the same, so
          it stays out of the tab order instead of adding twenty stops. */}
      <div className="picks-strip" ref={stripRef} aria-hidden="true">
        {items.map((item, index) => (
          <button
            key={item.title.id}
            type="button"
            tabIndex={-1}
            className={index === active ? "picks-thumb is-current" : "picks-thumb"}
            title={item.title.name}
            onClick={() => goTo(index)}
          >
            {stillSrc(item.title) && (
              <img
                src={stillSrc(item.title)?.replace("/w780/", "/w300/")}
                alt=""
                loading="lazy"
                decoding="async"
                draggable={false}
                onError={(event) => {
                  event.currentTarget.style.visibility = "hidden";
                }}
              />
            )}
          </button>
        ))}
      </div>
    </section>
  );
}

function Chevron() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path d="M15 5l-7 7 7 7" />
    </svg>
  );
}

function PickCard({
  item,
  index,
  total,
  near,
  loved,
  linkToDetail,
  leaving,
  region,
  availability,
  actions,
}: {
  item: RecommendationItem;
  index: number;
  total: number;
  /** In view, or one step away from it. */
  near: boolean;
  loved: readonly LovedFilm[];
  linkToDetail: boolean;
  leaving: boolean;
  region: string | null;
  availability: Availability | null | undefined;
  actions: ReactNode;
}) {
  const { title, reasons } = item;
  const year = yearOf(title);
  const line = pickLine(item);
  // Said beside the title only when the line itself is about something else.
  const gem = reasons.findIndex((r) => r.code === "hidden_gem") > 0;
  const stretch = reasons.findIndex((r) => r.code === "discovery") > 0;
  const aside = gem ? "little known" : stretch ? "not your usual" : null;

  const films = citedFilms(line, loved);
  const picture = <Cut title={title} loved={films} priority={index === 0} soon={near} />;

  return (
    <Stage
      as="li"
      paired={films.length > 0}
      className={leaving ? "pick pick-leaving" : "pick"}
      aria-roledescription="slide"
      aria-label={`${index + 1} of ${total}: ${title.name}`}
    >
      {linkToDetail ? (
        <Link
          to={`/titles/${title.id}`}
          // The film, its reason and the films behind it go along, so the page
          // opens with the frame this one shows.
          state={{ title, line, loved: films }}
          className="pick-frame"
        >
          <span className="sr-only">
            Open {title.name}
            {year ? ` (${year})` : ""}
          </span>
          {picture}
        </Link>
      ) : (
        <div className="pick-frame">{picture}</div>
      )}

      <h2 className="pick-title stage-title" tabIndex={-1}>
        <Headline>{title.name}</Headline>
      </h2>
      {line && <Reason>{line}</Reason>}
      <div className="stage-info">
        <Facts title={title}>
          <span className="sr-only"> out of 10 by TMDB users</span>
          {aside && `, ${aside}`}
        </Facts>
        <WatchLine region={region} availability={availability} />
        {actions}
      </div>
      {title.overview && <Story name={title.name} text={title.overview} />}
    </Stage>
  );
}
