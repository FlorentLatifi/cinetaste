import { describe, expect, it } from "vitest";
import {
  describeTitle,
  distinctServices,
  filmList,
  runtimeText,
  serviceList,
  serviceName,
  spokenLanguage,
} from "./describe";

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

  it("says a plan or an add-on of it the same way", () => {
    expect(serviceName("Paramount Plus Premium")).toBe("Paramount+ Premium");
    expect(serviceName("MGM Plus Amazon Channel")).toBe("MGM+ Amazon Channel");
  });

  it("leaves a service it doesn't know alone", () => {
    expect(serviceName("Artmotion")).toBe("Artmotion");
  });
});

describe("distinctServices", () => {
  const names = (...services: string[]) =>
    distinctServices(services.map((name) => ({ name }))).map((service) => service.name);

  it("counts a cheaper plan with adverts as the same service", () => {
    expect(names("Netflix", "Netflix Standard with Ads")).toEqual(["Netflix"]);
    expect(names("Paramount Plus Basic with Ads", "MUBI")).toEqual(["Paramount+", "MUBI"]);
  });

  it("counts a dearer plan only where the service has no other", () => {
    expect(names("ITVX Premium", "ITVX")).toEqual(["ITVX"]);
    expect(names("Paramount Plus Premium", "Paramount Plus Essential")).toEqual(["Paramount+"]);
    expect(names("ITVX Premium", "Netflix")).toEqual(["ITVX Premium", "Netflix"]);
  });

  it("keeps the first of a service's logos, and the order they came in", () => {
    const found = distinctServices([
      { name: "MUBI", logo_url: "mubi" },
      { name: "Amazon Prime Video", logo_url: "prime" },
      { name: "Amazon Prime Video with Ads", logo_url: "prime-ads" },
    ]);
    expect(found).toEqual([
      { name: "MUBI", logo_url: "mubi" },
      { name: "Prime Video", logo_url: "prime" },
    ]);
  });

  it("names an add-on last, and not at all next to the service itself", () => {
    expect(names("HBO Max Amazon Channel", "Sky Go", "Now TV")).toEqual([
      "Sky Go",
      "Now TV",
      "HBO Max Amazon Channel",
    ]);
    expect(names("MUBI Amazon Channel", "MUBI", "Paramount+ Amazon Channel", "Paramount Plus")).toEqual(
      ["MUBI", "Paramount+"],
    );
    // Real names: one the other way round, one with a space at its end.
    expect(names("Amazon Arthaus Channel", "Cine+ OCS Amazon Channel ", "Netflix")).toEqual([
      "Netflix",
      "Amazon Arthaus Channel",
      "Cine+ OCS Amazon Channel",
    ]);
    expect(names("Criterion Channel", "Hulu")).toEqual(["Criterion Channel", "Hulu"]);
  });

  it("keeps services apart that only share a word", () => {
    expect(names("YouTube TV", "YouTube Premium")).toEqual(["YouTube TV", "YouTube Premium"]);
  });
});

describe("serviceList", () => {
  it.each([
    [["Netflix"], "Netflix"],
    [["Netflix", "Prime Video"], "Netflix and Prime Video"],
    [["Prime Video", "Sony Pictures Core Amazon Channel"], "Prime Video and 1 more"],
    [["Netflix", "MUBI", "Sky Go"], "Netflix and 2 more"],
  ])("%j reads as %j", (services, text) => {
    expect(serviceList(services)).toBe(text);
  });
});
