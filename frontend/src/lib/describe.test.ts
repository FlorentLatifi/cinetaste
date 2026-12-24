import { describe, expect, it } from "vitest";
import { describeTitle, filmList, runtimeText, serviceName, spokenLanguage } from "./describe";

const genre = (name: string) => ({ id: name, name });
const film = {
  release_date: "2003-05-02" as string | null,
  genres: [genre("Crime"), genre("Drama"), genre("Thriller")],
  runtime: 131 as number | null,
  media_type: "movie",
  original_language: "ko" as string | null,
};

describe("the line under a title", () => {
  it("reads like a sentence about the film", () => {
    expect(describeTitle(film)).toBe("2003, crime and drama, in Korean, 2\u00a0h\u00a011\u00a0min");
  });

  it("leaves out what TMDB doesn't know instead of showing a gap", () => {
    expect(
      describeTitle({ ...film, release_date: null, genres: [], runtime: null, original_language: null }),
    ).toBe("");
    expect(describeTitle({ ...film, runtime: 0, original_language: "en" })).toBe(
      "2003, crime and drama",
    );
  });

  it("says a series is one, and gives no running time for it", () => {
    expect(describeTitle({ ...film, media_type: "tv", original_language: "en", runtime: 55 })).toBe(
      "2003, series, crime and drama",
    );
  });

  it("uses the words people use for a genre", () => {
    expect(
      describeTitle({
        ...film,
        genres: [genre("TV Movie"), genre("Science Fiction")],
        original_language: "en",
        runtime: null,
      }),
    ).toBe("2003, sci-fi");
  });
});

describe("runtimeText", () => {
  it.each([
    [131, "2\u00a0h\u00a011\u00a0min"],
    [120, "2\u00a0h"],
    [59, "59\u00a0min"],
    [0, ""],
    [null, ""],
    [undefined, ""],
  ])("%s minutes is %j", (minutes, text) => {
    expect(runtimeText(minutes)).toBe(text);
  });
});

describe("spokenLanguage", () => {
  it.each([
    ["sq", "Albanian"],
    ["ko", "Korean"],
    ["cn", "Cantonese"],
    ["en", ""],
    [null, ""],
    ["xx-1", ""],
    ["zxx", "No linguistic content"],
  ])("%j is %j", (code, name) => {
    expect(spokenLanguage(code)).toBe(name);
  });
});

describe("filmList", () => {
  it.each([
    [[], ""],
    [["Parasite"], "Parasite"],
    [["Parasite", "Her"], "Parasite and Her"],
    [["Parasite", "Whiplash", "Get Out"], "Parasite, Whiplash and Get Out"],
    [["A", "B", "C", "D", "E"], "A, B and 3 more"],
  ])("%j reads as %j", (names, text) => {
    expect(filmList(names)).toBe(text);
  });

  it("shortens to the length asked for", () => {
    expect(filmList(["Netflix", "MUBI", "Prime Video"], 2)).toBe("Netflix and 2 more");
  });

  it("keeps a comma that belongs to a name", () => {
    expect(filmList(["The Good, the Bad and the Ugly", "Her"])).toBe(
      "The Good, the Bad and the Ugly and Her",
    );
  });
});

describe("serviceName", () => {
  it("is what people call the service", () => {
    expect(serviceName("Amazon Prime Video")).toBe("Prime Video");
    expect(serviceName("Disney Plus")).toBe("Disney+");
  });

  it("leaves a service it doesn't know alone", () => {
    expect(serviceName("Artmotion")).toBe("Artmotion");
  });
});
