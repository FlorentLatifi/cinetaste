import type { Page } from "@playwright/test";

/** Answers every picture from TMDB, so what depends on one having loaded can be seen. */
export async function servePictures(page: Page): Promise<void> {
  await page.route("https://image.tmdb.org/**", (route) =>
    route.fulfill({
      contentType: "image/svg+xml",
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="780" height="439"><rect width="780" height="439" fill="#456"/></svg>',
    }),
  );
}
