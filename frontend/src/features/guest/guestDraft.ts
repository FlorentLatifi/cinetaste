/**
 * What a guest did before signing up, kept in this browser so none of it is
 * lost: their card answers become onboarding answers, and the picks they
 * saved land in their watchlist.
 *
 * localStorage rather than sessionStorage on purpose: the email-confirmation
 * link opens in a new tab, and sessionStorage is per tab. It holds movie
 * opinions only — no identity — and expires after a week.
 */
import type { OnboardingAction, OnboardingReaction, Title } from "../../api/titles";
import { isRating } from "../onboarding/constants";

const KEY = "cinetaste.guestDraft.v1";
const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
// Mirrors the server's bound on /onboarding/complete.
const MAX_REACTIONS = 80;
const MAX_SAVED = 50;

const ACTIONS: ReadonlySet<string> = new Set<OnboardingAction>([
  "haven't_seen",
  "not_interested",
  "mid",
  "rate_1",
  "rate_2",
  "rate_3",
  "rate_4",
]);

/** Enough about an answered film to show it again without asking the API. */
export type FilmLabel = { name: string; poster_path: string | null };

export type GuestDraft = {
  reactions: OnboardingReaction[];
  /** Title ids the guest wanted to watch. */
  saved: string[];
  /** The answered films by title id. An older draft has none. */
  films: Record<string, FilmLabel>;
  savedAt: number;
};

const EMPTY: GuestDraft = { reactions: [], saved: [], films: {}, savedAt: 0 };

function storage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    // Private mode, blocked site data: the draft is a convenience, never a
    // requirement, so everything below degrades to "nothing saved".
    return null;
  }
}

function isReaction(value: unknown): value is OnboardingReaction {
  if (!value || typeof value !== "object") return false;
  const r = value as Record<string, unknown>;
  return typeof r.title_id === "string" && typeof r.action === "string" && ACTIONS.has(r.action);
}

function readFilms(value: unknown): Record<string, FilmLabel> {
  if (!value || typeof value !== "object") return {};
  const films: Record<string, FilmLabel> = {};
  for (const [id, raw] of Object.entries(value as Record<string, unknown>)) {
    const film = raw as Partial<FilmLabel> | null;
    if (typeof film?.name !== "string") continue;
    // The path ends up in an image address, so only TMDb's own form is kept.
    const path = typeof film.poster_path === "string" && film.poster_path.startsWith("/");
    films[id] = { name: film.name, poster_path: path ? film.poster_path! : null };
  }
  return films;
}

export function loadGuestDraft(now = Date.now()): GuestDraft {
  const store = storage();
  if (!store) return EMPTY;
  try {
    const raw = store.getItem(KEY);
    if (!raw) return EMPTY;
    const parsed = JSON.parse(raw) as Partial<GuestDraft>;
    const savedAt = typeof parsed.savedAt === "number" ? parsed.savedAt : 0;
    if (now - savedAt > MAX_AGE_MS) {
      store.removeItem(KEY);
      return EMPTY;
    }
    return {
      reactions: (Array.isArray(parsed.reactions) ? parsed.reactions : [])
        .filter(isReaction)
        .slice(-MAX_REACTIONS),
      saved: (Array.isArray(parsed.saved) ? parsed.saved : [])
        .filter((id): id is string => typeof id === "string")
        .slice(-MAX_SAVED),
      films: readFilms(parsed.films),
      savedAt,
    };
  } catch {
    return EMPTY;
  }
}

export function saveGuestDraft(
  draft: Pick<GuestDraft, "reactions" | "saved"> & { films?: GuestDraft["films"] },
  now = Date.now(),
): void {
  const store = storage();
  if (!store) return;
  // One answer per title, the latest; the server applies the same rule.
  const byTitle = new Map<string, OnboardingReaction>();
  for (const r of draft.reactions) {
    byTitle.delete(r.title_id);
    byTitle.set(r.title_id, r);
  }
  const reactions = [...byTitle.values()].slice(-MAX_REACTIONS);
  // Labels passed in are added to the ones already kept, for answered films only.
  const known = { ...loadGuestDraft(now).films, ...draft.films };
  const value: GuestDraft = {
    reactions,
    saved: [...new Set(draft.saved)].slice(-MAX_SAVED),
    films: Object.fromEntries(
      reactions.filter((r) => known[r.title_id]).map((r) => [r.title_id, known[r.title_id]]),
    ),
    savedAt: now,
  };
  try {
    store.setItem(KEY, JSON.stringify(value));
  } catch {
    // Quota or blocked storage: losing the draft is acceptable.
  }
}

export function clearGuestDraft(): void {
  try {
    storage()?.removeItem(KEY);
  } catch {
    // Nothing to do.
  }
}

/** "I love this film", said on the film's own page instead of on the wall. */
export function loveAsGuest(film: Pick<Title, "id" | "name" | "poster_path">): void {
  const draft = loadGuestDraft();
  saveGuestDraft({
    reactions: [...draft.reactions, { title_id: film.id, action: "rate_4" }],
    saved: draft.saved,
    films: { [film.id]: { name: film.name, poster_path: film.poster_path } },
  });
}

/** How many films are still missing for picks once this one is rated too. */
export function filmsLeftAfter(draft: GuestDraft, titleId: string, needed: number): number {
  const others = draft.reactions.filter((r) => isRating(r.action) && r.title_id !== titleId);
  return Math.max(0, needed - 1 - others.length);
}

/** The films the guest liked, in the order they were chosen. */
export function likedFilms(draft: GuestDraft = loadGuestDraft()): FilmLabel[] {
  return draft.reactions
    .filter((r) => r.action === "rate_4" || r.action === "rate_3" || r.action === "rate_2")
    .map((r) => draft.films[r.title_id])
    .filter((film): film is FilmLabel => Boolean(film?.name));
}

export function likedFilmNames(draft: GuestDraft = loadGuestDraft()): string[] {
  return likedFilms(draft).map((film) => film.name);
}

export function hasGuestDraft(draft: GuestDraft = loadGuestDraft()): boolean {
  return draft.reactions.length > 0 || draft.saved.length > 0;
}
