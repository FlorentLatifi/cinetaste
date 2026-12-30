import { ApiError } from "../../api/client";
import { searchGuestFilms } from "../../api/guest";
import { retryWhileUnavailable } from "../../api/retry";
import type { Title } from "../../api/titles";

/**
 * Search as someone types, for a visitor whose film isn't on the front page.
 * One call per pause in the typing; the next letter cancels it.
 */

/** Long enough that a word typed at speed sends one request, not one a letter. */
export const SEARCH_DELAY_MS = 300;
/** The API's own limits (POST /guest/search). */
export const MIN_LETTERS = 2;
export const MAX_LETTERS = 80;
/** By then it is the server waking up, not the search taking its time. */
const SLOW_AFTER_MS = 4_000;
/**
 * A search dropped here still runs on the server and keeps its place there, so
 * someone typing can find it busy with their own letters. One more try.
 */
const BUSY_AGAIN_MS = 2_000;

export type FilmSearchState =
  | { step: "idle" }
  | { step: "short" }
  | { step: "searching" }
  | { step: "waking" }
  | { step: "done"; asked: string; films: Title[] }
  | { step: "failed"; message: string };

export function tidyQuery(typed: string): string {
  return typed.trim().replace(/\s+/g, " ");
}

/**
 * Report how the search for `typed` is going, until the returned function is
 * called. After that nothing more is reported and nothing more is sent.
 */
export function startFilmSearch(
  typed: string,
  report: (state: FilmSearchState) => void,
): () => void {
  const asked = tidyQuery(typed);
  // Characters as the API counts them: one emoji is one, not two.
  if ([...asked].length < MIN_LETTERS) {
    report({ step: asked ? "short" : "idle" });
    return () => undefined;
  }

  const cancel = new AbortController();
  let slow: ReturnType<typeof setTimeout> | undefined;
  const say = (state: FilmSearchState) => {
    if (!cancel.signal.aborted) report(state);
  };

  const later = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
  const send = () => {
    // The words may have changed while waiting to ask again.
    cancel.signal.throwIfAborted();
    return searchGuestFilms(asked, cancel.signal);
  };
  const sendPastBusy = async () => {
    try {
      return await send();
    } catch (err) {
      if (!(err instanceof ApiError) || err.code !== "guest_search_busy") throw err;
      await later(BUSY_AGAIN_MS);
      return send();
    }
  };

  const pause = setTimeout(async () => {
    say({ step: "searching" });
    slow = setTimeout(() => say({ step: "waking" }), SLOW_AFTER_MS);
    try {
      // Safe to repeat: the request stores nothing.
      const { items } = await retryWhileUnavailable(sendPastBusy, (ms) => {
        say({ step: "waking" });
        return later(ms);
      });
      // A proxy or a sign-in page for the Wi-Fi can answer 200 with something else.
      if (!Array.isArray(items)) throw new Error("Not a list of films");
      say({ step: "done", asked, films: items });
    } catch (err) {
      say({ step: "failed", message: failureMessage(err) });
    } finally {
      clearTimeout(slow);
    }
  }, SEARCH_DELAY_MS);

  return () => {
    cancel.abort();
    clearTimeout(pause);
    clearTimeout(slow);
  };
}

function failureMessage(err: unknown): string {
  if (!(err instanceof ApiError)) return "The search didn't go through.";
  if (err.status === 429) return "That's a lot of searches. Wait a minute, then try again.";
  return err.message;
}

/** The one line under the field, also what a screen reader hears. */
export function searchStatus(state: FilmSearchState): string {
  switch (state.step) {
    case "idle":
      return "";
    case "short":
      return "Type at least two letters.";
    case "searching":
      return "Searching…";
    case "waking":
      return "Waking the server. The first visit of the day can take half a minute.";
    case "done": {
      const count = state.films.length;
      if (count === 0) {
        return `Nothing here called “${state.asked}”. Check the spelling. If it’s right, we don’t have that one yet: with a free account you can add it.`;
      }
      return `${count} ${count === 1 ? "result" : "results"} for “${state.asked}”`;
    }
    case "failed":
      return state.message;
  }
}
