import type { OnboardingReaction, RecommendationItem } from "../../api/titles";
import { isPositive } from "../onboarding/constants";
import { mergePicks, type StarterPicks } from "./mergePicks";

/**
 * The first picks a visitor sees, without waiting for a sleeping API.
 *
 * The API needs about half a minute to wake, and someone who taps three films
 * is done long before that. The films come from a copy (starterDeck.ts), so
 * the picks for them can too: the server ranked them ahead of time, and here
 * they are only put together. The live picks join the row when they arrive.
 *
 * Refresh both copies with `node scripts/snapshot-starter-deck.mjs`.
 */
export const STARTER_PICKS = 10;

/**
 * Loved films the copy has to know before it speaks. A third one found by
 * search isn't in it: its picks come with the live ones.
 */
const ENOUGH_TO_SPEAK = 2;

/** A file of its own: only someone who taps a film downloads it. */
export async function loadStarterPicks(): Promise<StarterPicks | null> {
  try {
    return (await import("./starterPicks.json")).default;
  } catch {
    // Offline, or a new version replaced the file: the live picks still come.
    return null;
  }
}

/** Empty when the copy knows too few of the films to speak for this person. */
export function picksFrom(
  copy: StarterPicks,
  reactions: readonly OnboardingReaction[],
  limit = STARTER_PICKS,
): RecommendationItem[] {
  const loved = reactions.filter((r) => isPositive(r.action)).map((r) => r.title_id);
  const known = loved.filter((id) => copy.picks[id]);
  if (known.length === 0 || known.length < Math.min(ENOUGH_TO_SPEAK, loved.length)) return [];
  return mergePicks(copy, known, new Set(reactions.map((r) => r.title_id)), limit);
}

export async function getStarterPicks(
  reactions: readonly OnboardingReaction[],
): Promise<RecommendationItem[]> {
  // The copy holds production ids, which a local database does not know.
  if (import.meta.env.DEV) return [];
  const copy = await loadStarterPicks();
  return copy ? picksFrom(copy, reactions) : [];
}

/** The live picks behind the ones on screen: nothing already there moves. */
export function joinPicks(
  shown: readonly RecommendationItem[],
  live: readonly RecommendationItem[],
  skip: ReadonlySet<string>,
): RecommendationItem[] {
  const have = new Set(shown.map((item) => item.title.id));
  return [...shown, ...live.filter(({ title }) => !have.has(title.id) && !skip.has(title.id))];
}
