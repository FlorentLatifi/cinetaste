import { expect, test, type Page } from "@playwright/test";
import { installApiMock } from "./helpers/mockApi";

/**
 * The first page a visitor opens starts waking the sleeping API with one
 * /health request, and never waits for it.
 */

const LANDING_HEADING = "Rate three films. Get tonight’s picks. Every pick explained.";

/** Count /health requests and hold them unanswered, like an API still asleep. */
async function countHealthRequests(page: Page) {
  const seen: string[] = [];
  await page.route("**/api/v1/health", (route) => {
    seen.push(route.request().method());
    // Never answered: the page must not depend on it.
  });
  return seen;
}

test("Landing sends one /health and shows the page without waiting for it", async ({ page }) => {
  await installApiMock(page, { signedOut: true });
  const health = await countHealthRequests(page);

  await page.goto("/");

  await expect(page.getByRole("heading", { name: LANDING_HEADING })).toBeVisible();
  await expect.poll(() => health).toEqual(["GET"]);
});

test("/try as the first page sends one /health", async ({ page }) => {
  await installApiMock(page, { signedOut: true });
  const health = await countHealthRequests(page);

  await page.goto("/try");

  await expect(page.getByRole("heading", { name: "Rate what you know" })).toBeVisible();
  await expect.poll(() => health).toEqual(["GET"]);
});

test("A reload in the same tab does not send /health again", async ({ page }) => {
  await installApiMock(page, { signedOut: true });
  const health = await countHealthRequests(page);

  await page.goto("/");
  await expect.poll(() => health).toHaveLength(1);
  await page.goto("/try");
  await page.reload();

  await expect(page.getByRole("heading", { name: "Rate what you know" })).toBeVisible();
  expect(health).toHaveLength(1);
});

test("Other pages do not send /health", async ({ page }) => {
  await installApiMock(page, { signedOut: true });
  const health = await countHealthRequests(page);

  await page.goto("/login");

  await expect(page.getByRole("heading", { name: /match how you actually watch/i })).toBeVisible();
  expect(health).toHaveLength(0);
});

/** Every guest request hangs, like Render holding it while the API starts. */
async function sleepingGuestApi(page: Page) {
  await page.route("**/api/v1/guest/**", () => undefined);
}

test("A sleeping API does not hold up the first films", async ({ page }) => {
  await installApiMock(page, { signedOut: true });
  await sleepingGuestApi(page);

  await page.goto("/");
  await expect(page.locator(".landing-wall img").first()).toBeAttached({ timeout: 5_000 });

  await page.getByRole("link", { name: /Try it now/ }).click();
  const films = page.getByRole("list", { name: "Films to rate" }).getByRole("listitem");
  await expect(films).toHaveCount(15, { timeout: 5_000 });

  // The next page comes from the same copy, without repeating a film.
  await page.getByRole("button", { name: "Show more films" }).click();
  await expect(films).toHaveCount(30, { timeout: 5_000 });
  const names = await films.getByRole("heading").allTextContents();
  expect(new Set(names).size).toBe(30);
});

test("Waiting for picks from a sleeping API says why", async ({ page }) => {
  await installApiMock(page, { signedOut: true });
  await sleepingGuestApi(page);
  await page.goto("/try");

  const films = page.getByRole("group", { name: /^Rate / });
  await expect(films.first()).toBeVisible();
  for (let i = 0; i < 3; i++) {
    await films.nth(i).getByRole("button", { name: /^Loved it/ }).click();
  }
  await page.getByRole("button", { name: /Show my picks/i }).click();

  await expect(page.getByRole("heading", { name: "Finding picks for you" })).toBeVisible();
  await expect(page.getByText(/Waking the server/)).toBeVisible({ timeout: 8_000 });
});
