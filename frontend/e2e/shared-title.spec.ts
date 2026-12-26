import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import {
  installApiMock,
  MOCK_SIGNUP_PASSWORD,
  mockSearched,
  mockSharedTitle,
  mockTitle,
} from "./helpers/mockApi";
import { chooseTheme, expectTheme, THEMES } from "./helpers/theme";

/** A film's link, opened by someone who was sent it and has no account. */

const FILM = `/titles/${mockSharedTitle.id}`;
const PHONE = { width: 390, height: 664 };

const name = (page: Page) => page.getByRole("heading", { name: mockSharedTitle.name, level: 1 });
const love = (page: Page) => page.getByRole("button", { name: "I love this film" });
const remove = (page: Page, film: string) => page.getByRole("button", { name: `Remove ${film}` });

/** Every request that only an account may make. */
function watchPrivateRequests(page: Page): string[] {
  const seen: string[] = [];
  page.on("request", (request) => {
    const path = new URL(request.url()).pathname;
    if (/\/api\/v1\/(titles|me|watchlist|recommendations)/.test(path)) seen.push(path);
  });
  return seen;
}

async function expectNoViolations(page: Page) {
  const { violations } = await new AxeBuilder({ page }).analyze();
  expect(violations.map((v) => `${v.id}: ${v.nodes[0]?.target}`)).toEqual([]);
}

async function expectNoSidewaysScroll(page: Page) {
  const wider = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(wider).toBeLessThanOrEqual(0);
}

test.describe("a shared film", () => {
  test.use({ locale: "en-GB", timezoneId: "Europe/London" });

  for (const theme of THEMES) {
    for (const contrast of ["normal", "high"]) {
      test(`shows the film and passes axe, ${theme}, ${contrast} contrast`, async ({ page }) => {
        await chooseTheme(page, theme);
        await page.addInitScript((v) => window.localStorage.setItem("ct_contrast", v), contrast);
        await installApiMock(page, { signedOut: true });
        const privateRequests = watchPrivateRequests(page);
        await page.goto(FILM);

        await expect(name(page)).toBeVisible();
        await expect(page.getByText(mockSharedTitle.overview!)).toBeVisible();
        await expect(page.getByText("On Netflix")).toBeVisible();
        await expect(page.getByText("Ava Voss")).toBeVisible();
        await expect(page.getByRole("heading", { name: "Cast" })).toBeVisible();
        await expect(page).toHaveTitle("Mock Shared Film (2010) | CineTaste");
        await expectTheme(page, theme);
        await expectNoViolations(page);
        expect(privateRequests).toEqual([]);
      });
    }
  }

  test("offers nothing that needs an account", async ({ page }) => {
    await installApiMock(page, { signedOut: true });
    await page.goto(FILM);
    await expect(love(page)).toBeVisible();
    await expect(page.getByRole("main").getByRole("button")).toHaveCount(1);
  });

  test("becomes the first of the three films, and two more give picks", async ({ page }) => {
    await installApiMock(page, { signedOut: true });
    await page.goto(FILM);
    await expect(page.getByText("Then choose two more", { exact: false })).toBeVisible();

    await love(page).click();

    await expect(page).toHaveURL(/\/$/);
    await expect(remove(page, mockSharedTitle.name)).toBeVisible();
    const wall = page.getByRole("list", { name: "Films to rate" });
    for (const film of [mockTitle.name, "Mock Sequel"]) {
      await wall.getByRole("button", { name: `Loved it — ${film}` }).click();
    }
    await page.getByRole("button", { name: "Show my picks" }).click();
    await expect(page).toHaveURL(/\/picks$/);
  });

  test("keeps the films that were already chosen", async ({ page }) => {
    await installApiMock(page, { signedOut: true });
    await page.goto("/");
    await page.getByRole("button", { name: `Loved it — ${mockTitle.name}` }).click();
    await expect(remove(page, mockTitle.name)).toBeVisible();

    await page.goto(FILM);
    await expect(page.getByText("Then choose one more", { exact: false })).toBeVisible();
    await love(page).click();

    await expect(remove(page, mockTitle.name)).toBeVisible();
    await expect(remove(page, mockSharedTitle.name)).toBeVisible();
  });

  test("is there again after signing in from it", async ({ page }) => {
    await installApiMock(page, { signedOut: true });
    await page.goto(FILM);
    await page.getByRole("link", { name: "Sign in" }).click();
    await page.getByLabel("Email").fill("someone@example.com");
    await page.getByLabel("Password", { exact: true }).fill(MOCK_SIGNUP_PASSWORD);
    await page.getByRole("button", { name: "Sign in" }).click();

    await expect(page).toHaveURL(new RegExp(`${FILM}$`));
    await expect(page.getByRole("group", { name: /^Actions for/ })).toBeVisible();
    await expect(love(page)).toHaveCount(0);
  });

  test("shows a signed-in person their own page, and never the visitor's first", async ({
    page,
  }) => {
    await installApiMock(page, { refreshDelayMs: 400 });
    const guestRequests: string[] = [];
    page.on("request", (r) => {
      if (r.url().includes("/guest/titles/")) guestRequests.push(r.url());
    });
    await page.goto(FILM);
    await expect(page.getByRole("group", { name: /^Actions for/ })).toBeVisible();
    await expect(love(page)).toHaveCount(0);
    expect(guestRequests).toEqual([]);
  });

  test("asks a signed-in person to try again when their session can't be checked", async ({
    page,
  }) => {
    await installApiMock(page, { failOnce: ["/auth/refresh"] });
    await page.goto(FILM);
    await expect(page.getByRole("heading", { name: "We can’t reach CineTaste." })).toBeVisible();
    await expect(love(page)).toHaveCount(0);

    await page.getByRole("button", { name: "Try again" }).click();
    await expect(page.getByRole("group", { name: /^Actions for/ })).toBeVisible();
  });

  test("is called a series when it is one", async ({ page }) => {
    await installApiMock(page, { signedOut: true });
    await page.route(`**/guest/titles/*`, (route) =>
      route.fulfill({ json: { ...mockSharedTitle, media_type: "tv" } }),
    );
    await page.goto(FILM);
    await expect(page.getByRole("button", { name: "I love this series" })).toBeVisible();
  });

  test("can be opened and loved with the keyboard alone", async ({ page }) => {
    await installApiMock(page, { signedOut: true });
    await page.goto(FILM);
    await love(page).waitFor();
    for (let i = 0; i < 10; i++) {
      await page.keyboard.press("Tab");
      if (await love(page).evaluate((el) => el === document.activeElement)) break;
    }
    await expect(love(page)).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(remove(page, mockSharedTitle.name)).toBeVisible();
  });
});

