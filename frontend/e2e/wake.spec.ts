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
