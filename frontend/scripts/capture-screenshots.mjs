/**
 * Capture the README screenshots from a running stack (also a real end-to-end
 * smoke test: it chooses films as a guest, registers, rates and opens a film
 * through the actual API).
 *
 *   # terminal 1: docker compose up        (API on :8000)
 *   # terminal 2: npm run dev              (SPA on :5173)
 *   node scripts/capture-screenshots.mjs [baseURL]
 *
 * Writes PNGs to docs/screenshots/.
 */
import { mkdir } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";

const here = dirname(fileURLToPath(import.meta.url));
const outDir = resolve(here, "../../docs/screenshots");
const baseURL = process.argv[2] ?? "http://127.0.0.1:5173";
const laptop = { viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 };
const phone = {
  viewport: { width: 390, height: 664 },
  deviceScaleFactor: 2,
  isMobile: true,
  hasTouch: true,
};
const email = `demo_${Date.now()}@example.com`;
const password = "demo-password-123";

async function shot(page, name) {
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(800); // let the pictures arrive
  await page.screenshot({ path: `${outDir}/${name}.png` });
  console.log(`captured ${name}.png`);
}

/** Answer films on the account's four-step scale until there are enough. */
async function rateSixFilms(page) {
  await page.getByRole("list", { name: "Films to rate" }).getByRole("listitem").first().waitFor();
  const answers = ["Loved it", "Really liked it", "Loved it", "Didn't like it", "Really liked it", "It was ok"];
  for (const [i, answer] of answers.entries()) {
    const go = page.getByRole("button", { name: "Show my picks" });
    if (await go.isVisible()) break;
    await page.getByRole("button", { name: new RegExp(`^${answer} — `) }).nth(i).click();
  }
}

const run = async () => {
  await mkdir(outDir, { recursive: true });
  const browser = await chromium.launch();
  const page = await browser.newPage(laptop);

  // 1. The front page, and three films chosen on it
  await page.goto(baseURL, { waitUntil: "networkidle" });
  await shot(page, "01-front-page");
  const films = page.getByRole("list", { name: "Films to rate" }).getByRole("button");
  for (const i of [3, 6, 13]) await films.nth(i).click();

  // 2. Picks without an account, each with its reason
  await page.getByRole("button", { name: "Show my picks" }).click();
  await page.getByRole("heading", { name: "Picks for tonight" }).waitFor({ timeout: 60_000 });
  await shot(page, "02-picks");

  // 3. An account: the three films come along, three more finish it
  await page.getByRole("link", { name: "Create a free account" }).click();
  await page.getByLabel("Email").fill(email);
  await page.locator('input[type="password"]').fill(password);
  await page.getByRole("button", { name: "Create account" }).click();
  await page.waitForURL(/\/onboarding$/, { timeout: 20_000 }).catch(async () => {
    throw new Error(`registration did not navigate: ${await page.locator("body").innerText()}`);
  });
  await rateSixFilms(page);
  await shot(page, "03-rating");
  await page.getByRole("button", { name: "Show my picks" }).click();
  await page.getByRole("heading", { name: "Picks for tonight" }).waitFor({ timeout: 30_000 });

  // 4. One film, opened from its pick
  await page.locator("a.pick-frame").first().click();
  await page.waitForURL(/\/titles\//, { timeout: 20_000 });
  await page.waitForLoadState("networkidle");
  await shot(page, "04-film");

  // 5. What the answers add up to
  await page.goto(`${baseURL}/account`, { waitUntil: "networkidle" });
  await page.getByRole("heading", { name: "You keep liking" }).waitFor({ timeout: 20_000 });
  await shot(page, "05-taste");

  // 6. The same evening on a phone, in the dark
  const context = await browser.newContext({ ...phone, colorScheme: "dark" });
  const dark = await context.newPage();
  await dark.goto(`${baseURL}/login`, { waitUntil: "networkidle" });
  await dark.getByLabel("Email").fill(email);
  await dark.locator('input[type="password"]').fill(password);
  await dark.getByRole("button", { name: "Sign in" }).click();
  await dark.getByRole("heading", { name: "Picks for tonight" }).waitFor({ timeout: 30_000 });
  await shot(dark, "06-phone-dark");

  await browser.close();
  console.log(`\nScreenshots written to ${outDir}`);
};

run().catch((error) => {
  console.error(error);
  process.exit(1);
});
