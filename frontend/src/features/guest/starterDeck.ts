import { apiHasAnswered } from "../../api/client";
import { getGuestCards } from "../../api/guest";
import type { Title } from "../../api/titles";
import snapshot from "./starterDeck.json";

/**
 * The first films a visitor sees, without waiting for a sleeping API.
 *
 * The API's free instance needs about half a minute to wake, and until then
 * there would be nothing to tap. The deck is curated and hardly changes, so a
 * copy ships with the app: choosing three films takes some of the time the API
 * needs to be ready for them.
 *
 * The live deck still wins whenever it is quick, so the copy going out of date
 * can only ever affect a visit that would otherwise have been a spinner.
 * Refresh it with `node scripts/snapshot-starter-deck.mjs`.
 */
const LIVE_HEAD_START_MS = 1_000;

/** Longer once the API has answered something: it is awake, only working. */
const AWAKE_HEAD_START_MS = 4_000;

export function liveHeadStart(): number {
  return apiHasAnswered() ? AWAKE_HEAD_START_MS : LIVE_HEAD_START_MS;
}

type SnapshotCard = Pick<Title, "id" | "name" | "release_date" | "poster_path">;

function toTitle(card: SnapshotCard): Title {
  return {
    media_type: "movie",
    overview: null,
    runtime: null,
    popularity: 0,
    vote_average: 0,
    backdrop_path: null,
    original_language: null,
    genres: [],
    poster_url: null,
    ...card,
  };
}

export function snapshotCards(limit: number, exclude: readonly string[] = []): Title[] {
  const skip = new Set(exclude);
  return snapshot
    .filter((card) => !skip.has(card.id))
    .slice(0, limit)
    .map(toTitle);
}

/** `live` if it answers in time, otherwise `fallback`. An empty fallback is no fallback. */
export async function liveOr<T>(
  fallback: T[],
  live: Promise<T[]>,
  headStartMs = LIVE_HEAD_START_MS,
): Promise<T[]> {
  if (fallback.length === 0) return live;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<T[]>((resolve) => {
    timer = setTimeout(() => resolve(fallback), headStartMs);
  });
  try {
    return await Promise.race([live, late]);
  } catch {
    return fallback;
  } finally {
    clearTimeout(timer);
  }
}

export async function getStarterCards(opts: {
  limit: number;
  exclude?: string[];
}): Promise<Title[]> {
  const live = getGuestCards(opts).then((data) => data.items);
  // The copy holds production ids, which a local database does not know.
  if (import.meta.env.DEV) return live;
  return liveOr(snapshotCards(opts.limit, opts.exclude), live);
}
