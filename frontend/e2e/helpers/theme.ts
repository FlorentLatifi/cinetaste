import { expect, type Page } from "@playwright/test";

export const THEMES = ["light", "dark"] as const;
export type Theme = (typeof THEMES)[number];

/**
 * The app opens dark whatever the device prefers, so a test of the light theme
 * has to choose it, as a person would. Call before the page is opened.
 */
export async function chooseTheme(page: Page, theme: Theme): Promise<void> {
  await page.addInitScript((value) => window.localStorage.setItem("ct_color_scheme", value), theme);
}

/** So a test that says "light" can't quietly run in the dark. */
export async function expectTheme(page: Page, theme: Theme): Promise<void> {
  await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
}
