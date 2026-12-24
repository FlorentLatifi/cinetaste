// Refresh src/features/guest/starterDeck.json, the films the front page shows
// while the API is still waking up (see starterDeck.ts).
//
//   node scripts/snapshot-starter-deck.mjs            write a new snapshot
//   node scripts/snapshot-starter-deck.mjs --check    fail if the live catalog no longer has these ids
//
// The ids are database ids, so a catalog rebuilt from nothing makes every one
// of them unknown and a guest's ratings would count for nothing. Refilling or
// restoring the same database keeps them. The Catalog workflow runs --check.
import { readFile, writeFile } from "node:fs/promises";

// Through the site, not the API's own host: only requests that Vercel forwards
// carry the origin secret (docs/SECURITY.md).
const BASE = (process.env.APP_BASE_URL || "https://cinetaste-rho.vercel.app").replace(/\/$/, "");
const FILE = new URL("../src/features/guest/starterDeck.json", import.meta.url);
const LIMIT = 40; // the most /guest/cards gives in one answer
const TIMEOUT_MS = 90_000; // a sleeping API needs over half a minute

const response = await fetch(`${BASE}/api/v1/guest/cards?limit=${LIMIT}`, {
  signal: AbortSignal.timeout(TIMEOUT_MS),
});
if (!response.ok) throw new Error(`${BASE} answered ${response.status}`);
const { items } = await response.json();

if (process.argv.includes("--check")) {
  const live = new Set(items.map((title) => title.id));
  const stale = JSON.parse(await readFile(FILE, "utf8")).filter((title) => !live.has(title.id));
  if (stale.length > 0) {
    console.error(
      `Not in the live deck: ${stale.map((title) => title.name).join(", ")}.\n` +
        "Run `node scripts/snapshot-starter-deck.mjs` in frontend/ and commit the result.",
    );
    process.exit(1);
  }
  console.log("Every film in the snapshot is in the live deck.");
} else {
  const deck = items
    .filter((title) => title.poster_path?.startsWith("/"))
    .map(({ id, name, release_date, poster_path }) => ({ id, name, release_date, poster_path }));
  if (deck.length < 20) throw new Error(`Only ${deck.length} films with posters; keeping the old file.`);
  await writeFile(FILE, `${JSON.stringify(deck, null, 2)}\n`);
  console.log(`Wrote ${deck.length} films.`);
}
