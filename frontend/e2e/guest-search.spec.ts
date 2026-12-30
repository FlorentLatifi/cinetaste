import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { installApiMock, mockSearched, mockTitle } from "./helpers/mockApi";
import { chooseTheme, expectTheme, THEMES } from "./helpers/theme";

/** The front page's second way in: a film found by name counts like any other. */

const field = (page: Page) => page.getByRole("searchbox", { name: "Film or series" });
const results = (page: Page) => page.getByRole("list", { name: "Search results" });
const result = (page: Page) =>
  results(page).getByRole("button", { name: `Loved it — ${mockSearched.name}` });
const wall = (page: Page) => page.getByRole("list", { name: "Films to rate" });
const remove = (page: Page) =>
  page.getByRole("button", { name: `Remove ${mockSearched.name}` });

/** Every search the page sends, by the words it asked for. */
function watchSearches(page: Page): string[] {
  const asked: string[] = [];
  page.on("request", (request) => {
    if (request.url().includes("/guest/search")) {
      expect(request.url()).not.toContain("?");
      asked.push((request.postDataJSON() as { q: string }).q);
    }
  });
  return asked;
}

async function open(page: Page) {
  await installApiMock(page, { signedOut: true });
  await page.goto("/");
  await wall(page).getByRole("listitem").first().waitFor();
}

async function expectNoViolations(page: Page) {
  const { violations } = await new AxeBuilder({ page }).analyze();
  expect(violations.map((v) => `${v.id}: ${v.nodes[0]?.target}`)).toEqual([]);
}

for (const theme of THEMES) {
  test(`a searched film is chosen and explains a pick, ${theme}`, async ({ page }) => {
    await chooseTheme(page, theme);
    await open(page);
    await expectTheme(page, theme);

    await field(page).fill("searched");
    await expect(page.getByRole("status").filter({ hasText: "1 result for" })).toBeVisible();
    await expectNoViolations(page);

    await result(page).click();
    await expect(result(page)).toHaveAttribute("aria-pressed", "true");
    await expect(remove(page)).toBeVisible();
    for (const name of [mockTitle.name, "Mock Sequel"]) {
      await wall(page).getByRole("button", { name: `Loved it — ${name}` }).click();
    }
    await expectNoViolations(page);

    await page.getByRole("button", { name: "Show my picks" }).click();
    await expect(page.getByText(`Because you loved ${mockSearched.name}.`).first()).toBeVisible();
  });
}

test("a searched film is still chosen after a reload", async ({ page }) => {
  await open(page);
  await field(page).fill("searched");
  await result(page).click();

  await page.reload();

  await expect(remove(page)).toBeVisible();
});

test("a film can be searched for and chosen with the keyboard alone", async ({ page }) => {
  await open(page);

  for (let i = 0; i < 60; i++) {
    await page.keyboard.press("Tab");
    if (await field(page).evaluate((el) => el === document.activeElement)) break;
  }
  await expect(field(page)).toBeFocused();
  await page.keyboard.type("searched");
  await result(page).waitFor();

  await page.keyboard.press("Tab");
  await expect(result(page)).toBeFocused();
  await page.keyboard.press("Space");
  await expect(result(page)).toHaveAttribute("aria-pressed", "true");

  // The bar came up with the choice: what has the focus must not be under it.
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Tab");
  const tile = (await result(page).boundingBox())!;
  const bar = (await page.getByRole("region", { name: "Your films" }).boundingBox())!;
  expect(tile.y).toBeLessThan(bar.y);
});

test("typing sends one search for the words, not one a letter", async ({ page }) => {
  await open(page);
  const asked = watchSearches(page);

  await field(page).pressSequentially("searched", { delay: 60 });
  await result(page).waitFor();

  expect(asked).toEqual(["searched"]);
});

test("nothing found says what was searched, and one letter searches nothing", async ({
  page,
}) => {
  await open(page);
  const asked = watchSearches(page);

  await field(page).fill("z");
  await expect(page.getByText("Type at least two letters.")).toBeVisible();
  await field(page).fill("zzzz");

  await expect(page.getByText("Nothing here called “zzzz”.", { exact: false })).toBeVisible();
  await expect(results(page)).toHaveCount(0);
  expect(asked).toEqual(["zzzz"]);
  await expectNoViolations(page);

  // A film we lack can be added by someone with an account.
  await page.locator("section.find").getByRole("link", { name: "Create a free account" }).click();
  await expect(page).toHaveURL(/\/register$/);
});

test("a failed search offers to try again", async ({ page }) => {
  await installApiMock(page, { signedOut: true, failOnce: ["/guest/search"] });
  await page.goto("/");
  await field(page).fill("searched");

  await expect(page.getByText("The server is having a moment.")).toBeVisible();
  await page.getByRole("button", { name: "Try again" }).click();

  await expect(result(page)).toBeVisible();
  await expect(field(page)).toBeFocused();
});

test("a long word that finds nothing leaves the page no wider than a small phone", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await open(page);

  await field(page).fill("w".repeat(80));
  await expect(page.getByText("Nothing here called", { exact: false })).toBeVisible();

  const wider = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(wider).toBeLessThanOrEqual(0);
});

test("clearing the field while a search is on its way leaves it empty", async ({ page }) => {
  await open(page);
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route("**/api/v1/guest/search", async (route) => {
    await held;
    await route.fallback().catch(() => undefined);
  });

  const sent = page.waitForRequest("**/api/v1/guest/search");
  await field(page).fill("searched");
  await sent;
  await field(page).fill("");
  release();

  await expect(page.getByRole("status").filter({ hasText: /\S/ })).toHaveCount(0);
  await expect(results(page)).toHaveCount(0);
});

test("results leave with the words they answered", async ({ page }) => {
  await open(page);
  await field(page).fill("searched");
  await result(page).waitFor();

  await field(page).fill("s");

  await expect(page.getByText("Type at least two letters.")).toBeVisible();
  await expect(results(page)).toHaveCount(0);
});

test("Enter tries a failed search again", async ({ page }) => {
  await installApiMock(page, { signedOut: true, failOnce: ["/guest/search"] });
  await page.goto("/");
  await field(page).fill("searched");
  await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();

  await field(page).press("Enter");

  await expect(result(page)).toBeVisible();
});

test("an account choosing its first films has no guest search", async ({ page }) => {
  await installApiMock(page, { onboardingComplete: false });
  await page.goto("/onboarding");
  await page.getByRole("list", { name: "Films to rate" }).getByRole("listitem").first().waitFor();

  await expect(field(page)).toHaveCount(0);
});
