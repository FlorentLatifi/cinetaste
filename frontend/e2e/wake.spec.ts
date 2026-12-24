import { expect, test, type Page } from "@playwright/test";
import { installApiMock, mockDeck } from "./helpers/mockApi";

/**
 * The first page a visitor opens starts waking the sleeping API with one
 * /health request, and never waits for it.
 */

const FRONT_PAGE = "What are we watching tonight?";

/** Count /health requests and hold them unanswered, like an API still asleep. */
async function countHealthRequests(page: Page) {
  const seen: string[] = [];
  await page.route("**/api/v1/health", (route) => {
    seen.push(route.request().method());
    // Never answered: the page must not depend on it.
  });
  return seen;
}

test("The front page sends one /health and doesn't wait for it", async ({ page }) => {
  await installApiMock(page, { signedOut: true });
  const health = await countHealthRequests(page);

  await page.goto("/");

  await expect(page.getByRole("heading", { name: FRONT_PAGE })).toBeVisible();
  await expect.poll(() => health).toEqual(["GET"]);
});

test("A reload in the same tab does not send /health again", async ({ page }) => {
  await installApiMock(page, { signedOut: true });
  const health = await countHealthRequests(page);

  await page.goto("/");
  await expect.poll(() => health).toHaveLength(1);
  await page.reload();

  await expect(page.getByRole("heading", { name: FRONT_PAGE })).toBeVisible();
  expect(health).toHaveLength(1);
});

test("Other pages do not send /health", async ({ page }) => {
  await installApiMock(page, { signedOut: true });
  const health = await countHealthRequests(page);

  await page.goto("/login");

  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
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
  const films = page.getByRole("list", { name: "Films to rate" }).getByRole("listitem");
  await expect(films).toHaveCount(18, { timeout: 5_000 });

  // The next page comes from the same copy, without repeating a film.
  await page.getByRole("button", { name: "Show more films" }).click();
  await expect(films).toHaveCount(36, { timeout: 5_000 });
  const names = await films.getByRole("heading").allTextContents();
  expect(new Set(names).size).toBe(36);
});

/** Tap the first three films and ask for picks. */
async function tapThree(page: Page) {
  const films = page.getByRole("list", { name: "Films to rate" }).getByRole("button");
  await expect(films.first()).toBeVisible();
  for (let i = 0; i < 3; i++) await films.nth(i).click();
  await page.getByRole("button", { name: "Show my picks" }).click();
}

test("A sleeping API does not hold up the first picks, and its own join them", async ({ page }) => {
  await installApiMock(page, { signedOut: true });
  await page.route("**/api/v1/guest/cards**", () => undefined);
  let wakeUp = () => {};
  const awake = new Promise<void>((resolve) => (wakeUp = resolve));
  await page.route("**/api/v1/guest/recommendations", async (route) => {
    await awake;
    await route.fallback();
  });
  await page.goto("/");
  await tapThree(page);

  await expect(page.getByRole("heading", { name: "Picks for tonight" })).toBeVisible({
    timeout: 5_000,
  });
  const picks = page.getByRole("list").getByRole("listitem").filter({ has: page.locator(".pick-title") });
  await expect(picks).toHaveCount(10);
  const before = await page.locator(".pick-title").allTextContents();
  // Each one says why, though no server was asked.
  for (const line of await page.locator(".pick .frame-line").allTextContents()) {
    expect(line.trim()).not.toBe("");
  }

  // Answered before the server is up: it stays answered.
  await page.getByRole("button", { name: `Not for me — ${before[0]}` }).click();
  await expect(picks).toHaveCount(9);
  wakeUp();

  await expect(picks).toHaveCount(11);
  const after = await page.locator(".pick-title").allTextContents();
  expect(after).toEqual([...before.slice(1), "Mock Discovery", "Mock Gem"]);
});

test("Waiting for picks from a sleeping API says why", async ({ page }) => {
  // Films the copy knows nothing about: only the server can answer.
  await page.addInitScript(
    ([draft]) => window.localStorage.setItem("cinetaste.guestDraft.v1", draft),
    [
      JSON.stringify({
        savedAt: Date.now(),
        saved: [],
        reactions: mockDeck.slice(0, 3).map(({ id }) => ({ title_id: id, action: "rate_4" })),
        films: Object.fromEntries(
          mockDeck.slice(0, 3).map(({ id, name }) => [id, { name, poster_path: null }]),
        ),
      }),
    ],
  );
  await installApiMock(page, { signedOut: true });
  await sleepingGuestApi(page);
  await page.goto("/picks");

  await expect(page.getByRole("heading", { name: "Finding picks for you" })).toBeAttached();
  await expect(page.getByText(/^Finding films for someone who loves/)).toBeVisible();
  await expect(page.getByText(/Waking the server/)).toBeVisible({ timeout: 8_000 });
});