test.describe("a link that doesn't work out", () => {
  for (const id of [mockSearched.id, "603"]) {
    test(`says the film isn't here and offers a way on, ${id}`, async ({ page }) => {
      await installApiMock(page, { signedOut: true });
      await page.goto(`/titles/${id}`);
      await expect(page.getByRole("heading", { name: "This film isn’t here." })).toBeVisible();
      await expectNoViolations(page);
      await page.getByRole("link", { name: "Choose films you love" }).click();
      await expect(page).toHaveURL(/\/$/);
    });
  }

  test("a failed load can be tried again", async ({ page }) => {
    await installApiMock(page, {
      signedOut: true,
      failOnce: [`/guest/titles/${mockSharedTitle.id}`],
    });
    await page.goto(FILM);
    await expect(page.getByText("The server is having a moment.")).toBeVisible();
    await page.getByRole("button", { name: "Try again" }).click();
    await expect(name(page)).toBeVisible();
  });

  test("says it is loading while the film is on its way", async ({ page }) => {
    await installApiMock(page, { signedOut: true });
    await page.route("**/guest/titles/*", () => undefined);
    await page.goto(FILM);
    await expect(page.getByRole("heading", { name: "Loading the film" })).toBeAttached();
    await expect(page.getByText("One moment.")).toBeVisible();
  });
});

test.describe("on a phone", () => {
  test.use({ viewport: PHONE, isMobile: true, hasTouch: true, locale: "en-GB", timezoneId: "Europe/London" });

  test("the film, where it is on and the button are in view at once", async ({ page }) => {
    await installApiMock(page, { signedOut: true });
    await page.goto(FILM);
    for (const part of [name(page), page.getByText("On Netflix"), love(page)]) {
      await expect(part).toBeInViewport({ ratio: 1 });
    }
  });

  for (const { width, text } of [
    { width: 320, text: 16 },
    { width: 390, text: 24 },
  ]) {
    test(`nothing scrolls sideways at ${width} px with ${text} px text`, async ({ page }) => {
      await page.setViewportSize({ width, height: 640 });
      const browser = await page.context().newCDPSession(page);
      await browser.send("Page.setFontSizes", { fontSizes: { standard: text, fixed: text } });
      await installApiMock(page, { signedOut: true });
      await page.goto(FILM);
      await name(page).waitFor();
      await page.getByRole("heading", { name: "Cast" }).waitFor();
      await expectNoSidewaysScroll(page);
    });
  }
});
