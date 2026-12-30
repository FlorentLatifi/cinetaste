import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  SEARCH_DELAY_MS,
  searchStatus,
  startFilmSearch,
  tidyQuery,
  type FilmSearchState,
} from "./searchAsYouType";

/**
 * What the front page's search sends, and what it says while it waits. The real
 * API client runs; only fetch is stood in for.
 */

const film = { id: "a", name: "The Matrix" };

type Sent = { url: string; body: { q: string; limit: number }; signal: AbortSignal };

let sent: Sent[];
let states: FilmSearchState[];

const report = (state: FilmSearchState) => states.push(state);
const steps = () => states.map((state) => state.step);
const answer = (status: number, body: unknown) =>
  Promise.resolve(
    new Response(JSON.stringify(body), {
      status,
      headers: { "Content-Type": "application/json" },
    }),
  );

/** Each request gets the next answer; the last one serves all that follow. */
function stubApi(...answers: ((signal: AbortSignal) => Promise<Response>)[]) {
  vi.stubGlobal(
    "fetch",
    vi.fn((url: string, init: RequestInit) => {
      sent.push({ url, body: JSON.parse(String(init.body)), signal: init.signal! });
      return answers[Math.min(sent.length, answers.length) - 1](init.signal!);
    }),
  );
}

const found = () => answer(200, { items: [film] });
/** An API that holds the request, as a sleeping one does, until it is dropped. */
const held = (signal: AbortSignal) =>
  new Promise<Response>((_resolve, reject) => {
    signal.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")));
  });
/** The host's answer while the API is not up: no error body of our own. */
const hostDown = () => answer(502, "Bad gateway");

