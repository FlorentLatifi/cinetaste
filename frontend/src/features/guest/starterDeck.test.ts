import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Title } from "../../api/titles";
import { BATCH_SIZE } from "../onboarding/constants";
import { getStarterCards, liveOr, snapshotCards } from "./starterDeck";

/**
 * The bundled deck stands in for a sleeping API. It must be usable as it is,
 * and it must never replace a live answer that came in time.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

describe("snapshotCards", () => {
  it("has more than one page of distinct films, each with a poster", () => {
    const all = snapshotCards(100);

    expect(all.length).toBeGreaterThan(BATCH_SIZE);
    expect(new Set(all.map((t) => t.id)).size).toBe(all.length);
    for (const title of all) {
      expect(title.id).toMatch(UUID);
      expect(title.name).not.toBe("");
      expect(title.poster_path).toMatch(/^\//);
    }
  });

  it("pages: answered films are left out and the next ones move up", () => {
    const first = snapshotCards(5);
    const second = snapshotCards(5, first.map((t) => t.id));

    expect(second).toHaveLength(5);
    expect(first.map((t) => t.id)).not.toContain(second[0]?.id);
    expect(second[0]?.id).toBe(snapshotCards(6)[5]?.id);
  });
});

describe("liveOr", () => {
  const live = [{ id: "live" }] as Title[];
  const fallback = [{ id: "snapshot" }] as Title[];

  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  const after = <T,>(ms: number, settle: () => Promise<T>) =>
    new Promise<void>((resolve) => setTimeout(resolve, ms)).then(settle);

  it("prefers the live deck when it is quick", async () => {
    const result = liveOr(fallback, after(200, async () => live), 1_000);
    await vi.advanceTimersByTimeAsync(200);
    expect(await result).toBe(live);
  });

  it("stops waiting for a sleeping API", async () => {
    const result = liveOr(fallback, after(30_000, async () => live), 1_000);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(await result).toBe(fallback);
  });

  it("covers for an API that fails", async () => {
    expect(await liveOr(fallback, Promise.reject(new Error("502")))).toBe(fallback);
  });

  it("waits for the live deck once the copy has nothing left to show", async () => {
    const result = liveOr([], after(30_000, async () => live), 1_000);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(await result).toBe(live);
  });

  it("reports a failure when there is nothing to fall back on", async () => {
    await expect(liveOr([], Promise.reject(new Error("502")))).rejects.toThrow("502");
  });
});

describe("getStarterCards", () => {
  const down = () =>
    vi.stubGlobal("fetch", vi.fn(async () => new Response("<html>502</html>", { status: 502 })));

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("shows the bundled films on the live site when the API is down", async () => {
    vi.stubEnv("DEV", false);
    down();

    const cards = await getStarterCards({ limit: BATCH_SIZE });

    expect(cards).toEqual(snapshotCards(BATCH_SIZE));
  });

  it("never shows production ids against a local database", async () => {
    vi.stubEnv("DEV", true);
    down();

    await expect(getStarterCards({ limit: BATCH_SIZE })).rejects.toMatchObject({ code: "unavailable" });
  });
});
