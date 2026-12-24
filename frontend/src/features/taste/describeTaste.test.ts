import { describe, expect, it } from "vitest";
import { describeTaste, tasteAsText } from "./describeTaste";

const feature = (key: string, label = key) => ({
  key,
  family: key.split(":").slice(0, -1).join(":"),
  label,
  weight: 1,
});

describe("taste in words", () => {
  it("groups the signals and names them the way people do", () => {
    expect(
      describeTaste([
        feature("person:director:bong joon ho", "Director: Bong Joon Ho"),
        feature("genre:thriller", "Thriller"),
        feature("genre:drama", "Drama"),
        feature("tone:coming_of_age", "Tone: Coming Of Age"),
        feature("kw:new york city", "Theme: New York City"),
        feature("lang:ko", "Language: KO"),
        feature("country:kr", "Country: Kr"),
        feature("decade:2010", "Decade: 2010s"),
        feature("runtime:long", "Runtime: Long"),
        feature("media:tv", "Format: Tv"),
      ]),
    ).toEqual([
      { label: "Genres", values: ["thriller", "drama"] },
      { label: "Directors", values: ["Bong Joon Ho"] },
      { label: "Moods", values: ["coming of age"] },
      { label: "Themes", values: ["New York City"] },
      { label: "Languages", values: ["Korean"] },
      { label: "Countries", values: ["South Korea"] },
      { label: "Decades", values: ["2010s"] },
      { label: "Length", values: ["over two hours"] },
      { label: "Format", values: ["series"] },
    ]);
  });

  it("keeps the API's order inside a group: the strongest comes first", () => {
    const rows = describeTaste([feature("genre:war", "War"), feature("genre:crime", "Crime")]);
    expect(rows[0].values).toEqual(["war", "crime"]);
  });

  it("says English, which the line under a title leaves out", () => {
    expect(describeTaste([feature("lang:en")])).toEqual([
      { label: "Languages", values: ["English"] },
    ]);
  });

  it("shows what it can of an unusual value", () => {
    expect(
      describeTaste([
        feature("country:??"),
        feature("decade:1990s"),
        feature("runtime:odd"),
        feature("media:movie"),
        feature("person:cast:song kang-ho", "Song Kang-ho"),
      ]),
    ).toEqual([
      { label: "Actors", values: ["Song Kang-ho"] },
      { label: "Countries", values: ["??"] },
      { label: "Decades", values: ["1990s"] },
      { label: "Length", values: ["odd"] },
      { label: "Format", values: ["films"] },
    ]);
  });

  it("leaves out signals it has no words for, and empty groups", () => {
    expect(describeTaste([feature("something:new")])).toEqual([]);
    expect(describeTaste([])).toEqual([]);
  });
});

describe("taste as text to send to a friend", () => {
  it("says what the page says, and names the films", () => {
    expect(
      tasteAsText({
        likes: [
          { label: "Genres", values: ["thriller", "drama"] },
          { label: "Directors", values: ["Bong Joon Ho"] },
        ],
        dislikes: [{ label: "Genres", values: ["horror"] }],
        films: [{ name: "Parasite", year: 2019 }, { name: "Whiplash" }],
      }),
    ).toBe(
      [
        "I keep liking",
        "Genres: thriller and drama",
        "Directors: Bong Joon Ho",
        "",
        "I usually don't like",
        "Genres: horror",
        "",
        "Films I like most",
        "Parasite (2019)",
        "Whiplash",
      ].join("\n"),
    );
  });

  it("leaves out what there is nothing to say about", () => {
    expect(tasteAsText({ likes: [], dislikes: [], films: [{ name: "Heat", year: 1995 }] })).toBe(
      "Films I like most\nHeat (1995)",
    );
  });
});
