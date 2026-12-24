import { expect, test, type Locator, type Page } from "@playwright/test";
import {
  chooseThreeFilms,
  installApiMock,
  mockReason,
  mockSecondPick,
  mockTitle,
} from "./helpers/mockApi";

/**
 * What the screen has to show without scrolling, and what may never cover what.
 *
 * 390 × 664 is an iPhone with Safari's bars out: the least room most visitors
 * have. The first version of the picks failed here. The reason, the one thing
 * this product adds to a list of films, and every button sat below the fold.
 */
const PHONE = { width: 390, height: 664 };

/** Whole on screen, and not underneath anything, once whatever is moving has settled. */
async function expectInPlainSight(page: Page, locator: Locator) {
  await expect(async () => {
    const seen = await locator.evaluate((element) => {
      const box = element.getBoundingClientRect();
      const onTop = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
      return {
        top: Math.round(box.top),
        bottom: Math.round(box.bottom),
        screen: window.innerHeight,
        covered: !onTop || !(element.contains(onTop) || onTop.contains(element)),
      };
    });
    expect(seen.top, JSON.stringify(seen)).toBeGreaterThanOrEqual(0);
    expect(seen.bottom, JSON.stringify(seen)).toBeLessThanOrEqual(seen.screen);
    expect(seen.covered, "something is on top of it").toBe(false);
  }).toPass({ timeout: 2000 });
  expect(page.isClosed()).toBe(false);
}

async function expectNoSidewaysScroll(page: Page) {
  const widths = await page.evaluate(() => ({
    layout: window.innerWidth,
    content: document.documentElement.scrollWidth,
  }));
  expect(widths.content, JSON.stringify(widths)).toBeLessThanOrEqual(widths.layout);
}

