/**
 * Reading `ratings.csv` from a Letterboxd export, in the browser.
 *
 * The file is never uploaded: only each film's name, year and stars leave the
 * device. Columns are found by their names, not their places, so a column added
 * or moved changes nothing.
 */

export type ImportRow = { name: string; year: number | null; rating: number };

export type RatingsFile = {
  /** Oldest rating first: the order the server records them in. */
  rows: ImportRow[];
  /** 4.5 stars and up, which count as "Loved it". */
  loved: number;
};

export type ParsedRatings = { ok: true; data: RatingsFile } | { ok: false; error: string };

/** Far above any real export (about 60 bytes a film), far below a stuck tab. */
export const MAX_FILE_BYTES = 5 * 1024 * 1024;

/** The server takes 2,000 rows and 256 KiB a request; stay under both. */
const MAX_ROWS_PER_REQUEST = 2000;
const MAX_BYTES_PER_REQUEST = 200 * 1024;

const LOVED_FROM = 4.5;

/** RFC 4180: quoted fields may hold commas, quotes and line breaks. */
export function parseCsv(text: string): string[][] {
  const records: string[][] = [];
  let record: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = text.startsWith("\uFEFF") ? 1 : 0; i < text.length; i++) {
    const char = text[i];
    if (quoted) {
      if (char !== '"') field += char;
      else if (text[i + 1] === '"') field += text[++i];
      else quoted = false;
    } else if (char === '"' && field === "") {
      quoted = true;
    } else if (char === ",") {
      record.push(field);
      field = "";
    } else if (char === "\n" || char === "\r") {
      if (char === "\r" && text[i + 1] === "\n") i++;
      record.push(field);
      records.push(record);
      record = [];
      field = "";
    } else {
      field += char;
    }
  }
  if (field !== "" || record.length > 0) records.push([...record, field]);
  // A blank line is not a film.
  return records.filter((r) => r.length > 1 || r[0] !== "");
}

export function parseRatings(text: string): ParsedRatings {
  // A ZIP starts with these two letters; the export arrives as one.
  if (text.startsWith("PK")) {
    return { ok: false, error: "That’s the ZIP. Unzip it and choose ratings.csv from inside." };
  }
  const [header = [], ...records] = parseCsv(text);
  const columns = header.map((c) => c.trim().toLowerCase());
  const at = {
    name: columns.indexOf("name"),
    year: columns.indexOf("year"),
    rating: columns.indexOf("rating"),
    date: columns.indexOf("date"),
  };
  if (at.name < 0 || at.year < 0 || at.rating < 0) {
    return {
      ok: false,
      error:
        "That isn’t ratings.csv from Letterboxd: it has no Name, Year and Rating columns.",
    };
  }

  const dated: { date: string; row: ImportRow }[] = [];
  for (const record of records) {
    const name = (record[at.name] ?? "").trim();
    const rating = Number(record[at.rating]);
    // Half stars from 0.5 to 5. A film without them was watched, not rated.
    if (!name || name.length > 512 || !(rating >= 0.5 && rating <= 5) || rating % 0.5 !== 0) {
      continue;
    }
    const year = Number(record[at.year]);
    dated.push({
      date: (record[at.date] ?? "").trim(),
      row: {
        name,
        year: Number.isInteger(year) && year >= 1870 && year <= 2100 ? year : null,
        rating,
      },
    });
  }
  if (dated.length === 0) return { ok: false, error: "There are no ratings in this file." };

  // ISO dates sort as text; the sort is stable, so rows without one keep their order.
  dated.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  const rows = dated.map((d) => d.row);
  return { ok: true, data: { rows, loved: rows.filter((r) => r.rating >= LOVED_FROM).length } };
}

/** The rows in as many requests as the server's limits need, order kept. */
export function inRequests(rows: ImportRow[]): ImportRow[][] {
  const encoder = new TextEncoder();
  const requests: ImportRow[][] = [];
  let current: ImportRow[] = [];
  let bytes = 0;
  for (const row of rows) {
    const size = encoder.encode(JSON.stringify(row)).length + 1;
    const full =
      current.length === MAX_ROWS_PER_REQUEST || bytes + size > MAX_BYTES_PER_REQUEST;
    if (full && current.length > 0) {
      requests.push(current);
      current = [];
      bytes = 0;
    }
    current.push(row);
    bytes += size;
  }
  if (current.length > 0) requests.push(current);
  return requests;
}
