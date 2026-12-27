import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { installApiMock, mockTitle } from "./helpers/mockApi";
import { chooseTheme, expectTheme, THEMES } from "./helpers/theme";

/**
 * axe on the signed-in pages, with the session and data mocked (no API).
 */
const authRoutes: { path: string; ready: string }[] = [
  { path: "/", ready: "Picks for tonight" },
  { path: "/search?q=mock", ready: "1 result for “mock”" },
  { path: "/watchlist", ready: "Watchlist" },
  { path: "/history", ready: "History" },
  { path: "/account", ready: "A11y Tester" },
  { path: `/titles/${mockTitle.id}`, ready: mockTitle.name },
];

for (const theme of THEMES) {
  for (const route of authRoutes) {
    test(`axe (auth): ${route.path}, ${theme}`, async ({ page }) => {
      await chooseTheme(page, theme);
      await installApiMock(page, { onboardingComplete: true });
      await page.goto(route.path);
      await page.getByRole("heading", { name: route.ready }).first().waitFor({ timeout: 15_000 });
      await expect(page.getByRole("link", { name: "Skip to main content" })).toBeAttached();
      await expectTheme(page, theme);
      await expectNoViolations(page);
    });
  }
}

test("axe (auth): the bar at the bottom of a phone", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 664 });
  await installApiMock(page, { onboardingComplete: true });
  await page.goto("/watchlist");
  await page.getByRole("heading", { name: "Watchlist" }).waitFor();
  await expect(page.getByRole("navigation", { name: "Primary" })).toBeVisible();
  await expectNoViolations(page);
});

for (const theme of THEMES) {
  test(`axe (auth): /onboarding, before and after a rating, ${theme}`, async ({ page }) => {
    await chooseTheme(page, theme);
    await installApiMock(page, { onboardingComplete: false });
    await page.goto("/onboarding");
    await page.getByRole("heading", { name: mockTitle.name }).waitFor({ timeout: 15_000 });
    await expectNoViolations(page);
    await page.getByRole("button", { name: `Loved it — ${mockTitle.name}` }).click();
    await page.getByRole("region", { name: "Your films" }).waitFor();
    await expectTheme(page, theme);
    await expectNoViolations(page);
  });
}

for (const theme of THEMES) {
  test(`axe (auth): /account, bringing ratings from Letterboxd, ${theme}`, async ({ page }) => {
    await chooseTheme(page, theme);
    await installApiMock(page, { onboardingComplete: true });
    await page.goto("/account");
    await page.getByLabel("Letterboxd ratings file").setInputFiles({
      name: "ratings.csv",
      mimeType: "text/csv",
      buffer: Buffer.from("Name,Year,Rating\nHeat,1995,4.5\nUnknown Film,2001,3"),
    });
    await page.getByRole("button", { name: "Add them", exact: true }).waitFor();
    await expectTheme(page, theme);
    await expectNoViolations(page);
    await page.getByRole("button", { name: "Add them", exact: true }).click();
    await page.getByText("1 isn’t in CineTaste yet").click();
    await expectNoViolations(page);
    await page.getByRole("button", { name: "Undo the import" }).click();
    await page.getByRole("dialog").waitFor();
    await expectNoViolations(page);
  });
}

test("axe (auth): deleting an account", async ({ page }) => {
  await installApiMock(page, { onboardingComplete: true });
  await page.goto("/account");
  await page.getByRole("button", { name: "Delete my account" }).click();
  await page.getByLabel("Type DELETE to confirm").waitFor();
  await expectNoViolations(page);
});

async function expectNoViolations(page: Page) {
  const results = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(results.violations, formatViolations(results.violations)).toEqual([]);
}

function formatViolations(
  violations: {
    id: string;
    impact?: string | null;
    help: string;
    nodes: { target: unknown[] }[];
  }[],
): string {
  if (!violations.length) return "";
  return violations
    .map((v) => {
      const targets = v.nodes
        .slice(0, 5)
        .map((n) => `  - ${JSON.stringify(n.target)}`)
        .join("\n");
      return `[${v.impact ?? "unknown"}] ${v.id}: ${v.help}\n${targets}`;
    })
    .join("\n\n");
}
