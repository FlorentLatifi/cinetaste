import { expect, test } from "@playwright/test";
import { installApiMock } from "./helpers/mockApi";

/**
 * Headless Chromium hides scrollbars, so anything sized from the viewport's
 * width passes there and still overflows on a desktop that shows them.
 */
test.use({ launchOptions: { ignoreDefaultArgs: ["--hide-scrollbars"] } });

for (const width of [1024, 1440]) {
  test(`the front page fits beside a scrollbar, ${width} wide`, async ({ page }) => {
    await page.setViewportSize({ width, height: 768 });
    await installApiMock(page, { signedOut: true });
    await page.goto("/");
    await page.getByRole("heading", { level: 1 }).waitFor();
    await page.evaluate(() => document.fonts.ready);

    const { room, content } = await page.evaluate(() => ({
      room: document.documentElement.clientWidth,
      content: document.documentElement.scrollWidth,
    }));
    // Without a scrollbar taking room, this test would check nothing.
    expect(room).toBeLessThan(width);
    expect(content).toBeLessThanOrEqual(room);
  });
}
