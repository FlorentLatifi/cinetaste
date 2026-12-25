import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { chooseThreeFilms, installApiMock, mockSecondPick } from "./helpers/mockApi";
import { chooseTheme, expectTheme, THEMES } from "./helpers/theme";

/**
 * axe on every page that needs no account. The session check fails without an
 * API, so these render as they do for a first visit.
 */
const guestRoutes: { path: string; ready: string }[] = [
  { path: "/", ready: "What are we watching tonight?" },
  { path: "/login", ready: "Sign in" },
  { path: "/register", ready: "Create an account" },
  { path: "/forgot-password", ready: "Forgot your password?" },
  { path: "/reset-password", ready: "Choose a new password" },
  { path: "/reset-password?token=mock-token-abcdef", ready: "Choose a new password" },
  { path: "/privacy", ready: "Privacy" },
  { path: "/terms", ready: "Terms" },
  { path: "/confirm-registration?token=mock-token-abcdef", ready: "Finish creating your account" },
  { path: "/no-such-page", ready: "There is no page at this address." },
];

for (const theme of THEMES) {
  for (const route of guestRoutes) {
    test(`axe: ${route.path}, ${theme}`, async ({ page }) => {
      await chooseTheme(page, theme);
      await page.goto(route.path);
      await page.getByRole("heading", { name: route.ready, level: 1 }).waitFor({ timeout: 15_000 });

      await expectTheme(page, theme);
      await expectNoViolations(page);
    });
  }
}

/** The films, a choice of three, the picks and the rating row, in one theme. */
async function guestJourney(page: Page) {
  await installApiMock(page, { signedOut: true });
  await page.goto("/");
  await page.getByRole("list", { name: "Films to rate" }).getByRole("listitem").first().waitFor();
  await expectNoViolations(page);

  await chooseThreeFilms(page);
  await page.getByRole("heading", { name: mockSecondPick.name }).waitFor();
  await page.getByRole("button", { name: `Seen it — rate ${mockSecondPick.name}` }).click();
  await expectNoViolations(page);
}

for (const theme of THEMES) {
  test(`axe: choosing films and getting picks, ${theme}`, async ({ page }) => {
    await chooseTheme(page, theme);
    await guestJourney(page);
    await expectTheme(page, theme);
  });

  test(`axe: choosing films and getting picks, ${theme} and high contrast`, async ({ page }) => {
    await chooseTheme(page, theme);
    await page.addInitScript(() => window.localStorage.setItem("ct_contrast", "high"));
    await guestJourney(page);
    await expectTheme(page, theme);
  });
}

test("high contrast can be switched on from any page, signed in or not", async ({ page }) => {
  await page.goto("/login");
  await page.getByRole("heading", { name: "Sign in" }).waitFor();

  const toggle = page.getByRole("button", { name: "High contrast" });
  await expect(toggle).toHaveAttribute("aria-pressed", "false");
  await toggle.click();
  await expect(page.locator("html")).toHaveAttribute("data-contrast", "high");
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
});

test("the app opens dark, also on a device that prefers light", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto("/login");
  await expectTheme(page, "dark");
});

test("the light theme can be switched on from any page, and is remembered", async ({ page }) => {
  await page.goto("/login");
  const toggle = page.getByRole("button", { name: "Light theme" });
  await expect(toggle).toHaveAttribute("aria-pressed", "false");
  await toggle.click();
  await expectTheme(page, "light");

  await page.reload();
  await expectTheme(page, "light");
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
});

test("forced-colors mode keeps login usable", async ({ page }) => {
  await page.emulateMedia({ forcedColors: "active" });
  await page.goto("/login");
  await page.getByRole("heading", { name: "Sign in" }).waitFor();
  await expect(page.getByLabel("Email")).toBeVisible();
  await expect(page.getByRole("button", { name: "Sign in" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Create an account" })).toBeVisible();
});

async function expectNoViolations(page: Page) {
  const results = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(results.violations, formatViolations(results.violations)).toEqual([]);
}

function formatViolations(
  violations: { id: string; impact?: string | null; help: string; nodes: { target: unknown[] }[] }[],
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
