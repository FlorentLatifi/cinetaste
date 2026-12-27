import { describe, expect, it } from "vitest";
import { inRequests, parseCsv, parseRatings, type ImportRow } from "./ratingsFile";

/** Invented rows in the shape of an export. */
const HEADER = "Date,Name,Year,Letterboxd URI,Rating";

function parsed(text: string) {
  const result = parseRatings(text);
  if (!result.ok) throw new Error(result.error);
  return result.data;
}

function refusal(text: string) {
  const result = parseRatings(text);
  return result.ok ? null : result.error;
}

describe("parseCsv", () => {
  it("keeps commas, quotes and line breaks inside a quoted field", () => {
    expect(parseCsv('a,"Me, Myself","The ""Best""","two\nlines"\n')).toEqual([
      ["a", "Me, Myself", 'The "Best"', "two\nlines"],
    ]);
  });

  it("reads Windows line ends, a byte order mark and a last line without an end", () => {
    expect(parseCsv("\uFEFFa,b\r\n\r\nc,d")).toEqual([
      ["a", "b"],
      ["c", "d"],
    ]);
  });
});

describe("parseRatings", () => {
  it("puts the oldest rating first and counts what was loved", () => {
    const data = parsed(
      [
        HEADER,
        "2024-05-02,Second,1999,x,4.5",
        "2021-01-09,First,2001,x,2",
        '2025-07-30,"Third, the Last",2010,x,5',
      ].join("\n"),
    );

    expect(data.rows.map((r) => r.name)).toEqual(["First", "Second", "Third, the Last"]);
    expect(data.loved).toBe(2);
  });

  it("finds columns by name, wherever they are and whether or not there is a date", () => {
    const data = parsed("Rating,Year,Name\n3.5,2004,Moved");

    expect(data.rows).toEqual([{ name: "Moved", year: 2004, rating: 3.5 }]);
  });

  it("skips rows without stars or a name, and keeps a film without a year", () => {
    const data = parsed(
      [HEADER, "d,Watched only,2000,x,", "d,,2000,x,4", "d,Odd,2000,x,4.2", "d,No year,,x,4"].join(
        "\n",
      ),
    );

    expect(data.rows).toEqual([{ name: "No year", year: null, rating: 4 }]);
  });

  it.each([
    ["a file without the columns", "Date,Name,Year\nd,Heat,1995", /no Name, Year and Rating/],
    ["another kind of file", '{"hello": "world"}', /isn’t ratings\.csv/],
    ["the ZIP itself", "PK\u0003\u0004rest", /Unzip it/],
    ["an empty file", "", /isn’t ratings\.csv/],
    ["a file with only a header", HEADER, /no ratings/],
  ])("refuses %s in plain words", (_what, text, words) => {
    expect(refusal(text)).toMatch(words);
  });
});

describe("inRequests", () => {
  const rows = (count: number, name = "Film"): ImportRow[] =>
    Array.from({ length: count }, (_, i) => ({ name: `${name} ${i}`, year: 2000, rating: 4 }));

  it("sends at most 2,000 rows a request, in order", () => {
    const requests = inRequests(rows(4001));

    expect(requests.map((r) => r.length)).toEqual([2000, 2000, 1]);
    expect(requests[2][0].name).toBe("Film 4000");
  });

  it("splits sooner when long names would pass the body limit", () => {
    const requests = inRequests(rows(1500, "é".repeat(250)));

    expect(requests.length).toBeGreaterThan(1);
    for (const request of requests) {
      expect(new TextEncoder().encode(JSON.stringify(request)).length).toBeLessThan(256 * 1024);
    }
    expect(requests.flat()).toHaveLength(1500);
  });

  it("asks nothing for no rows", () => {
    expect(inRequests([])).toEqual([]);
  });
});
