// Refresh what the front page shows while the API is still waking up:
//   src/features/guest/starterDeck.json   the films to tap (see starterDeck.ts)
//   src/features/guest/starterPicks.json  the picks for each of them (see starterPicks.ts)
//
//   node scripts/snapshot-starter-deck.mjs            write new snapshots
//   node scripts/snapshot-starter-deck.mjs --check    fail if the live catalog no longer has the
//                                                     films, or the copy is getting too old
//   node scripts/snapshot-starter-deck.mjs --compare  compare merged picks with the server's own
//
// The ids are database ids, so a catalog rebuilt from nothing makes every one
// of them unknown and a guest's ratings would count for nothing. Refilling or
// restoring the same database keeps them. The Catalog workflow runs --check.
//
// Writing takes about three minutes: two rankings per film, at the 30 a minute one
// visitor may ask for.
import { readFile, writeFile } from "node:fs/promises";
import { mergePicks } from "../src/features/guest/mergePicks.ts";

// Through the site, not the API's own host: only requests that Vercel forwards
// carry the origin secret (docs/SECURITY.md).
const BASE = (process.env.APP_BASE_URL || "https://cinetaste-rho.vercel.app").replace(/\/$/, "");
const DECK_FILE = new URL("../src/features/guest/starterDeck.json", import.meta.url);
const PICKS_FILE = new URL("../src/features/guest/starterPicks.json", import.meta.url);
const LIMIT = 40; // the most /guest/cards gives in one answer
const TIMEOUT_MS = 90_000; // a sleeping API needs over half a minute
const ROW_ASKED = 30; // the most /guest/recommendations gives
const PICKS_PER_FILM = 10;
const MIN_PICKS_PER_FILM = 8;
// TMDb's terms allow a copy for six months. Failing a month early leaves time.
const MAX_AGE_DAYS = 150;
const DAY_MS = 24 * 60 * 60 * 1000;

const readJson = async (file) => JSON.parse(await readFile(file, "utf8"));
const writeJson = (file, value) => writeFile(file, `${JSON.stringify(value, null, 2)}\n`);

async function call(path, body) {
  for (let attempt = 0; attempt < 6; attempt++) {
    const response = await fetch(`${BASE}/api/v1${path}`, {
      signal: AbortSignal.timeout(TIMEOUT_MS),
      ...(body && {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      }),
    });
    if (response.ok) return response.json();
    // 429 is the guest rate limit, 503 the cap on rankings at once: both say when to come back.
    if (response.status !== 429 && response.status !== 503) {
      throw new Error(`${BASE}${path} answered ${response.status}`);
    }
    const seconds = Number(response.headers.get("retry-after")) || 5;
    await new Promise((resolve) => setTimeout(resolve, (seconds + 1) * 1000));
  }
  throw new Error(`${BASE}${path} kept refusing`);
}

const liveDeck = async () => (await call(`/guest/cards?limit=${LIMIT}`)).items;
const rank = async (reactions, limit) =>
  (await call("/guest/recommendations", { reactions, limit })).items;

/**
 * What the server picks for someone who loves this one film.
 *
 * A guest needs three ratings. "It was ok" weighs a fifteenth of "loved it" and
 * is never given as a reason, so two of those leave this film's taste. They do
 * count as seen, though, and would let a sequel through that this film alone
 * would not. So it is asked with two different pairs, and only what both rows
 * have is kept.
 */
async function picksFor(film, index, deck) {
  const rowWith = (...offsets) =>
    rank(
      [
        { title_id: film.id, action: "rate_4" },
        ...offsets.map((n) => ({ title_id: deck[(index + n) % deck.length].id, action: "mid" })),
      ],
      ROW_ASKED,
    );
  const [row, other] = await Promise.all([rowWith(5, 13), rowWith(21, 32)]);
  const inBoth = new Set(other.map((item) => item.title.id));
  return row.filter((item) => inBoth.has(item.title.id)).slice(0, PICKS_PER_FILM);
}

async function write() {
  const deck = (await liveDeck())
    .filter((title) => title.poster_path?.startsWith("/"))
    .map(({ id, name, release_date, poster_path }) => ({ id, name, release_date, poster_path }));
  if (deck.length < 20) throw new Error(`Only ${deck.length} films with posters; keeping the old files.`);

  const titles = {};
  const picks = {};
  for (const [index, film] of deck.entries()) {
    const items = await picksFor(film, index, deck);
    if (items.length < MIN_PICKS_PER_FILM) {
      throw new Error(`Only ${items.length} picks for ${film.name}; keeping the old files.`);
    }
    picks[film.id] = items.map(({ title, subtitle, reasons, cited }) => ({
      id: title.id,
      subtitle,
      codes: reasons.map(({ code }) => code),
      cited: cited.map(({ id }) => id),
      // The API names the director only in the sentence (recommendation/subtitles.py).
      director: /Same director, (.+)\.$/.exec(subtitle)?.[1],
    }));
    for (const { title } of items) {
      const { id, popularity: _popularity, poster_url: _url, ...rest } = title;
      titles[id] = rest;
    }
  }
  const films = Object.fromEntries(deck.map(({ id, name, poster_path }) => [id, { name, poster_path }]));
  await writeJson(DECK_FILE, deck);
  await writeJson(PICKS_FILE, { generated_at: new Date().toISOString(), titles, films, picks });
  console.log(`Wrote ${deck.length} films and picks from ${Object.keys(titles).length} titles.`);
}

async function check() {
  const live = new Set((await liveDeck()).map((title) => title.id));
  const deck = await readJson(DECK_FILE);
  const copy = await readJson(PICKS_FILE);
  const problems = [];
  const stale = deck.filter((title) => !live.has(title.id));
  if (stale.length > 0) {
    problems.push(`Not in the live deck: ${stale.map((title) => title.name).join(", ")}.`);
  }
  const days = Math.floor((Date.now() - Date.parse(copy.generated_at)) / DAY_MS);
  if (!(days <= MAX_AGE_DAYS)) {
    problems.push(`The picks are ${days} days old; TMDb allows six months.`);
  }
  if (problems.length > 0) {
    console.error(
      `${problems.join("\n")}\n` +
        "Run `node scripts/snapshot-starter-deck.mjs` in frontend/ and commit the result.",
    );
    process.exit(1);
  }
  console.log(`Every film in the snapshot is in the live deck, and the picks are ${days} days old.`);
}

/** How close the merged row is to the server's, for spread-out sets of three films. */
async function compare() {
  const deck = await readJson(DECK_FILE);
  const copy = await readJson(PICKS_FILE);
  const names = new Map(deck.map((film) => [film.id, film.name]));
  const SETS = 20;
  const SHOWN = 10;
  let shared = 0;
  let total = 0;
  for (let i = 0; i < SETS; i++) {
    const loved = [i * 2, i * 2 + 11, i * 2 + 24].map((n) => deck[n % deck.length].id);
    const live = await rank(loved.map((id) => ({ title_id: id, action: "rate_4" })), 20);
    const mine = mergePicks(copy, loved, new Set(loved), SHOWN);
    const theirs = new Set(live.map((item) => item.title.id));
    const both = mine.filter((item) => theirs.has(item.title.id)).length;
    shared += both;
    total += mine.length;
    console.log(`${both}/${mine.length} in the server's 20 — ${loved.map((id) => names.get(id)).join(", ")}`);
  }
  console.log(`In all: ${shared}/${total} (${Math.round((100 * shared) / total)}%).`);
}

const mode = process.argv[2];
await (mode === "--check" ? check() : mode === "--compare" ? compare() : write());
