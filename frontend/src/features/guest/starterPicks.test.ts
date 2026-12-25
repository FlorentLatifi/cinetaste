import { afterEach, describe, expect, it, vi } from "vitest";
import type { RecommendationItem } from "../../api/titles";
import { mergePicks, type StarterPicks } from "./mergePicks";
import deck from "./starterDeck.json";
import copy from "./starterPicks.json";
import { getStarterPicks, joinPicks, picksFrom, STARTER_PICKS } from "./starterPicks";

/**
 * Picks put together in the browser stand in for a sleeping API. They have to
 * answer every film that was tapped and never repeat or contradict an answer.
 */

const pick = (id: string, because = "x") => ({
  id,
  subtitle: `Because you loved ${because}.`,
  codes: ["because_you_liked"],
  cited: [because],
});

const title = (name: string) => ({
  media_type: "movie",
  name,
  overview: null,
  release_date: "2000-01-01",
  runtime: 100,
  vote_average: 7,
  poster_path: null,
  backdrop_path: null,
  original_language: "en",
  genres: [],
});

const small: StarterPicks = {
  generated_at: "2026-12-24T00:00:00.000Z",
  titles: Object.fromEntries(["a", "b", "c", "d", "e", "shared"].map((id) => [id, title(id)])),
  films: { A: { name: "A", poster_path: "/A.jpg" }, B: { name: "B", poster_path: null } },
  picks: {
    A: [pick("a", "A"), pick("b", "A"), pick("shared", "A")],
    B: [pick("c", "B"), pick("shared", "B"), pick("d", "B")],
    C: [pick("e", "C")],
  },
};

const ids = (items: RecommendationItem[]) => items.map((item) => item.title.id);
const loved = (...films: string[]) => films.map((title_id) => ({ title_id, action: "rate_4" as const }));

describe("mergePicks", () => {
  it("lets every loved film speak before any speaks twice", () => {
    const row = mergePicks(small, ["A", "B", "C"], new Set(["A", "B", "C"]), 3);

    expect(row.map((item) => item.subtitle)).toEqual([
      "Because you loved A.",
      "Because you loved B.",
      "Because you loved C.",
    ]);
  });

  it("puts a film that suits two of them first, and only once", () => {
    const row = ids(mergePicks(small, ["A", "B"], new Set(), 10));

    expect(row[0]).toBe("shared");
    expect(new Set(row).size).toBe(row.length);
    expect(row).toHaveLength(5);
  });

  it("leaves out what was answered already", () => {
    expect(ids(mergePicks(small, ["A"], new Set(["A", "a"]), 10))).toEqual(["b", "shared"]);
  });

  it("shows at most two films by one director", () => {
    const by = (id: string) => ({ ...pick(id), director: "Ava Voss" });
    const one = { ...small, picks: { A: [by("a"), by("b"), pick("e")], B: [by("c"), by("d")] } };

    expect(ids(mergePicks(one, ["A", "B"], new Set(), 10))).toEqual(["a", "c", "e"]);
  });

  it("brings the loved film of each reason along, with its poster", () => {
    const row = mergePicks(small, ["A", "B"], new Set(["shared"]), 2);

    expect(row.map((item) => item.cited)).toEqual([
      [{ id: "A", name: "A", poster_path: "/A.jpg" }],
      [{ id: "B", name: "B", poster_path: null }],
    ]);
  });

  it("shows no loved film when the copy doesn't know it", () => {
    expect(mergePicks(small, ["C"], new Set(), 1)[0].cited).toEqual([]);
  });

  it("skips a pick whose film is missing from the copy", () => {
    const broken = { ...small, picks: { A: [pick("gone"), pick("a")] } };
    expect(ids(mergePicks(broken, ["A"], new Set(), 10))).toEqual(["a"]);
  });
});