test.describe("on a phone", () => {
  test.use({ viewport: PHONE, isMobile: true, hasTouch: true });

  test("the question and the first films share the first screen", async ({ page }) => {
    await installApiMock(page, { signedOut: true });
    await page.goto("/");
    await expectInPlainSight(page, page.getByRole("heading", { level: 1 }));
    await expectInPlainSight(page, page.getByRole("heading", { name: "Tap three films you love" }));
    const first = page.getByRole("button", { name: `Loved it — ${mockTitle.name}` });
    const box = await first.boundingBox();
    // Most of the first poster shows, so nobody wonders what there is to tap.
    expect(box!.y + box!.height * 0.75).toBeLessThan(PHONE.height);
    await expectNoSidewaysScroll(page);
  });

  test("a guest's pick shows its reason and every button without scrolling", async ({ page }) => {
    await installApiMock(page, { signedOut: true });
    await page.goto("/");
    await chooseThreeFilms(page);
    const pick = page.getByRole("listitem", { name: /1 of 2/ });
    await expect(pick.locator(".frame-line")).toContainText(mockReason.split("\n")[1]);
    await expectInPlainSight(page, pick.locator(".frame-line"));
    await expectInPlainSight(page, pick.getByRole("heading", { name: mockSecondPick.name }));
    for (const name of ["Want to watch", "Seen it", "Not for me"]) {
      await expectInPlainSight(page, pick.getByRole("button", { name: new RegExp(`^${name}`) }));
    }
    await expectNoSidewaysScroll(page);
  });

  test("so does a signed-in pick, above the bar at the bottom", async ({ page }) => {
    await installApiMock(page, { onboardingComplete: true });
    await page.goto("/");
    const pick = page.getByRole("listitem", { name: /1 of 2/ });
    await expectInPlainSight(page, pick.locator(".frame-line"));
    for (const name of ["Want to watch", "Seen it", "Not for me"]) {
      await expectInPlainSight(page, pick.getByRole("button", { name: new RegExp(`^${name}`) }));
    }
  });

  test("the undo message never covers the next pick's buttons", async ({ page }) => {
    await installApiMock(page, { onboardingComplete: true });
    await page.goto("/");
    await page.getByRole("button", { name: `Want to watch — ${mockTitle.name}` }).click();
    await expect(page.getByText(`On your watchlist: ${mockTitle.name}`)).toBeVisible();
    await expectInPlainSight(
      page,
      page.getByRole("button", { name: `Want to watch — ${mockSecondPick.name}` }),
    );
    await expectInPlainSight(page, page.getByRole("button", { name: "Undo" }));
  });

  test("rating a film on its own page brings the four answers into view", async ({ page }) => {
    await installApiMock(page, { onboardingComplete: true });
    await page.goto(`/titles/${mockTitle.id}`);
    await page.getByRole("button", { name: `Seen it — rate ${mockTitle.name}` }).click();
    const answers = page.getByRole("group", { name: `Rate ${mockTitle.name}` });
    await expect(answers.getByRole("button", { name: /^Didn't like it/ })).toBeFocused();
    await expectInPlainSight(page, answers.getByRole("button", { name: /^Loved it/ }));
  });

  test("the chosen films don't hide the end of the page", async ({ page }) => {
    await installApiMock(page, { signedOut: true });
    await page.goto("/");
    await page.getByRole("button", { name: `Loved it — ${mockTitle.name}` }).click();
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await expectInPlainSight(page, page.getByRole("link", { name: "Terms" }));
  });

  for (const path of ["/", "/search?q=mock", "/watchlist", "/history", "/account", `/titles/${mockTitle.id}`]) {
    test(`${path} never scrolls sideways`, async ({ page }) => {
      await installApiMock(page, { onboardingComplete: true });
      await page.goto(path);
      await page.getByRole("heading", { level: 1 }).waitFor();
      await page.waitForLoadState("networkidle");
      await expectNoSidewaysScroll(page);
    });
  }
});

test.describe("on a laptop", () => {
  test.use({ viewport: { width: 1280, height: 720 } });

  test("one pick fills the screen: picture, reason, buttons and the way to the next", async ({
    page,
  }) => {
    await installApiMock(page, { onboardingComplete: true });
    await page.goto("/");
    const pick = page.getByRole("listitem", { name: /1 of 2/ });
    await expectInPlainSight(page, pick.locator(".frame-line"));
    await expectInPlainSight(page, pick.getByRole("button", { name: /^Not for me/ }));
    await expectInPlainSight(page, page.getByRole("button", { name: "Next pick" }));
  });
});

test.describe("where to watch", () => {
  const asPersonIn = (timezoneId: string, locale: string) => ({ timezoneId, locale });

  test.describe("in Tirana", () => {
    test.use(asPersonIn("Europe/Tirane", "en-US"));

    test("is asked once for the whole row, for the country the browser is in", async ({ page }) => {
      const api = await installApiMock(page, { onboardingComplete: true });
      await page.goto("/");
      const picks = page.getByRole("region", { name: "Your picks" });
      await expect(picks.getByText("On Netflix")).toBeVisible();
      await expect(picks.getByText("Not on any service in Albania")).toBeAttached();
      expect(api.availabilityCalls()).toEqual([{ region: "AL", ids: 2 }]);

      // Acting on a card asks nothing again.
      await page.getByRole("button", { name: `Not for me — ${mockTitle.name}` }).click();
      await expect(page.getByRole("heading", { name: mockTitle.name })).toHaveCount(0);
      expect(api.availabilityCalls()).toHaveLength(1);
    });

    test("a list that didn't load says so, and never that the film is nowhere", async ({ page }) => {
      await installApiMock(page, { onboardingComplete: true });
      // The server answers, but it could not ask TMDb.
      await page.route(
        "**/where-to-watch?*",
        (route) =>
          route.fulfill({
            json: {
              region: "AL",
              link: null,
              flatrate: [],
              free: [],
              ads: [],
              rent: [],
              buy: [],
              available: false,
              attribution: "Streaming data by JustWatch via TMDB",
              source: "none",
            },
          }),
        { times: 1 },
      );
      await page.goto(`/titles/${mockTitle.id}`);
      const where = page.getByRole("region", { name: "Where to watch" });
      await expect(where.getByText("The list didn\u2019t load.")).toBeVisible();
      await expect(where.getByText(/Not listed on any service/)).toHaveCount(0);

      await where.getByRole("button", { name: "Try again" }).click();
      await expect(where.getByText("Netflix")).toBeVisible();
    });
  });

  test.describe("in Prishtina, which the source barely covers", () => {
    test.use({ ...asPersonIn("Europe/Belgrade", "sq"), viewport: PHONE, isMobile: true, hasTouch: true });

    test("a listed service shows, and an empty answer doesn't claim the film is nowhere", async ({
      page,
    }) => {
      const api = await installApiMock(page, { onboardingComplete: true });
      await page.goto("/");
      const picks = page.getByRole("region", { name: "Your picks" });
      await expect(picks.getByText("On Netflix")).toBeVisible();
      await expect(picks.getByText("No reliable list for Kosovo")).toBeAttached();
      await expect(page.getByText(/Not on any service/)).toHaveCount(0);
      expect(api.availabilityCalls()).toEqual([{ region: "XK", ids: 2 }]);
    });

    test("the line fits on one row and moves no button when it arrives", async ({ page }) => {
      await installApiMock(page, { onboardingComplete: true });
      let answer = () => {};
      const held = new Promise<void>((resolve) => (answer = resolve));
      await page.route("**/api/v1/where-to-watch?*", async (route) => {
        await held;
        const ids = new URL(route.request().url()).searchParams.getAll("ids");
        const items = Object.fromEntries(ids.map((id) => [id, { stream: [], paid: [], link: null }]));
        await route.fulfill({ json: { region: "XK", items, attribution: "" } });
      });
      await page.goto("/");
      const pick = page.getByRole("listitem", { name: /1 of 2/ });
      const button = pick.getByRole("button", { name: /^Want to watch/ });
      await expectInPlainSight(page, button);
      await page.evaluate(() => document.fonts.ready);
      const before = await button.boundingBox();

      answer();
      const line = pick.getByText("No reliable list for Kosovo");
      await expectInPlainSight(page, line);
      expect(await button.boundingBox()).toEqual(before);
      // 1.75rem, the height kept for it while it loads.
      expect((await line.boundingBox())!.height).toBe(28);
      for (const name of ["Want to watch", "Seen it", "Not for me"]) {
        await expectInPlainSight(page, pick.getByRole("button", { name: new RegExp(`^${name}`) }));
      }
      await expectNoSidewaysScroll(page);
    });

    /** The film page's answer for one country, with or without a service. */
    async function answerFilmPage(page: Page, region: string, services: string[]) {
      await page.route(/\/titles\/[^/]+\/where-to-watch/, (route) =>
        route.fulfill({
          json: {
            region,
            link: null,
            flatrate: services.map((name, i) => ({
              provider_id: i + 1,
              name,
              logo_url: null,
              display_priority: i,
            })),
            free: [],
            ads: [],
            rent: [],
            buy: [],
            available: services.length > 0,
            attribution: "Streaming data by JustWatch via TMDB",
            source: "tmdb",
          },
        }),
      );
    }

    test("the film's page says there is no reliable list", async ({ page }) => {
      await installApiMock(page, { onboardingComplete: true });
      await answerFilmPage(page, "XK", []);
      await page.goto(`/titles/${mockTitle.id}`);
      const where = page.getByRole("region", { name: "Where to watch" });
      await expect(
        where.getByText("There is no reliable list of services for Kosovo, so it may still be on one."),
      ).toBeVisible();
      await expect(where.getByText(/Not listed on any service/)).toHaveCount(0);
      await expectNoSidewaysScroll(page);
    });

    test("the film's page still shows a service that is listed", async ({ page }) => {
      await installApiMock(page, { onboardingComplete: true });
      await answerFilmPage(page, "XK", ["Plex"]);
      await page.goto(`/titles/${mockTitle.id}`);
      const where = page.getByRole("region", { name: "Where to watch" });
      await expect(where.getByText("Plex")).toBeVisible();
      await expect(where.getByText(/no reliable list/)).toHaveCount(0);
    });

    test("a well covered country keeps the plain answer", async ({ page }) => {
      await installApiMock(page, { onboardingComplete: true });
      await answerFilmPage(page, "DE", []);
      await page.goto("/");
      await page.getByLabel("Country for where to watch").selectOption("DE");
      await expect(page.getByText("Not on any service in Germany")).toBeAttached();
      await page.goto(`/titles/${mockTitle.id}`);
      await expect(page.getByText("Not listed on any service in Germany right now.")).toBeVisible();
    });
  });

  test.describe("on an English computer in Prishtina", () => {
    test.use(asPersonIn("Europe/Belgrade", "en-US"));

    test("asks for the country instead of guessing, and remembers it", async ({ page }) => {
      const api = await installApiMock(page, { onboardingComplete: true });
      await page.goto("/");
      const country = page.getByLabel("Country for where to watch");
      await expect(country).toHaveValue("");
      expect(api.availabilityCalls()).toEqual([]);

      await country.selectOption({ label: "Kosovo" });
      await expect(page.getByText("On Netflix")).toBeVisible();
      expect(api.availabilityCalls()).toEqual([{ region: "XK", ids: 2 }]);

      await page.reload();
      await expect(country).toHaveValue("XK");
      await country.selectOption("DE");
      await expect(page.getByText("On MUBI")).toBeVisible();
    });
  });
});

test("a pick opens its film with the still and the reason already there", async ({ page }) => {
  await installApiMock(page, { onboardingComplete: true });
  // The film's own data hangs, so what shows can only have come from the pick.
  await page.route(`**/api/v1/titles/${mockTitle.id}`, () => undefined);
  await page.goto("/");
  await page.getByRole("link", { name: new RegExp(`^Open ${mockTitle.name}`) }).click();
  await expect(page.getByRole("heading", { name: mockTitle.name, level: 1 })).toBeVisible();
  await expect(page.locator(".frame-line")).toHaveText("Fits the drama side of your taste.");
  await expect(page).toHaveTitle("Mock Classic (2010) | CineTaste");
});
