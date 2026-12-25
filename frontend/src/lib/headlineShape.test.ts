import { describe, expect, it } from "vitest";
import { columnStretch, headlineShape } from "./headlineShape";

describe("how a film's name is set", () => {
  it("sets a short name wide and a long one narrow, at the same size", () => {
    expect(headlineShape("Heat")).toEqual({ stretch: 125, scale: 1 });
    expect(headlineShape("Memories of Murder")).toEqual({ stretch: 90, scale: 1 });
  });

  it("gets narrower with every step, never wider", () => {
    const names = [4, 9, 14, 20, 30, 60].map((n) => "abc ".repeat(20).slice(0, n));
    const widths = names.map((name) => headlineShape(name).stretch);
    expect(widths).toEqual([...widths].sort((a, b) => b - a));
    expect(new Set(widths).size).toBe(widths.length);
  });

  it("makes only the longest names smaller", () => {
    expect(headlineShape("Eternal Sunshine of the Spotless Mind").scale).toBeLessThan(1);
    expect(headlineShape("Spirited Away").scale).toBe(1);
  });

  it("narrows a single word that would not fit a phone", () => {
    expect(headlineShape("Koyaanisqatsi").stretch).toBeLessThan(headlineShape("Kill Bill: Vol").stretch);
  });

  it("stays inside what the typeface can do", () => {
    for (const name of ["", " ", "A", "x".repeat(200)]) {
      const { stretch, scale } = headlineShape(name);
      expect(stretch).toBeGreaterThanOrEqual(62);
      expect(stretch).toBeLessThanOrEqual(125);
      expect(scale).toBeGreaterThan(0);
    }
  });
});

describe("how a person's name is set under a portrait", () => {
  it("leaves an ordinary name at the usual width, however many words it has", () => {
    expect(columnStretch("Philip Seymour Hoffman")).toBe(100);
    expect(columnStretch("Song Kang-ho")).toBe(100);
  });

  it("sets a name narrower the longer its longest word is", () => {
    const widths = ["Anne Hathaway", "Matthew McConaughey", "Arnold Schwarzenegger", "Apichatpong Weerasethakulsiri"]
      .map(columnStretch);
    expect(widths).toEqual([...widths].sort((a, b) => b - a));
    expect(new Set(widths).size).toBe(widths.length);
  });
});
