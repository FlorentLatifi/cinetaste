// Time from opening the landing page to the first guest recommendation.
//
// Run it when the API has been idle for 15+ minutes (Render's free instance is
// asleep then); the "first API answer" line tells you whether it really was.
// It follows the fastest possible visitor: no reading time, three ratings, and
// "Show my picks". Nothing is stored server-side in guest mode.
//
//   node scripts/measure-cold-start.mjs [base-url] [share-url]
//
// A protected Vercel preview needs a share link (`?_vercel_share=...`) as the
// second argument. It is fetched without rendering, only to get the access
// cookie, so the measured visit still starts with an empty cache.
import { chromium } from "@playwright/test";

const baseUrl = process.argv[2] ?? "https://cinetaste-rho.vercel.app";
const shareUrl = process.argv[3];
const TIMEOUT_MS = 180_000;

const browser = await chromium.launch();
const context = await browser.newContext();
if (shareUrl) await context.request.get(shareUrl);
const page = await context.newPage();
page.setDefaultTimeout(TIMEOUT_MS);

const start = Date.now();
const since = () => Date.now() - start;
const marks = {};
const apiCalls = [];

page.on("request", (req) => {
  const url = new URL(req.url());
  if (url.pathname.startsWith("/api/")) req._sentAt = since();
});
page.on("requestfinished", async (req) => {
  const url = new URL(req.url());
  if (!url.pathname.startsWith("/api/")) return;
  const res = await req.response();
  apiCalls.push({
    path: `${req.method()} ${url.pathname}`,
    status: res?.status(),
    sentMs: req._sentAt,
    doneMs: since(),
  });
});
page.on("requestfailed", (req) => {
  const url = new URL(req.url());
  if (!url.pathname.startsWith("/api/")) return;
  apiCalls.push({
    path: `${req.method()} ${url.pathname}`,
    status: `failed: ${req.failure()?.errorText}`,
    sentMs: req._sentAt,
    doneMs: since(),
  });
});

await page.goto(baseUrl, { waitUntil: "domcontentloaded" });
await page.getByRole("link", { name: /Try it now/i }).waitFor();
marks.landingVisible = since();

await page.getByRole("link", { name: /Try it now/i }).click();
const groups = page.getByRole("group", { name: /^Rate / });
await groups.first().waitFor();
marks.cardsVisible = since();

for (let i = 0; i < 3; i++) {
  await groups.nth(i).getByRole("button", { name: /^Really liked it/ }).click();
}
await page.getByRole("button", { name: /Show my picks/i }).click();
await page.getByRole("heading", { name: /what we.d watch/i }).waitFor();
marks.firstRecommendation = since();

await browser.close();

apiCalls.sort((a, b) => (a.sentMs ?? 0) - (b.sentMs ?? 0));
console.log(JSON.stringify({ baseUrl, at: new Date(start).toISOString(), marks, apiCalls }, null, 2));