describe("picksFrom", () => {
  it("speaks for three films it knows, whatever else was loved", () => {
    expect(picksFrom(small, loved("A", "B", "C", "unknown")).length).toBeGreaterThan(0);
  });

  it("speaks from two films it knows while a third is left to the API", () => {
    const row = picksFrom(small, loved("A", "B", "searched"));
    expect(ids(row).sort()).toEqual(["a", "b", "c", "d", "shared"]);
  });

  it("stays silent when it knows only one of several loved films", () => {
    expect(picksFrom(small, loved("A", "searched", "another"))).toEqual([]);
    expect(picksFrom(small, [])).toEqual([]);
  });

  it("goes by the films that were liked, not by the others", () => {
    const reactions = [
      ...loved("A"),
      { title_id: "B", action: "rate_1" as const },
      { title_id: "C", action: "mid" as const },
    ];
    expect(ids(picksFrom(small, reactions))).toEqual(["a", "b", "shared"]);
  });
});

describe("joinPicks", () => {
  it("adds live picks behind the ones on screen, without repeats or answered films", () => {
    const shown = mergePicks(small, ["A"], new Set(), 2);
    const live = mergePicks(small, ["A", "B"], new Set(), 10);

    const row = ids(joinPicks(shown, live, new Set(["d"])));

    expect(row.slice(0, 2)).toEqual(ids(shown));
    expect(new Set(row).size).toBe(row.length);
    expect(row).toContain("c");
    expect(row).not.toContain("d");
  });
});

describe("the bundled copy", () => {
  const picks: StarterPicks["picks"] = copy.picks;
  const names = new Map(deck.map((film) => [film.id, film.name]));

  it("has picks for exactly the bundled films", () => {
    expect(Object.keys(picks).sort()).toEqual(deck.map((film) => film.id).sort());
  });

  it("has a named film with a still or poster, and a reason, for every pick", () => {
    for (const [film, list] of Object.entries(picks)) {
      expect(list.length, names.get(film)).toBeGreaterThanOrEqual(8);
      for (const { id, subtitle } of list) {
        const found = (copy as StarterPicks).titles[id];
        expect(found?.name).toBeTruthy();
        expect(found.backdrop_path ?? found.poster_path).toMatch(/^\//);
        expect(found.media_type).toBe("movie");
        expect(subtitle).not.toBe("");
      }
    }
  });

  it("cites the loved film exactly where the reason names it", () => {
    let named = 0;
    for (const [film, list] of Object.entries(picks)) {
      expect((copy as StarterPicks).films[film]?.name).toBe(names.get(film));
      for (const { subtitle, cited } of list) {
        const says = subtitle.includes(names.get(film)!);
        expect(cited, subtitle).toEqual(says ? [film] : []);
        if (says) named += 1;
      }
    }
    expect(named).toBeGreaterThan(300);
  });

  it("knows the director where that is the reason", () => {
    // Read from the sentence: if the API words it differently, the cap is gone.
    const all = Object.values(picks).flat();
    const told = all.filter((p) => p.subtitle.includes("Same director"));
    expect(told.length).toBeGreaterThan(20);
    expect(told.filter((p) => !p.director)).toEqual([]);
  });

  it("fills a row for any three neighbouring films, with a card from each", () => {
    for (let i = 0; i < deck.length; i++) {
      const three = [0, 1, 2].map((n) => deck[(i + n) % deck.length].id);
      const row = picksFrom(copy as StarterPicks, loved(...three));

      expect(row).toHaveLength(STARTER_PICKS);
      expect(ids(row).filter((id) => three.includes(id))).toEqual([]);
      for (const film of three) {
        const own = new Set(picks[film].map((p) => p.id));
        expect(ids(row).some((id) => own.has(id))).toBe(true);
      }
    }
  });
});

describe("getStarterPicks", () => {
  afterEach(() => vi.unstubAllEnvs());
  const three = loved(...deck.slice(0, 3).map((film) => film.id));

  it("has picks ready on the live site", async () => {
    vi.stubEnv("DEV", false);
    expect(await getStarterPicks(three)).toHaveLength(STARTER_PICKS);
  });

  it("never shows production ids against a local database", async () => {
    vi.stubEnv("DEV", true);
    expect(await getStarterPicks(three)).toEqual([]);
  });
});