beforeEach(() => {
  sent = [];
  states = [];
  vi.useFakeTimers();
  stubApi(found);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("tidyQuery", () => {
  it("drops the spaces that don't change what is asked", () => {
    expect(tidyQuery("  the   matrix  ")).toBe("the matrix");
  });
});

describe("startFilmSearch", () => {
  it("waits for a pause in the typing, then posts the words", async () => {
    startFilmSearch("the matrix", report);

    await vi.advanceTimersByTimeAsync(SEARCH_DELAY_MS - 1);
    expect(sent).toEqual([]);

    await vi.advanceTimersByTimeAsync(1);
    expect(sent).toHaveLength(1);
    expect(sent[0].url).toBe("/api/v1/guest/search");
    expect(sent[0].body).toEqual({ q: "the matrix", limit: 9 });
    expect(states.at(-1)).toEqual({ step: "done", asked: "the matrix", films: [film] });
  });

  it("sends one request for letters typed in a hurry", async () => {
    for (const typed of ["th", "the", "the m"]) {
      const stop = startFilmSearch(typed, report);
      await vi.advanceTimersByTimeAsync(SEARCH_DELAY_MS - 100);
      if (typed !== "the m") stop();
    }
    await vi.advanceTimersByTimeAsync(SEARCH_DELAY_MS);

    expect(sent.map((request) => request.body.q)).toEqual(["the m"]);
  });

  it("cancels the request on its way, and says nothing more about it", async () => {
    stubApi(held);
    const stop = startFilmSearch("matrix", report);
    await vi.advanceTimersByTimeAsync(SEARCH_DELAY_MS);

    stop();
    await vi.advanceTimersByTimeAsync(10_000);

    expect(sent[0].signal.aborted).toBe(true);
    expect(steps()).toEqual(["searching"]);
  });

  it.each([
    ["", "idle"],
    ["   ", "idle"],
    ["m", "short"],
    [" m ", "short"],
    ["🎬", "short"],
  ])("sends nothing for %j", async (typed, step) => {
    startFilmSearch(typed, report);
    await vi.advanceTimersByTimeAsync(SEARCH_DELAY_MS * 2);

    expect(sent).toEqual([]);
    expect(steps()).toEqual([step]);
  });

  it("says the server is waking when the answer is slow to come", async () => {
    stubApi(held);
    startFilmSearch("matrix", report);
    await vi.advanceTimersByTimeAsync(SEARCH_DELAY_MS + 4_000);

    expect(steps()).toEqual(["searching", "waking"]);
  });

  it("asks again while the host says the API isn't there", async () => {
    stubApi(hostDown, hostDown, found);
    startFilmSearch("matrix", report);
    await vi.advanceTimersByTimeAsync(SEARCH_DELAY_MS + 15_000);

    expect(sent).toHaveLength(3);
    expect(steps()).toContain("waking");
    expect(steps().at(-1)).toBe("done");
  });

  it("stops asking once the words have changed", async () => {
    stubApi(hostDown);
    const stop = startFilmSearch("matrix", report);
    await vi.advanceTimersByTimeAsync(SEARCH_DELAY_MS);

    stop();
    await vi.advanceTimersByTimeAsync(60_000);

    expect(sent).toHaveLength(1);
  });

  it("says in plain words that there were too many searches", async () => {
    stubApi(() => answer(429, { code: "rate_limited", message: "Too many requests." }));
    startFilmSearch("matrix", report);
    await vi.advanceTimersByTimeAsync(SEARCH_DELAY_MS);

    expect(states.at(-1)).toEqual({
      step: "failed",
      message: "That's a lot of searches. Wait a minute, then try again.",
    });
  });

  const busy = () =>
    answer(503, { code: "guest_search_busy", message: "Search is busy right now." });

  it("asks once more when the search is busy", async () => {
    stubApi(busy, found);
    startFilmSearch("matrix", report);
    await vi.advanceTimersByTimeAsync(SEARCH_DELAY_MS + 2_000);

    expect(sent).toHaveLength(2);
    expect(steps()).toEqual(["searching", "done"]);
  });

  it("passes on what the API says when it is still busy, and stops asking", async () => {
    stubApi(busy);
    startFilmSearch("matrix", report);
    await vi.advanceTimersByTimeAsync(SEARCH_DELAY_MS + 30_000);

    expect(sent).toHaveLength(2);
    expect(states.at(-1)).toEqual({ step: "failed", message: "Search is busy right now." });
  });

  it.each([
    ["a sign-in page", "<html>portal</html>"],
    ["half a list", '{"items":[{"id":'],
    ["no list", "{}"],
  ])("fails, rather than breaking the page, on a 200 that is %s", async (_what, body) => {
    stubApi(() => Promise.resolve(new Response(body, { status: 200 })));
    startFilmSearch("matrix", report);
    await vi.advanceTimersByTimeAsync(SEARCH_DELAY_MS);

    expect(states.at(-1)).toEqual({ step: "failed", message: "The search didn't go through." });
  });

  it("says the server could not be reached when the connection fails", async () => {
    stubApi(() => Promise.reject(new TypeError("Failed to fetch")));
    startFilmSearch("matrix", report);
    await vi.advanceTimersByTimeAsync(SEARCH_DELAY_MS);

    expect(states.at(-1)).toEqual({
      step: "failed",
      message: "Could not reach the server. Check your connection.",
    });
  });
});

describe("searchStatus", () => {
  const done = (count: number): FilmSearchState => ({
    step: "done",
    asked: "matrix",
    films: Array.from({ length: count }, () => ({ ...film }) as never),
  });

  it.each([
    [{ step: "idle" }, ""],
    [{ step: "short" }, "Type at least two letters."],
    [{ step: "searching" }, "Searching…"],
    [done(1), "1 result for “matrix”"],
    [done(4), "4 results for “matrix”"],
    [
      done(0),
      "Nothing here called “matrix”. Check the spelling. If it’s right, we don’t have that one yet: with a free account you can add it.",
    ],
    [{ step: "failed", message: "No." }, "No."],
  ] as [FilmSearchState, string][])("says %j as %j", (state, line) => {
    expect(searchStatus(state)).toBe(line);
  });

  it("explains a long wait", () => {
    expect(searchStatus({ step: "waking" })).toContain("half a minute");
  });
});
