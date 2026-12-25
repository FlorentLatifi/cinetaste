import { apiFetch } from "./client";
import { retryWhileUnavailable } from "./retry";
import type { OnboardingReaction, RecommendationItem, Title } from "./titles";

/**
 * Guest mode: no token is sent and nothing is stored server-side. The answers
 * travel with each request; the browser keeps them (features/guest/guestDraft)
 * so they can be replayed into onboarding if the guest signs up.
 */
export function getGuestCards(opts?: { limit?: number; exclude?: string[] }) {
  const params = new URLSearchParams();
  if (opts?.limit) params.set("limit", String(opts.limit));
  for (const id of opts?.exclude ?? []) params.append("exclude", id);
  const qs = params.toString();
  return apiFetch<{ items: Title[] }>(`/guest/cards${qs ? `?${qs}` : ""}`, {}, null);
}

/** Three rows of posters on a phone, one on a wide screen. The API allows ten. */
const SEARCH_RESULTS = 9;

/** By POST: what someone types must not end up in an address or a request log. */
export function searchGuestFilms(q: string, signal: AbortSignal) {
  return apiFetch<{ items: Title[] }>(
    "/guest/search",
    { method: "POST", body: JSON.stringify({ q, limit: SEARCH_RESULTS }), signal },
    null,
  );
}

export function getGuestRecommendations(reactions: OnboardingReaction[], limit = 20) {
  // Safe to repeat: the request stores nothing.
  return retryWhileUnavailable(() =>
    apiFetch<{ items: RecommendationItem[] }>(
      "/guest/recommendations",
      { method: "POST", body: JSON.stringify({ reactions, limit }) },
      null,
    ),
  );
}
