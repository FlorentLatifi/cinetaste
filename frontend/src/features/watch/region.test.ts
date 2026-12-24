import { afterEach, describe, expect, it, vi } from "vitest";
import {
  browserHints,
  guessRegion,
  isRegion,
  isThinlyCovered,
  likelyRegions,
  loadRegion,
  regionName,
  regionOptions,
  saveRegion,
  WATCH_REGIONS,
} from "./region";

/**
 * A wrong country is worse than none: it lists services the person can't
 * subscribe to and looks broken. So a guess is only made when the browser
 * leaves no real doubt, and everything else asks.
 */

afterEach(() => vi.unstubAllGlobals());

describe("guessing the country", () => {
  it("takes a time zone that only one country keeps", () => {
    expect(guessRegion({ timeZone: "Europe/Tirane", languages: ["en-US"] })).toBe("AL");
    expect(guessRegion({ timeZone: "Asia/Tokyo" })).toBe("JP");
  });

  it("tells Kosovo from Serbia by the language: they share a time zone", () => {
    expect(guessRegion({ timeZone: "Europe/Belgrade", languages: ["sq", "en"] })).toBe("XK");
    expect(guessRegion({ timeZone: "Europe/Belgrade", languages: ["sr-RS"] })).toBe("RS");
  });

  it("knows Windows calls the whole region Budapest", () => {
    expect(guessRegion({ timeZone: "Europe/Budapest", languages: ["sq-XK", "en"] })).toBe("XK");
    expect(guessRegion({ timeZone: "Europe/Budapest", languages: ["sq-AL"] })).toBe("AL");
    expect(guessRegion({ timeZone: "Europe/Budapest", languages: ["hu"] })).toBe("HU");
  });

  it("asks instead of guessing when only English is left to go by", () => {
    // Half the computers in Prishtina are set to English.
    expect(guessRegion({ timeZone: "Europe/Budapest", languages: ["en-US", "en"] })).toBeNull();
    expect(guessRegion({ timeZone: "Europe/Belgrade", languages: ["en-GB"] })).toBeNull();
  });

  it("asks when it knows nothing about the time zone", () => {
    expect(guessRegion({ timeZone: "Pacific/Apia", languages: ["en"] })).toBeNull();
    expect(guessRegion({})).toBeNull();
  });
});

describe("the likely countries offered first", () => {
  it("puts the person's own language ahead of the rest of the time zone", () => {
    expect(likelyRegions({ timeZone: "Europe/Budapest", languages: ["en", "sq"] }).slice(0, 2)).toEqual(
      ["XK", "AL"],
    );
  });

  it("keeps the zone's own order when the language says nothing", () => {
    expect(likelyRegions({ timeZone: "Europe/Belgrade", languages: ["en"] })).toEqual(["RS", "XK"]);
  });

  it("has nothing to suggest for an unknown zone", () => {
    expect(likelyRegions({ timeZone: "Mars/Olympus" })).toEqual([]);
  });
});

describe("the list of countries", () => {
  it("has Kosovo and Albania, and no country twice", () => {
    expect(WATCH_REGIONS).toContain("XK");
    expect(WATCH_REGIONS).toContain("AL");
    expect(new Set(WATCH_REGIONS).size).toBe(WATCH_REGIONS.length);
    expect(WATCH_REGIONS.every((code) => /^[A-Z]{2}$/.test(code))).toBe(true);
  });

  it("only ever guesses countries that are on it", () => {
    for (const zone of ["Europe/Budapest", "Europe/Warsaw", "Europe/Berlin", "Europe/Kiev"]) {
      for (const code of likelyRegions({ timeZone: zone, languages: ["sq", "en"] })) {
        expect(isRegion(code), `${zone} ${code}`).toBe(true);
      }
    }
  });

  it("is sorted by name, with up to four suggestions on top", () => {
    const { likely, all } = regionOptions({ timeZone: "Europe/Budapest", languages: ["sq"] });
    expect(likely.map((r) => r.name)).toEqual(["Kosovo", "Albania", "Hungary", "Serbia"]);
    expect(all).toHaveLength(WATCH_REGIONS.length);
    const names = all.map((r) => r.name);
    expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b, "en")));
  });

  it("names a country, or shows the code when there is no name", () => {
    expect(regionName("XK")).toBe("Kosovo");
    expect(regionName("QQ")).toBe("QQ");
  });
});

describe("countries the source barely covers", () => {
  it("are the ones where an empty answer means nothing", () => {
    const thin = WATCH_REGIONS.filter(isThinlyCovered);
    expect(thin).toEqual(["AZ", "BF", "CD", "CU", "GP", "MW", "PG", "XK"]);
  });

  it("don't include Kosovo's neighbours or the well covered", () => {
    for (const code of ["AL", "MK", "RS", "ME", "DE", "US"]) {
      expect(isThinlyCovered(code), code).toBe(false);
    }
  });
});

describe("remembering a choice", () => {
  function browser(stored: string | null) {
    const data = new Map(stored === null ? [] : [["ct_watch_region", stored]]);
    vi.stubGlobal("window", {
      localStorage: {
        getItem: (k: string) => data.get(k) ?? null,
        setItem: (k: string, v: string) => void data.set(k, v),
      },
    });
    vi.stubGlobal("navigator", { languages: ["sq"] });
    return data;
  }

  it("goes before any guess", () => {
    browser("DE");
    expect(loadRegion()).toBe("DE");
  });

  it("ignores what is not a country", () => {
    browser("<script>");
    expect(loadRegion()).toBe(guessRegion(browserHints()));
  });

  it("is written back under the same key", () => {
    const data = browser(null);
    saveRegion("XK");
    expect(data.get("ct_watch_region")).toBe("XK");
    expect(loadRegion()).toBe("XK");
  });

  it("does without storage when the browser blocks it", () => {
    vi.stubGlobal("window", {
      get localStorage() {
        throw new Error("blocked");
      },
    });
    vi.stubGlobal("navigator", { languages: ["en"] });
    expect(() => saveRegion("XK")).not.toThrow();
    expect(loadRegion()).toBe(guessRegion(browserHints()));
  });

  it("has no hints outside a browser", () => {
    vi.stubGlobal("Intl", undefined);
    expect(browserHints()).toEqual({});
  });
});
