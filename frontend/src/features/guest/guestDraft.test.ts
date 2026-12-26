import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  clearGuestDraft,
  filmsLeftAfter,
  hasGuestDraft,
  likedFilmNames,
  likedFilms,
  loadGuestDraft,
  loveAsGuest,
  saveGuestDraft,
} from "./guestDraft";

/**
 * The draft is how a guest's answers survive sign-up, so the failure modes
 * that matter are: losing it too early, keeping it forever, and trusting
 * whatever happens to be in localStorage under our key.
 */

class MemoryStorage {
  data = new Map<string, string>();
  getItem(k: string) {
    return this.data.get(k) ?? null;
  }
  setItem(k: string, v: string) {
    this.data.set(k, v);
  }
  removeItem(k: string) {
    this.data.delete(k);
  }
}

let store: MemoryStorage;

beforeEach(() => {
  store = new MemoryStorage();
  vi.stubGlobal("window", { localStorage: store });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const DAY = 24 * 60 * 60 * 1000;

describe("guest draft", () => {
  it("round-trips answers and saved picks", () => {
    saveGuestDraft(
      {
        reactions: [
          { title_id: "a", action: "rate_4" },
          { title_id: "b", action: "haven't_seen" },
        ],
        saved: ["x"],
      },
      1_000,
    );
    const draft = loadGuestDraft(2_000);
    expect(draft.reactions).toEqual([
      { title_id: "a", action: "rate_4" },
      { title_id: "b", action: "haven't_seen" },
    ]);
    expect(draft.saved).toEqual(["x"]);
    expect(hasGuestDraft(draft)).toBe(true);
  });

  it("keeps one answer per title, the latest", () => {
    saveGuestDraft({
      reactions: [
        { title_id: "a", action: "rate_4" },
        { title_id: "b", action: "rate_2" },
        { title_id: "a", action: "rate_1" },
      ],
      saved: ["x", "x"],
    });
    const draft = loadGuestDraft();
    expect(draft.reactions).toEqual([
      { title_id: "b", action: "rate_2" },
      { title_id: "a", action: "rate_1" },
    ]);
    expect(draft.saved).toEqual(["x"]);
  });

  it("expires after a week", () => {
    saveGuestDraft({ reactions: [{ title_id: "a", action: "rate_4" }], saved: [] }, 0);
    expect(loadGuestDraft(6 * DAY).reactions).toHaveLength(1);
    expect(loadGuestDraft(8 * DAY).reactions).toHaveLength(0);
    // And the stale copy is removed, not just ignored.
    expect(store.data.size).toBe(0);
  });

  it("drops entries that are not answers it could have written", () => {
    store.setItem(
      "cinetaste.guestDraft.v1",
      JSON.stringify({
        savedAt: Date.now(),
        reactions: [
          { title_id: "a", action: "rate_4" },
          { title_id: "b", action: "delete_account" },
          { title_id: 7, action: "rate_4" },
          "nonsense",
        ],
        saved: ["x", 3, null],
      }),
    );
    const draft = loadGuestDraft();
    expect(draft.reactions).toEqual([{ title_id: "a", action: "rate_4" }]);
    expect(draft.saved).toEqual(["x"]);
  });

  it("treats corrupt JSON as no draft", () => {
    store.setItem("cinetaste.guestDraft.v1", "{not json");
    expect(hasGuestDraft(loadGuestDraft())).toBe(false);
  });

  it("works as a no-op when storage is blocked", () => {
    vi.stubGlobal("window", {
      get localStorage(): Storage {
        throw new Error("SecurityError");
      },
    });
    expect(() => saveGuestDraft({ reactions: [], saved: ["x"] })).not.toThrow();
    expect(hasGuestDraft(loadGuestDraft())).toBe(false);
    expect(() => clearGuestDraft()).not.toThrow();
  });

  it("clears", () => {
    saveGuestDraft({ reactions: [{ title_id: "a", action: "rate_4" }], saved: [] });
    clearGuestDraft();
    expect(hasGuestDraft(loadGuestDraft())).toBe(false);
  });
});

describe("the films behind the answers", () => {
  const film = (name: string, poster_path: string | null = "/p.jpg") => ({ name, poster_path });

  it("keeps a name and a poster for each answered film", () => {
    saveGuestDraft(
      { reactions: [{ title_id: "a", action: "rate_4" }], saved: [], films: { a: film("Oldboy") } },
      1_000,
    );
    expect(loadGuestDraft(2_000).films).toEqual({ a: film("Oldboy") });
  });

  it("adds to the films already kept, and drops the ones no longer answered", () => {
    saveGuestDraft(
      { reactions: [{ title_id: "a", action: "rate_4" }], saved: [], films: { a: film("Oldboy") } },
      1_000,
    );
    saveGuestDraft(
      {
        reactions: [
          { title_id: "a", action: "rate_4" },
          { title_id: "b", action: "mid" },
        ],
        saved: [],
        films: { b: film("Her") },
      },
      2_000,
    );
    expect(Object.keys(loadGuestDraft(3_000).films)).toEqual(["a", "b"]);
    saveGuestDraft({ reactions: [{ title_id: "b", action: "mid" }], saved: [] }, 4_000);
    expect(Object.keys(loadGuestDraft(5_000).films)).toEqual(["b"]);
  });

  it("names the liked films in the order they were chosen", () => {
    saveGuestDraft(
      {
        reactions: [
          { title_id: "a", action: "rate_4" },
          { title_id: "b", action: "rate_1" },
          { title_id: "c", action: "rate_3" },
          { title_id: "d", action: "rate_4" },
        ],
        saved: [],
        films: { a: film("Parasite"), b: film("Superbad"), c: film("Whiplash") },
      },
      1_000,
    );
    // No label for d: an answer from an older version of the page.
    expect(likedFilmNames(loadGuestDraft(2_000))).toEqual(["Parasite", "Whiplash"]);
  });

  it("gives the films that were liked with their posters, in the order they were chosen", () => {
    saveGuestDraft(
      {
        reactions: [
          { title_id: "b", action: "rate_4" },
          { title_id: "a", action: "rate_1" },
          { title_id: "c", action: "rate_2" },
        ],
        saved: [],
        films: {
          a: { name: "Oldboy", poster_path: "/oldboy.jpg" },
          b: { name: "Parasite", poster_path: "/parasite.jpg" },
          c: { name: "Whiplash", poster_path: null },
        },
      },
      1_000,
    );
    expect(likedFilms(loadGuestDraft(2_000))).toEqual([
      { name: "Parasite", poster_path: "/parasite.jpg" },
      { name: "Whiplash", poster_path: null },
    ]);
  });

  it("reads a draft saved before films were kept", () => {
    store.setItem(
      "cinetaste.guestDraft.v1",
      JSON.stringify({ reactions: [{ title_id: "a", action: "rate_4" }], saved: [], savedAt: 1_000 }),
    );
    const draft = loadGuestDraft(2_000);
    expect(draft.reactions).toHaveLength(1);
    expect(draft.films).toEqual({});
  });

  it("ignores films that are not a name and a TMDB path", () => {
    store.setItem(
      "cinetaste.guestDraft.v1",
      JSON.stringify({
        reactions: [],
        saved: ["x"],
        films: {
          a: { name: "Oldboy", poster_path: "https://elsewhere.example/x.jpg" },
          b: { poster_path: "/p.jpg" },
          c: "Her",
          d: null,
        },
        savedAt: 1_000,
      }),
    );
    expect(loadGuestDraft(2_000).films).toEqual({ a: { name: "Oldboy", poster_path: null } });
  });

  it("treats films that are not an object as none", () => {
    store.setItem(
      "cinetaste.guestDraft.v1",
      JSON.stringify({ reactions: [], saved: ["x"], films: "?", savedAt: 1_000 }),
    );
    expect(loadGuestDraft(2_000).films).toEqual({});
  });
});

describe("a film loved on its own page", () => {
  const film = { id: "f", name: "Whiplash", poster_path: "/w.jpg" };

  it("joins the films already answered, saved picks included", () => {
    saveGuestDraft({ reactions: [{ title_id: "a", action: "rate_4" }], saved: ["x"] });
    loveAsGuest(film);
    const draft = loadGuestDraft();
    expect(draft.reactions).toEqual([
      { title_id: "a", action: "rate_4" },
      { title_id: "f", action: "rate_4" },
    ]);
    expect(draft.saved).toEqual(["x"]);
    expect(likedFilms(draft)).toEqual([{ name: "Whiplash", poster_path: "/w.jpg" }]);
  });

  it("replaces what was said about it before", () => {
    saveGuestDraft({ reactions: [{ title_id: "f", action: "rate_1" }], saved: [] });
    loveAsGuest(film);
    expect(loadGuestDraft().reactions).toEqual([{ title_id: "f", action: "rate_4" }]);
  });

  it("counts what is still missing, without counting it twice", () => {
    expect(filmsLeftAfter(loadGuestDraft(), "f", 3)).toBe(2);
    saveGuestDraft({
      reactions: [
        { title_id: "f", action: "rate_4" },
        { title_id: "a", action: "mid" },
        { title_id: "b", action: "haven't_seen" },
      ],
      saved: [],
    });
    expect(filmsLeftAfter(loadGuestDraft(), "f", 3)).toBe(1);
    saveGuestDraft({
      reactions: ["a", "b", "c", "d"].map((id) => ({ title_id: id, action: "rate_4" as const })),
      saved: [],
    });
    expect(filmsLeftAfter(loadGuestDraft(), "f", 3)).toBe(0);
  });
});
