import { expect, test, type Page } from "@playwright/test";
import {
  chooseThreeFilms,
  chosenFilms,
  installApiMock,
  MOCK_SIGNUP_PASSWORD,
  mockCited,
  mockDeck,
  mockReason,
  mockSecondPick,
  mockTitle,
  mockUserComplete,
} from "./helpers/mockApi";
import { servePictures } from "./helpers/pictures";

const FRONT_PAGE = "What are we watching tonight?";

/**
 * Behavioral smoke tests against Playwright API mocks (no real backend).
 */

/** The film fills the row, the counter says so, and the keyboard starts there. */
async function expectPickInView(page: Page, name: string, position: string) {
  await expect(page.locator(".pick", { hasText: name })).toBeInViewport({ ratio: 0.6 });
  await expect(page.getByText(position, { exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name, exact: true })).toBeFocused();
}

test("Unknown route shows real 404 page", async ({ page }) => {
  await page.goto("/this-route-does-not-exist");
  await expect(
    page.getByRole("heading", { name: "There is no page at this address." }),
  ).toBeVisible();
  await expect(page).toHaveTitle("Page not found | CineTaste");
  await page.getByRole("link", { name: "Go to the front page" }).click();
  await expect(page.getByRole("heading", { name: FRONT_PAGE })).toBeVisible();
});

test("Landing: the films to tap are on the front page, no account asked for", async ({ page }) => {
  await installApiMock(page, { signedOut: true });
  await page.goto("/");
  await expect(page.getByRole("heading", { name: FRONT_PAGE, level: 1 })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Tap three films you love" })).toBeVisible();
  await expect(page.getByText(/No account needed/)).toBeVisible();

  const film = page.getByRole("button", { name: `Loved it — ${mockTitle.name}` });
  await film.click();
  await expect(film).toHaveAttribute("aria-pressed", "true");
  const dock = page.getByRole("region", { name: "Your films" });
  await expect(dock.getByText("Two more")).toBeVisible();
  await expect(dock.getByRole("button", { name: "Show my picks" })).toHaveCount(0);

  // Taken back from the bar, it is free in the grid again, and the focus moves
  // on to the next film in the bar while there is one.
  await page.getByRole("button", { name: "Loved it — Mock Sequel" }).click();
  await dock.getByRole("button", { name: "Remove Mock Sequel" }).click();
  await expect(dock.getByRole("button", { name: `Remove ${mockTitle.name}` })).toBeFocused();
  await dock.getByRole("button", { name: `Remove ${mockTitle.name}` }).click();
  await expect(film).toHaveAttribute("aria-pressed", "false");
  await expect(dock).toHaveCount(0);
});

test("Landing: the example pick has its pictures by the time you scroll to it", async ({ page }) => {
  await installApiMock(page, { signedOut: true });
  await servePictures(page);
  await page.goto("/");
  const example = page.getByRole("region", { name: "Every pick comes with its reason" });
  await example.getByRole("heading").scrollIntoViewIfNeeded();
  // The film you loved, and the film it leads to.
  await expect(async () => {
    const loaded = await example
      .locator("img")
      .evaluateAll((images) => images.map((image) => (image as HTMLImageElement).naturalWidth > 0));
    expect(loaded).toEqual([true, true]);
  }).toPass({ timeout: 5_000 });
});

test("The old address of the films, /try, leads to the front page", async ({ page }) => {
  // It is in invites and on slides.
  await installApiMock(page, { signedOut: true });
  await page.goto("/try");
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole("heading", { name: "Tap three films you love" })).toBeVisible();
});

test("Register: the password can be shown, and says what would make it stronger", async ({
  page,
}) => {
  await page.goto("/register");
  await page.getByRole("heading", { name: "Create an account" }).waitFor();

  const password = page.locator('input[autocomplete="new-password"]');
  await expect(password).toBeVisible();
  await password.fill("short");
  await expect(page.getByText("Weak. Use at least 8 characters.")).toBeVisible();

  await page.getByRole("button", { name: "Show password" }).click();
  await expect(password).toHaveAttribute("type", "text");
  await page.getByRole("button", { name: "Hide password" }).click();
  await expect(password).toHaveAttribute("type", "password");

  await password.fill("longenough");
  await expect(page.getByText("Add a number and a symbol to make it stronger.")).toBeVisible();
  await password.fill("Str0ng!pass");
  await expect(page.getByText("Strong.")).toBeVisible();
});

test("Onboarding: every poster is rateable at once, and a second tap takes it back", async ({
  page,
}) => {
  await installApiMock(page, { onboardingComplete: false });
  await page.goto("/onboarding");
  await page.getByRole("heading", { name: "Rate six films you’ve seen" }).waitFor();

  // A grid, not one card at a time: all four posters are on the page.
  for (const name of [mockTitle.name, "Mock Sequel", "Mock Thriller", "Mock Comedy"]) {
    await expect(page.getByRole("heading", { name })).toBeVisible();
  }

  const loved = page.getByRole("button", { name: `Loved it — ${mockTitle.name}` });
  await loved.click();
  await expect(loved).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByText("1 of 6 chosen.")).toBeAttached();

  await loved.click();
  await expect(loved).toHaveAttribute("aria-pressed", "false");
  await expect(page.getByRole("region", { name: "Your films" })).toHaveCount(0);
});

test("Onboarding: the way on appears when there are enough ratings", async ({ page }) => {
  await installApiMock(page, { onboardingComplete: false });
  await page.goto("/onboarding");
  await page.getByRole("heading", { name: "Rate six films you’ve seen" }).waitFor();

  await page.getByRole("button", { name: `Didn't like it — ${mockTitle.name}` }).click();
  await expect(page.getByText("Five more", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Show my picks" })).toHaveCount(0);
});

test("Picks: several picks in a row, and a pass can be undone", async ({ page }) => {
  await installApiMock(page, { onboardingComplete: true });
  await page.goto("/");
  await page.getByRole("heading", { name: "Picks for tonight" }).waitFor();

  // More than one pick is on the page at once.
  await expect(page.getByRole("heading", { name: mockTitle.name })).toBeVisible();
  await expect(page.getByRole("heading", { name: mockSecondPick.name })).toBeAttached();
  await expect(page.getByText("1 of 2")).toBeVisible();

  await page.getByRole("button", { name: `Not for me — ${mockTitle.name}` }).click();
  await expect(page.getByText(`Not for you: ${mockTitle.name}`)).toBeVisible();
  await expect(page.getByRole("heading", { name: mockTitle.name })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: mockSecondPick.name })).toBeVisible();

  await page.getByRole("button", { name: "Undo" }).click();
  await expectPickInView(page, mockTitle.name, "1 of 2");
});

test("Picks: Undo goes back to the film, on a phone and from the end of the row", async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await installApiMock(page, { onboardingComplete: true });
  await page.goto("/");
  await page.getByRole("heading", { name: mockTitle.name }).waitFor();

  await page.getByRole("button", { name: `Not for me — ${mockTitle.name}` }).click();
  await expect(page.getByText("1 of 1")).toBeVisible();
  await page.getByRole("button", { name: "Undo" }).click();
  await expectPickInView(page, mockTitle.name, "1 of 2");

  // The last film: taking it away moves the row back, so Undo moves it on.
  await page.getByRole("button", { name: "Next pick" }).click();
  await expectPickInView(page, mockSecondPick.name, "2 of 2");
  await page.getByRole("button", { name: `Want to watch — ${mockSecondPick.name}` }).click();
  await expect(page.getByText("1 of 1")).toBeVisible();
  await page.getByRole("button", { name: "Undo" }).click();
  await expectPickInView(page, mockSecondPick.name, "2 of 2");
  // The keys act on the film on screen, not on the one shown before.
  await page.keyboard.press("n");
  await expect(page.getByText(`Not for you: ${mockSecondPick.name}`)).toBeVisible();
});

test("Picks: Undo clicked at once waits for the action, then clears", async ({ page }) => {
  // The action's request is still out when Undo is pressed. If `clear` overtook
  // it, the server would apply clear first and the pass would stick.
  const mock = await installApiMock(page, { onboardingComplete: true, interactionDelayMs: 600 });
  await page.goto("/");
  await page.getByRole("heading", { name: mockTitle.name }).waitFor();

  await page.getByRole("button", { name: `Not for me — ${mockTitle.name}` }).click();
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(page.getByRole("heading", { name: mockTitle.name })).toBeVisible();
  await expect.poll(() => mock.interactionLog().length).toBe(2);

  const [action, undo] = mock.interactionLog();
  expect(action.event).toBe("not_interested");
  expect(undo.event).toBe("clear");
  expect(action.fulfilledAt).not.toBeNull();
  expect(undo.receivedAt).toBeGreaterThanOrEqual(action.fulfilledAt!);
});

test("Picks: arrow keys browse and W saves the pick in view", async ({ page }) => {
  await installApiMock(page, { onboardingComplete: true });
  await page.goto("/");
  await page.getByRole("heading", { name: mockTitle.name }).waitFor();

  await page.getByRole("button", { name: "Next pick" }).click();
  await expect(page.locator(".picks-position strong")).toHaveText("2");
  await page.keyboard.press("ArrowLeft");
  await expect(page.locator(".picks-position strong")).toHaveText("1");

  await page.keyboard.press("w");
  await expect(page.getByText(`On your watchlist: ${mockTitle.name}`)).toBeVisible();
  await expect(page.getByRole("heading", { name: mockTitle.name })).toHaveCount(0);
});

test("Picks: Seen it opens a rating row and records the rating", async ({ page }) => {
  await installApiMock(page, { onboardingComplete: true });
  await page.goto("/");
  await page.getByRole("heading", { name: mockTitle.name }).waitFor();

  await page.getByRole("button", { name: `Seen it — rate ${mockTitle.name}` }).click();
  await expect(page.getByText("How was it?")).toBeVisible();
  await page.getByRole("button", { name: `Loved it — ${mockTitle.name}` }).click();
  await expect(page.getByText(`Loved it: ${mockTitle.name}`)).toBeVisible();
});

test("Picks: double-click only posts one interaction", async ({ page }) => {
  const mock = await installApiMock(page, {
    onboardingComplete: true,
    interactionDelayMs: 250,
  });
  await page.goto("/");
  await page.getByRole("heading", { name: mockTitle.name }).waitFor();

  const pass = page.getByRole("button", { name: `Not for me — ${mockTitle.name}` });
  await pass.dblclick();
  await expect(page.getByText(`Not for you: ${mockTitle.name}`)).toBeVisible({
    timeout: 10_000,
  });
  // busy/exiting guards must collapse double activation to a single POST
  expect(mock.interactionPosts()).toBe(1);
});

test("Picks: dead session on rating returns guest to landing", async ({ page }) => {
  await installApiMock(page, {
    onboardingComplete: true,
    sessionDeadOnInteraction: true,
  });
  await page.goto("/");
  await page.getByRole("heading", { name: mockTitle.name }).waitFor();

  await page.getByRole("button", { name: `Not for me — ${mockTitle.name}` }).click();
  // Session cleared → RootRoute renders public LandingPage
  await expect(page.getByRole("heading", { name: FRONT_PAGE })).toBeVisible({ timeout: 10_000 });
  await expect(page.getByRole("link", { name: "Sign in" })).toBeVisible();
});

test("App shell: mobile bottom nav exposes primary destinations", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await installApiMock(page, { onboardingComplete: true });
  await page.goto("/");
  await page.getByRole("heading", { name: "Picks for tonight" }).waitFor();

  // Only on narrow screens; display:none keeps it out of the a11y tree on wide ones.
  const primary = page.getByRole("navigation", { name: "Primary" });
  await expect(primary).toBeVisible();
  await expect(primary.getByRole("link", { name: "Tonight" })).toBeVisible();
  await expect(primary.getByRole("link", { name: "Search" })).toBeVisible();
  await expect(primary.getByRole("link", { name: "Watchlist" })).toBeVisible();
  await expect(primary.getByRole("link", { name: "History" })).toBeVisible();
  await expect(primary.getByRole("link", { name: "You" })).toBeVisible();

  await primary.getByRole("link", { name: "Search" }).click();
  await expect(page).toHaveURL(/\/search/);
  await expect(page.getByRole("heading", { name: "Search", level: 1 })).toBeVisible();
});

test("Picks: empty slate shows recovery CTAs", async ({ page }) => {
  await installApiMock(page, { onboardingComplete: true, forYouEmpty: true });
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "That’s all of them" })).toBeVisible();
  await expect(page.getByRole("button", { name: /New picks/i })).toBeVisible();
});

test("Picks: load error offers Try again", async ({ page }) => {
  await installApiMock(page, { onboardingComplete: true, forYouError: true });
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Tonight’s picks didn’t load" })).toBeVisible();
  await expect(page.getByRole("button", { name: /Try again/i })).toBeVisible();
});

test("History: Remove takes the film off the list", async ({ page }) => {
  await installApiMock(page, { onboardingComplete: true });
  await page.goto("/history");
  await page.getByRole("heading", { name: "History" }).waitFor();

  await expect(
    page.getByRole("heading", { name: mockTitle.name, exact: true }),
  ).toBeVisible();
  // Infinite scroll may already have loaded page 2 — clear only the first title.
  await page
    .getByRole("button", { name: `Remove ${mockTitle.name} from your history`, exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: mockTitle.name, exact: true }),
  ).toHaveCount(0);
});

test("History: a rated title shows its rating, an unrated one its state", async ({ page }) => {
  await installApiMock(page, { onboardingComplete: true });
  await page.goto("/history");
  await page.getByRole("heading", { name: "History" }).waitFor();

  // The words of the button, then the day, in English whatever the browser speaks.
  const answers = page.getByRole("list", { name: "Film history" }).locator(".film-answer");
  await expect(answers.first()).toHaveText("Loved it, 15 Jan 2026");
  // Page 2 (no rating) arrives by scrolling or with the button, which can be gone
  // by the time it is clicked.
  const more = page.getByRole("button", { name: "Show more" });
  await expect(async () => {
    if (await more.isVisible()) await more.click({ timeout: 500 });
    await expect(answers).toHaveCount(2, { timeout: 500 });
  }).toPass();
  await expect(answers).toHaveText(["Loved it, 15 Jan 2026", "Liked it, 10 Jan 2026"]);
});

test("History: an answered film is black and white, one still to watch keeps its colour", async ({
  page,
}) => {
  await installApiMock(page, { onboardingComplete: true });
  await servePictures(page);
  const items = [
    { ...mockDeck[0], state: "like" },
    { ...mockDeck[1], state: "watchlist" },
  ].map(({ state, ...film }) => ({
    title: { ...film, poster_path: "/poster.jpg" },
    state,
    label: state,
    rating: null,
    updated_at: "2026-01-15T12:00:00.000Z",
  }));
  await page.route("**/api/v1/me/history*", (route) =>
    route.fulfill({ json: { items, next_cursor: null, has_more: false } }),
  );
  await page.goto("/history");

  const posterOf = (name: string) =>
    page.getByRole("article").filter({ hasText: name }).locator("img");
  await expect(posterOf(mockDeck[0].name)).toHaveCSS("filter", /grayscale\(1\)/);
  await expect(posterOf(mockDeck[1].name)).toHaveCSS("filter", "none");
});

test("History: filter chips update URL and list", async ({ page }) => {
  await installApiMock(page, { onboardingComplete: true });
  await page.goto("/history");
  await page.getByRole("heading", { name: "History" }).waitFor();

  // Mock returns a liked title; "Liked" keeps it, "Didn't like" empties the list.
  await page.getByRole("button", { name: "Liked", exact: true }).click();
  await expect(page).toHaveURL(/state=like/);
  await expect(
    page.getByRole("heading", { name: mockTitle.name, exact: true }),
  ).toBeVisible();

  await page.getByRole("button", { name: "Didn’t like", exact: true }).click();
  await expect(page).toHaveURL(/state=dislike/);
  await expect(page.getByRole("heading", { name: "None of these yet" })).toBeVisible();

  await page.getByRole("button", { name: "Everything", exact: true }).click();
  await expect(page).not.toHaveURL(/state=/);
  await expect(
    page.getByRole("heading", { name: mockTitle.name, exact: true }),
  ).toBeVisible();
});

test("History: scrolling, or Show more, brings the next page", async ({ page }) => {
  await installApiMock(page, { onboardingComplete: true });
  await page.goto("/history");
  await page.getByRole("heading", { name: "History" }).waitFor();

  await expect(
    page.getByRole("heading", { name: mockTitle.name, exact: true }),
  ).toBeVisible();

  // The next page may load by itself when the end is already in view.
  const second = page.getByRole("heading", { name: "Mock Classic II", exact: true });
  try {
    await second.waitFor({ state: "visible", timeout: 3_000 });
  } catch {
    await page.getByRole("button", { name: "Show more" }).click();
    await expect(second).toBeVisible();
  }
  await expect(page.getByRole("button", { name: "Show more" })).toHaveCount(0);
});

test("Account: taste in words, display settings and the way out, on one page", async ({ page }) => {
  await installApiMock(page, { onboardingComplete: true });
  await page.goto("/account");
  await page.getByRole("heading", { name: "A11y Tester", level: 1 }).waitFor();

  const taste = page.getByRole("region", { name: "Your taste" });
  await expect(taste.getByText("Ava Voss")).toBeVisible();
  await expect(taste.getByText("Directors")).toBeVisible();
  await expect(taste.getByText("horror")).toBeVisible();
  // Nothing about the machinery behind it.
  await expect(page.getByText(/vector|signals|anchors|profile v/i)).toHaveCount(0);

  await page.getByLabel("Colours").selectOption("light");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await page.getByLabel("Colours").selectOption("dark");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await expect(page.getByRole("link", { name: "Everything you’ve rated" })).toHaveAttribute(
    "href",
    "/history",
  );
});

test("Account: the taste chart says in words what counts for a film and what against", async ({
  page,
}) => {
  await installApiMock(page, { onboardingComplete: true });
  await page.goto("/account");
  const genres = page
    .getByRole("region", { name: "Your taste" })
    .locator("dl > div")
    .filter({ has: page.getByRole("term").getByText("Genres") });
  const [against, inFavour] = [0, 1].map((side) => genres.getByRole("definition").nth(side));
  await expect(against).toHaveText("You usually don’t likehorror");
  await expect(inFavour).toHaveText("You keep likingdrama");
});

test("Account: a downloaded taste can be opened, added and removed again", async ({ page }) => {
  await installApiMock(page, { onboardingComplete: true });
  await page.goto("/account");
  await page.getByText("Ava Voss").waitFor();

  const snapshot = {
    schema: "cinetaste.taste_snapshot.v1",
    exported_at: "2026-01-15T12:00:00.000Z",
    profile_version: 2,
    updated_at: null,
    has_vector: true,
    feature_count: 2,
    anchor_count: 0,
    likes: [
      { key: "genre:drama", family: "genre", label: "Drama", weight: 1.5 },
    ],
    dislikes: [
      { key: "genre:horror", family: "genre", label: "Horror", weight: -1 },
    ],
    anchors: [],
  };

  await page.getByLabel("Taste file").setInputFiles({
    name: "taste.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(snapshot)),
  });

  const preview = page.getByRole("group", { name: "What is in the file" });
  await expect(preview.getByRole("heading", { name: "From the file of 2026-01-15" })).toBeVisible();
  await expect(preview.getByText("drama", { exact: true })).toBeVisible();
  await preview.getByRole("button", { name: "Add to my taste" }).click();

  // The question is a real dialog: the safe answer has the focus, Escape leaves.
  const question = page.getByRole("dialog", { name: "Add this to your taste?" });
  await expect(question.getByRole("button", { name: "Cancel" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(question).toHaveCount(0);
  await preview.getByRole("button", { name: "Add to my taste" }).click();
  await question.getByRole("button", { name: "Add", exact: true }).click();
  await expect(page.getByText("Added to your taste.")).toBeVisible();
  await expect(preview).toHaveCount(0);

  await page.getByRole("button", { name: "Remove what came from a file" }).click();
  await page
    .getByRole("dialog", { name: "Remove what came from the file?" })
    .getByRole("button", { name: "Remove", exact: true })
    .click();
  await expect(page.getByText(/Removed\. Your taste comes from your own ratings/)).toBeVisible();
});

test("Account: a file that isn't a taste is refused in plain words", async ({ page }) => {
  await installApiMock(page, { onboardingComplete: true });
  await page.goto("/account");
  await page.getByText("Ava Voss").waitFor();
  await page.getByLabel("Taste file").setInputFiles({
    name: "holiday.json",
    mimeType: "application/json",
    buffer: Buffer.from('{"hello": "world"}'),
  });
  await expect(page.getByRole("alert")).toHaveText("This isn't a taste file from CineTaste.");
});

/** Invented rows in the shape of a Letterboxd export. */
const RATINGS_CSV = [
  "Date,Name,Year,Letterboxd URI,Rating",
  "2025-07-30,Newest,2010,x,5",
  '2021-01-09,"Oldest, with a comma",2001,x,2',
  "2024-05-02,Unknown Film,1999,x,4",
].join("\n");

function chooseRatings(page: Page, text: string, name = "ratings.csv") {
  return page
    .getByLabel("Letterboxd ratings file")
    .setInputFiles({ name, mimeType: "text/csv", buffer: Buffer.from(text) });
}

test("Account: ratings from Letterboxd are shown, added oldest first, and taken back", async ({
  page,
}) => {
  await installApiMock(page, { onboardingComplete: true });
  await page.goto("/account");
  await chooseRatings(page, RATINGS_CSV);

  const preview = page.getByRole("group", { name: "What is in the file" });
  await expect(preview).toBeFocused();
  await expect(preview.getByRole("heading")).toHaveText("3 ratings, 1 of them loved");

  const sent = page.waitForRequest(
    (r) => r.url().endsWith("/me/ratings/import") && r.method() === "POST",
  );
  await preview.getByRole("button", { name: "Add them", exact: true }).click();
  expect((await sent).postDataJSON()).toEqual({
    source: "letterboxd",
    ratings: [
      { name: "Oldest, with a comma", year: 2001, rating: 2 },
      { name: "Unknown Film", year: 1999, rating: 4 },
      { name: "Newest", year: 2010, rating: 5 },
    ],
  });
  await expect(page.getByText("Added 2 ratings.")).toBeVisible();
  await page.getByText("1 isn’t in CineTaste yet").click();
  await expect(page.getByText("Unknown Film, 1999")).toBeVisible();
  await expect(page.getByText("2 ratings here came from Letterboxd.")).toBeVisible();

  await page.getByRole("button", { name: "Undo the import" }).click();
  await page
    .getByRole("dialog", { name: "Remove 2 ratings from Letterboxd?" })
    .getByRole("button", { name: "Remove", exact: true })
    .click();
  await expect(page.getByText("Removed 2 ratings. What you rated here is as it was.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Undo the import" })).toHaveCount(0);
});

test("Account: a file that isn't the ratings file is refused, naming the right one", async ({
  page,
}) => {
  await installApiMock(page, { onboardingComplete: true });
  await page.goto("/account");
  await chooseRatings(page, "Date,Name,Year\n2024-01-01,Heat,1995", "watched.csv");
  await expect(page.getByRole("alert")).toContainText("That isn’t ratings.csv from Letterboxd");
  await chooseRatings(page, "Name,Year,Rating\n");
  await expect(page.getByRole("alert")).toHaveText("There are no ratings in this file.");
  await chooseRatings(page, "x".repeat(5 * 1024 * 1024 + 1));
  await expect(page.getByRole("alert")).toHaveText("That file is too big to be a ratings file.");
});

test("Account: an import the server fails keeps the file, ready to send again", async ({
  page,
}) => {
  await installApiMock(page, { onboardingComplete: true, ratingsImportFails: true });
  await page.goto("/account");
  await chooseRatings(page, RATINGS_CSV);
  await page.getByRole("button", { name: "Add them", exact: true }).click();
  await expect(page.getByRole("alert")).toHaveText("Something went wrong on our side.");
  await expect(page.getByRole("button", { name: "Add them", exact: true })).toBeEnabled();
});

test("Account: an earlier import can be undone before the address is confirmed", async ({
  page,
}) => {
  await installApiMock(page, {
    onboardingComplete: true,
    emailUnverified: true,
    verificationEnforced: true,
    importedRatings: 40,
  });
  await page.goto("/account");
  await expect(page.getByText("40 ratings here came from Letterboxd.")).toBeVisible();
});

test("Account: the import fits a 320 px phone with large text", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  const browser = await page.context().newCDPSession(page);
  await browser.send("Page.setFontSizes", { fontSizes: { standard: 24, fixed: 24 } });
  await installApiMock(page, { onboardingComplete: true });
  await page.goto("/account");
  const sideways = () =>
    page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );

  await chooseRatings(page, `${RATINGS_CSV}\n2025-01-01,Unknown${"x".repeat(80)},2001,x,3`);
  await page.getByRole("button", { name: "Add them", exact: true }).waitFor();
  expect(await sideways()).toBeLessThanOrEqual(0);
  await page.getByRole("button", { name: "Add them", exact: true }).click();
  await page.getByText("2 aren’t in CineTaste yet").click();
  expect(await sideways()).toBeLessThanOrEqual(0);
});

/** A promise the test settles when it wants the server to answer. */
function held() {
  let release = () => {};
  const until = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { until, release: () => release() };
}

test("Account: signing out stops an import that was still sending", async ({ page }) => {
  await installApiMock(page, { onboardingComplete: true });
  const first = held();
  let sent = 0;
  await page.route("**/api/v1/me/ratings/import", async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    sent += 1;
    await first.until;
    await route.fulfill({ json: { added: 2000, already_rated: 0, not_found: [] } });
  });
  await page.goto("/account");
  // More than one request's worth of films.
  const films = Array.from({ length: 2500 }, (_, i) => `Film ${i},2000,4`);
  await chooseRatings(page, ["Name,Year,Rating", ...films].join("\n"));
  await page.getByRole("button", { name: "Add them", exact: true }).click();
  await expect.poll(() => sent).toBe(1);

  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/\/$/);
  const answered = page.waitForResponse("**/api/v1/me/ratings/import");
  first.release();
  await answered;
  // A second request would leave at once; give it the chance to.
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => setTimeout(done))));
  expect(sent).toBe(1);
});

test("Account: an import that finishes the first ratings leads to the picks", async ({ page }) => {
  await installApiMock(page, { onboardingComplete: false });
  const profile = held();
  await page.goto("/account");
  await chooseRatings(page, RATINGS_CSV);
  await page.route("**/api/v1/me", async (route) => {
    await profile.until;
    await route.fulfill({ json: mockUserComplete });
  });
  const asked = page.waitForRequest("**/api/v1/me");
  await page.getByRole("button", { name: "Add them", exact: true }).click();
  await asked;
  // Until the account is read again, nothing is said about what comes next.
  await expect(page.getByRole("link", { name: "Rate films here" })).toHaveCount(0);
  profile.release();
  await expect(page.getByRole("link", { name: "See tonight’s pick" })).toBeVisible();
});

test("Account: a failed import can be sent again without waiting for the page", async ({
  page,
}) => {
  await installApiMock(page, { onboardingComplete: true, ratingsImportFails: true });
  await page.goto("/account");
  await chooseRatings(page, RATINGS_CSV);
  // What the page reads again afterwards never answers.
  await page.route("**/api/v1/me/ratings/import", async (route) => {
    if (route.request().method() === "GET") return;
    await route.fallback();
  });
  await page.getByRole("button", { name: "Add them", exact: true }).click();
  await expect(page.getByRole("alert")).toBeVisible();
  await expect(page.getByRole("button", { name: "Add them", exact: true })).toBeEnabled();
});

test("Account: an undo whose answer is lost still shows what is left", async ({ page }) => {
  await installApiMock(page, { onboardingComplete: true });
  let count = 40;
  await page.route("**/api/v1/me/ratings/import", async (route) => {
    if (route.request().method() === "DELETE") {
      count = 0;
      return route.abort();
    }
    await route.fulfill({ json: { count, imported_at: null } });
  });
  await page.goto("/account");
  await page.getByRole("button", { name: "Undo the import" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Remove", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("Could not reach the server");
  await expect(page.getByRole("button", { name: "Undo the import" })).toHaveCount(0);
});

test("Onboarding: the way to Letterboxd lands on its section", async ({ page }) => {
  await installApiMock(page, { onboardingComplete: false });
  await page.goto("/onboarding");
  await page.getByRole("link", { name: "Bring your ratings from Letterboxd" }).click();
  await expect(page.getByRole("heading", { name: "From Letterboxd" })).toBeInViewport();
});

test("Picks: malformed item with null poster does not crash", async ({
  page,
}) => {
  await installApiMock(page, { onboardingComplete: true });
  // Override the picks with null poster
  await page.route("**/api/v1/recommendations/for-you**", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        items: [
          {
            title: {
              ...mockTitle,
              poster_url: null,
              poster_path: null,
              backdrop_path: null,
            },
            score: 0.85,
            reasons: [
              {
                code: "shared_genre",
                message: "Fits your taste",
                evidence: {},
              },
            ],
          },
        ],
      }),
    });
  });
  await page.goto("/");
  await page.getByRole("heading", { name: mockTitle.name }).waitFor();
  // No crash = page rendered without poster
  await expect(
    page.getByRole("button", { name: /Want to watch —/i }).first(),
  ).toBeVisible();
});

test("Picks: new picks can stand next to a film rated since the last ones", async ({ page }) => {
  await installApiMock(page, { onboardingComplete: true });
  await servePictures(page);
  const rated = { ...mockTitle, poster_path: "/rated.jpg" };
  let asked = 0;
  await page.route("**/api/v1/recommendations/for-you**", (route) => {
    asked += 1;
    const [title, subtitle, cited] =
      asked === 1
        ? [rated, "Fits the drama side of your taste.", []]
        : [mockSecondPick, `Because you loved ${rated.name}.`, [rated]];
    return route.fulfill({ json: { items: [{ title, score: 0.9, subtitle, cited, reasons: [] }] } });
  });
  // The picks bring the film themselves: nothing else is asked for it.
  let askedHistory = false;
  await page.route("**/api/v1/me/history**", (route) => {
    askedHistory = true;
    return route.fallback();
  });
  await page.goto("/");
  await page.getByRole("button", { name: `Seen it — rate ${rated.name}` }).click();
  await page.getByRole("button", { name: `Loved it — ${rated.name}` }).click();
  await page.getByRole("button", { name: "New picks" }).click();

  const pick = page.getByRole("listitem", { name: `1 of 1: ${mockSecondPick.name}` });
  await expect(pick.locator('.cut-was img[src*="/rated.jpg"]')).toBeInViewport();
  expect(askedHistory).toBe(false);
});

for (const { votes, facts } of [
  { votes: 6.1, facts: "Rated 6.1 out of 10 on TMDB." },
  { votes: 0, facts: null },
]) {
  test(`Title detail: little known about a film, ${votes ? "but a rating" : "not even a rating"}`, async ({
    page,
  }) => {
    await installApiMock(page, { onboardingComplete: true });
    const bare = { release_date: null, runtime: null, genres: [], credits: [], keywords: [] };
    await page.route(`**/api/v1/titles/${mockTitle.id}`, (route) =>
      route.fulfill({
        json: { ...mockTitle, ...bare, vote_average: votes, my_state: null, my_rating: null },
      }),
    );
    await page.goto(`/titles/${mockTitle.id}`);
    await expect(page.getByRole("heading", { name: mockTitle.name })).toBeVisible();
    if (facts) await expect(page.locator(".stage-facts")).toHaveText(facts);
    else await expect(page.locator(".stage-facts")).toHaveCount(0);
    // No heading over nothing.
    await expect(page.getByRole("region", { name: "Where to watch" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Who made it" })).toHaveCount(0);
  });
}

test("Title detail: shows what you did and lets you change or undo it", async ({ page }) => {
  const mock = await installApiMock(page, { onboardingComplete: true });
  await page.goto(`/titles/${mockTitle.id}`);
  await page.getByRole("heading", { name: mockTitle.name }).waitFor();

  // Same words as on a pick.
  const want = page.getByRole("button", { name: `Want to watch — ${mockTitle.name}` });
  await want.click();
  await expect(
    page.getByRole("button", { name: `On your watchlist — remove ${mockTitle.name}` }),
  ).toHaveAttribute("aria-pressed", "true");

  await page.getByRole("button", { name: `Seen it — rate ${mockTitle.name}` }).click();
  await expect(page.getByText("How was it?")).toBeVisible();
  await page.getByRole("button", { name: `Really liked it — ${mockTitle.name}` }).click();
  await expect(page.getByText(`Really liked it: ${mockTitle.name}`)).toBeVisible();
  await expect(
    page.getByRole("button", { name: `Seen it: really liked it — rate ${mockTitle.name}` }),
  ).toBeVisible();
  // A rated title shows its rating; saving it or rejecting it is no longer offered.
  await expect(page.getByRole("button", { name: /Want to watch —|On your watchlist —/ })).toHaveCount(0);
  await expect(page.getByRole("button", { name: `Not for me — ${mockTitle.name}` })).toHaveCount(0);

  // Undo steps back to the watchlist: clear the rating, re-save.
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(
    page.getByRole("button", { name: `On your watchlist — remove ${mockTitle.name}` }),
  ).toHaveAttribute("aria-pressed", "true");
  await expect(
    page.getByRole("button", { name: `Seen it — rate ${mockTitle.name}` }),
  ).toBeVisible();
  expect(mock.interactionLog().map((e) => e.event)).toEqual([
    "watchlist",
    "rate_3",
    "clear",
    "watchlist",
  ]);
});

test("Title detail: changing a rating and undoing it never sends clear", async ({ page }) => {
  const mock = await installApiMock(page, {
    onboardingComplete: true,
    detailState: "like",
    detailRating: "rate_4",
  });
  await page.goto(`/titles/${mockTitle.id}`);
  const seen = page.getByRole("button", { name: /^Seen it/ });
  await expect(seen).toHaveText(`Seen it: loved it — rate ${mockTitle.name}`);

  await seen.click();
  await expect(page.getByRole("button", { name: "Seen it, no rating" })).toHaveCount(0);
  await page.getByRole("button", { name: `Didn't like it — ${mockTitle.name}` }).click();
  await expect(seen).toHaveText(/^Seen it: didn't like it/);

  await page.getByRole("button", { name: "Undo" }).click();
  await expect(seen).toHaveText(/^Seen it: loved it/);
  expect(mock.interactionLog().map((e) => e.event)).toEqual(["rate_1", "rate_4"]);
});

test("Title detail: a rated title arriving from the API offers no watchlist toggle", async ({
  page,
}) => {
  await installApiMock(page, {
    onboardingComplete: true,
    detailState: "like",
    detailRating: "rate_4",
  });
  await page.goto(`/titles/${mockTitle.id}`);
  await expect(
    page.getByRole("button", { name: `Seen it: loved it — rate ${mockTitle.name}` }),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: /Want to watch —|On your watchlist —/ })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /Not for me —|Not for you —/ })).toHaveCount(0);
});

test("Title detail: removing an unrated title from the watchlist clears it", async ({ page }) => {
  const mock = await installApiMock(page, { onboardingComplete: true, detailState: "watchlist" });
  await page.goto(`/titles/${mockTitle.id}`);
  await page
    .getByRole("button", { name: `On your watchlist — remove ${mockTitle.name}` })
    .click();
  await expect(
    page.getByRole("button", { name: `Want to watch — ${mockTitle.name}` }),
  ).toHaveAttribute("aria-pressed", "false");
  expect(mock.interactionLog().map((e) => e.event)).toEqual(["clear"]);
});

test("Title detail: a title already in the watchlist says so on arrival", async ({ page }) => {
  await installApiMock(page, { onboardingComplete: true, detailState: "watchlist" });
  await page.goto(`/titles/${mockTitle.id}`);
  await expect(
    page.getByRole("button", { name: `On your watchlist — remove ${mockTitle.name}` }),
  ).toHaveAttribute("aria-pressed", "true");
});

test("Account: unconfirmed email offers a confirmation link", async ({ page }) => {
  await installApiMock(page, { onboardingComplete: true, emailUnverified: true });
  await page.goto("/account");

  await expect(page.getByText("(not confirmed yet)")).toBeVisible();
  await page.getByRole("button", { name: "Send a confirmation link" }).click();
  await expect(page.getByText(/verification link has been sent/i)).toBeVisible();
});

test("Account: a confirmed email shows no prompt", async ({ page }) => {
  await installApiMock(page, { onboardingComplete: true });
  await page.goto("/account");

  await expect(page.getByText("(confirmed)")).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Send a confirmation link" }),
  ).toHaveCount(0);
});

test("Verify email: a good link confirms the address", async ({ page }) => {
  await installApiMock(page, { onboardingComplete: true, emailUnverified: true });
  await page.goto("/verify-email?token=a-valid-looking-token-value");

  await expect(page.getByRole("heading", { name: "Email confirmed" })).toBeVisible();
});

test("Verify email: an expired link explains itself", async ({ page }) => {
  await installApiMock(page, { onboardingComplete: true, verifyEmailFails: true });
  await page.goto("/verify-email?token=a-stale-token-value-here");

  await expect(page.getByRole("heading", { name: "That link didn’t work" })).toBeVisible();
  await expect(page.getByRole("alert")).toContainText(/expired/i);
});

test("Verify email: a link with no token says so", async ({ page }) => {
  await installApiMock(page, { onboardingComplete: true });
  await page.goto("/verify-email");

  await expect(page.getByRole("alert")).toContainText(/Part of the link is missing/);
});

test("Enforced verification: nothing but check-your-inbox until it's done", async ({
  page,
}) => {
  await installApiMock(page, {
    onboardingComplete: true,
    emailUnverified: true,
    verificationEnforced: true,
  });
  await page.goto("/history");

  // Known from the session itself, so no gated request has to fail first.
  await expect(page.getByRole("heading", { name: "Check your inbox" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Send a new link" })).toBeVisible();
  await page.getByRole("button", { name: "Send a new link" }).click();
  await expect(page.getByRole("status")).toContainText(/verification link has been sent/i);

  // The account page stays reachable, to delete a mistyped address.
  await page.getByRole("link", { name: "Delete this account" }).click();
  await expect(page).toHaveURL(/\/account$/);
});

test("Guest: tap three, get picks with their reasons, and all of it follows you to sign-up", async ({
  page,
}) => {
  await installApiMock(page, { signedOut: true });
  await page.goto("/");
  await chooseThreeFilms(page);

  await expect(page).toHaveURL(/\/picks$/);
  await expect(page.getByRole("heading", { name: "Picks for tonight" })).toBeVisible();
  await expect(page.getByText("From Mock Classic, Mock Sequel and Mock Thriller.")).toBeVisible();
  // The reason is the film's subtitle, in two sentences.
  const first = page.getByRole("listitem", { name: /1 of 2/ });
  await expect(first.locator(".frame-line")).toHaveText(
    `Because you loved ${mockTitle.name}. Same director, Ava Voss.`,
  );

  await page.getByRole("button", { name: `Want to watch — ${mockSecondPick.name}` }).click();
  await expect(page.getByText("1 saved, only in this browser.")).toBeVisible();

  await page.getByRole("link", { name: "Create a free account" }).click();
  await expect(page).toHaveURL(/\/register$/);
  await expect(
    page.getByText("Mock Classic, Mock Sequel and Mock Thriller, plus 1 saved pick come with you."),
  ).toBeVisible();
});

test("Guest: a pick stands next to the film it comes from", async ({ page }) => {
  await installApiMock(page, { signedOut: true });
  await servePictures(page);
  await page.route("**/api/v1/guest/recommendations", (route) =>
    route.fulfill({
      json: {
        items: [
          {
            title: { ...mockSecondPick, backdrop_path: "/next.jpg" },
            score: 0.8,
            subtitle: mockReason,
            cited: [{ ...mockCited[0], poster_path: "/loved-0.jpg" }],
            reasons: [],
          },
        ],
        slate_id: null,
      },
    }),
  );
  await page.goto("/");
  await chooseThreeFilms(page);

  const pick = page.getByRole("listitem", { name: `1 of 1: ${mockSecondPick.name}` });
  const [loved, next] = [pick.locator('img[src*="/loved-0.jpg"]'), pick.locator('img[src*="/next.jpg"]')];
  await expect(loved).toBeInViewport();
  await expect(next).toBeInViewport();
  // Only the one the reason names, and before the new film, not after it.
  await expect(pick.locator("img")).toHaveCount(2);
  const [left, right] = [await loved.boundingBox(), await next.boundingBox()];
  expect(left!.x + left!.width).toBeLessThanOrEqual(right!.x);
});

test("Guest: more picks can stand next to a film rated a moment ago", async ({ page }) => {
  await installApiMock(page, { signedOut: true });
  await servePictures(page);
  const rated = { ...mockSecondPick, poster_path: "/rated.jpg" };
  const next = { ...mockSecondPick, id: "99999999-9999-4999-8999-999999999999", name: "Mock Gem" };
  let asked = 0;
  await page.route("**/api/v1/guest/recommendations", (route) => {
    asked += 1;
    const [title, subtitle, cited] =
      asked === 1
        ? [rated, mockReason, mockCited]
        : [next, `Because you loved ${rated.name}.`, [rated]];
    return route.fulfill({
      json: { items: [{ title, score: 0.8, subtitle, cited, reasons: [] }], slate_id: null },
    });
  });
  await page.goto("/");
  await chooseThreeFilms(page);
  await page.getByRole("button", { name: `Seen it — rate ${rated.name}` }).click();
  await page.getByRole("button", { name: `Loved it — ${rated.name}` }).click();
  await page.getByRole("button", { name: "More picks" }).click();

  const pick = page.getByRole("listitem", { name: `1 of 1: ${next.name}` });
  await expect(pick.locator('.cut-was img[src*="/rated.jpg"]')).toBeInViewport();
  // The line above still says which films the evening started from.
  await expect(page.getByText("From Mock Classic, Mock Sequel and Mock Thriller.")).toBeVisible();
});

test("Guest: an answer tapped by mistake can be taken back", async ({ page }) => {
  await installApiMock(page, { signedOut: true });
  await page.goto("/");
  await chooseThreeFilms(page);
  const kept = () => page.evaluate(() => window.localStorage.getItem("cinetaste.guestDraft.v1"));
  const film = page.getByRole("heading", { name: mockSecondPick.name });
  await expect(film).toBeVisible();

  await page.getByRole("button", { name: `Not for me — ${mockSecondPick.name}` }).click();
  await expect(film).toHaveCount(0);
  expect(await kept()).toContain("not_interested");
  await page.getByRole("button", { name: "Undo" }).click();
  await expectPickInView(page, mockSecondPick.name, "1 of 2");
  expect(await kept()).not.toContain("not_interested");

  await page.getByRole("button", { name: `Want to watch — ${mockSecondPick.name}` }).click();
  await expect(page.getByText(`Saved: ${mockSecondPick.name}`)).toBeVisible();
  await expect(page.getByText("1 saved, only in this browser.")).toBeVisible();
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(film).toBeVisible();
  await expect(page.getByText("only in this browser.")).toHaveCount(0);
});

test("Guest: Back from the picks returns to the films, still chosen", async ({ page }) => {
  await installApiMock(page, { signedOut: true });
  await page.goto("/");
  await chooseThreeFilms(page);
  await page.getByRole("heading", { name: "Picks for tonight" }).waitFor();

  await page.goBack();
  const film = page.getByRole("button", { name: `Loved it — ${chosenFilms[1]}` });
  await expect(film).toHaveAttribute("aria-pressed", "true");
  // A reload of the picks keeps the evening too.
  await page.goForward();
  await page.reload();
  await expect(page.getByRole("heading", { name: mockSecondPick.name })).toBeVisible();
});

test("Pages open at their top, and Back returns to where you were", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 664 });
  await installApiMock(page, { signedOut: true });
  // The real films: a page long enough to scroll.
  await page.route("**/api/v1/guest/cards**", (route) => route.abort());
  await page.goto("/");
  const films = page.getByRole("list", { name: "Films to rate" }).getByRole("button");
  await expect(films).toHaveCount(18);
  for (const i of [8, 13, 17]) await films.nth(i).click();
  const before = await page.evaluate(() => window.scrollY);
  expect(before).toBeGreaterThan(300);

  await page.getByRole("button", { name: "Show my picks" }).click();
  await expect(page.getByRole("heading", { name: "Picks for tonight" })).toBeFocused();
  expect(await page.evaluate(() => window.scrollY)).toBe(0);

  await page.goBack();
  await expect(films).toHaveCount(18);
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(before);
});

test("Guest: the picks page without any films leads back to choosing them", async ({ page }) => {
  await installApiMock(page, { signedOut: true });
  await page.goto("/picks");
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole("heading", { name: "Tap three films you love" })).toBeVisible();
});

test("Guest: picks that don't arrive can be asked for again", async ({ page }) => {
  await installApiMock(page, { signedOut: true, failOnce: ["/guest/recommendations"] });
  await page.goto("/");
  await chooseThreeFilms(page);
  await expect(page.getByRole("heading", { name: "Your picks didn’t load" })).toBeVisible({
    timeout: 15_000,
  });
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByRole("heading", { name: mockSecondPick.name })).toBeVisible();
});

test("Onboarding: answers from before sign-up carry over, and can be discarded", async ({
  page,
}) => {
  await page.addInitScript(
    ([draft]) => window.localStorage.setItem("cinetaste.guestDraft.v1", draft),
    [
      JSON.stringify({
        savedAt: Date.now(),
        saved: [],
        reactions: [
          { title_id: mockTitle.id, action: "rate_4" },
          { title_id: "44444444-4444-4444-8444-444444444444", action: "rate_3" },
        ],
      }),
    ],
  );
  await installApiMock(page, { onboardingComplete: false });
  await page.goto("/onboarding");

  await expect(page.getByText(/2 answers came with you/)).toBeVisible();
  await expect(page.getByText("2 of 6 chosen.")).toBeAttached();
  // Answered cards are not asked again.
  await expect(page.getByRole("heading", { name: "Mock Thriller" })).toBeVisible();
  await expect(page.getByRole("heading", { name: mockTitle.name })).toHaveCount(0);

  await page.getByRole("button", { name: /Start fresh/ }).click();
  await expect(page.getByText(/came with you/)).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Your films" })).toHaveCount(0);
});

test("Verify-first sign-up: no account until the link is opened with the password", async ({
  page,
}) => {
  await installApiMock(page, { signedOut: true, verifyFirst: true });
  await page.goto("/register");
  await page.getByRole("heading", { name: "Create an account" }).waitFor();
  await page.getByLabel("Email").fill("someone@example.com");
  await page.locator('input[autocomplete="new-password"]').fill(MOCK_SIGNUP_PASSWORD);
  await page.getByRole("button", { name: "Create account" }).click();

  await expect(page.getByRole("heading", { name: "Check your inbox" })).toBeVisible();
  await expect(page.getByText("someone@example.com")).toBeVisible();
  // The same screen whether or not the address is taken; it says so.
  await expect(page.getByText(/If you already have an account with this address/)).toBeVisible();
  await expect(page.getByRole("link", { name: "Sign in" })).toBeVisible();
  // Not signed in: the app chrome never appears.
  await expect(page.getByRole("navigation", { name: "Main" })).toHaveCount(0);

  await page.goto("/confirm-registration?token=mock-token-abcdef");
  await page.getByRole("heading", { name: "Finish creating your account" }).waitFor();
  const pw = page.locator('input[autocomplete="current-password"]');

  await pw.fill("someone-elses-guess");
  await page.getByRole("button", { name: "Create my account" }).click();
  await expect(page.getByRole("alert")).toContainText(/isn't the password you chose/i);

  await pw.fill(MOCK_SIGNUP_PASSWORD);
  await page.getByRole("button", { name: "Create my account" }).click();
  await expect(page.getByRole("heading", { name: "Your account is ready" })).toBeVisible();
  await page.getByRole("button", { name: "Choose films" }).click();
  await expect(page).toHaveURL(/\/onboarding$/);
  await expect(page.getByRole("heading", { name: "Rate six films you’ve seen" })).toBeVisible();
});

test("Sign-up without a confirmation step leads straight to the films to rate", async ({ page }) => {
  await installApiMock(page, { signedOut: true });
  await page.goto("/register");
  await page.getByLabel("Email").fill("someone@example.com");
  await page.locator('input[autocomplete="new-password"]').fill(MOCK_SIGNUP_PASSWORD);
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByRole("heading", { name: "Rate six films you’ve seen" })).toBeVisible();
  await expect(page.getByRole("heading", { name: mockTitle.name })).toBeVisible();
  await expect(page).toHaveURL(/\/onboarding$/);
});

test("Confirm sign-up: a link without a token says so", async ({ page }) => {
  await installApiMock(page, { signedOut: true });
  await page.goto("/confirm-registration");
  await expect(page.getByRole("heading", { name: "This link is incomplete" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Sign up again" })).toBeVisible();
});

test("Privacy: reachable signed out and says what is stored", async ({ page }) => {
  // A policy you can only read after registering is not a policy.
  await page.goto("/privacy");

  await expect(page.getByRole("heading", { name: "Privacy", level: 1 })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Without an account" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "What you can do" })).toBeVisible();
  await expect(page.getByRole("link", { name: "CineTaste", exact: true })).toBeVisible();
});

test("Terms: linked from sign-up, readable signed out", async ({ page }) => {
  // Agreeing to terms nobody can open first is not agreeing to anything.
  await installApiMock(page, { signedOut: true });
  await page.goto("/register");
  await page.getByRole("link", { name: "terms", exact: true }).click();

  await expect(page).toHaveURL(/\/terms$/);
  await expect(page.getByRole("heading", { name: "Terms", level: 1 })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Your account" })).toBeVisible();
  await expect(page.getByRole("link", { name: "privacy page" })).toBeVisible();
});

test("TMDb attribution appears on the front page and behind sign-in", async ({ page }) => {
  // Their terms require this wording wherever their data is shown.
  const required = /uses the TMDB API but is not endorsed or certified by TMDB/i;

  await page.goto("/");
  await expect(page.getByText(required)).toBeVisible();
  await expect(page.getByRole("link", { name: "Privacy" })).toBeVisible();

  await installApiMock(page, { onboardingComplete: true });
  await page.goto("/account");
  await expect(page.getByText(required)).toBeVisible();
});

test("A failed load offers Try again, and the retry works", async ({ page }) => {
  // The watchlist used to render a red line and nothing else — no button, no
  // link, nothing to do but navigate away.
  await installApiMock(page, { onboardingComplete: true, failOnce: ["/watchlist"] });
  await page.goto("/watchlist");

  await expect(page.getByRole("heading", { name: "Your watchlist didn’t load" })).toBeVisible();
  await expect(page.getByText("The server is having a moment.")).toBeVisible();

  await page.getByRole("button", { name: "Try again" }).click();

  await expect(page.getByRole("heading", { name: /didn’t load/ })).toHaveCount(0);
});

test("A failed search offers Try again", async ({ page }) => {
  await installApiMock(page, {
    onboardingComplete: true,
    failOnce: ["/titles/search"],
  });
  await page.goto("/search?q=mock");

  await expect(page.getByRole("heading", { name: "The results didn’t load" })).toBeVisible();
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByRole("heading", { name: /didn’t load/ })).toHaveCount(0);
});

test("A slow first request explains itself instead of spinning silently", async ({ page }) => {
  // The API sleeps on its free tier; a cold start is about fifty seconds, and
  // a bare spinner for that long reads as broken. A returning user has to wait
  // for it (only the API knows their session), so they are told why.
  await installApiMock(page, { onboardingComplete: true, refreshDelayMs: 7000 });
  await page.goto("/");

  await expect(page.getByText(/Waking the server/i)).toBeVisible({ timeout: 10_000 });
});

test("A first-time visitor gets the films without waiting for the API", async ({ page }) => {
  // Nobody new should meet a 50-second wait: they were never signed in, so
  // the front page renders while the session check finishes behind it.
  await installApiMock(page, { signedOut: true, refreshDelayMs: 8000 });
  await page.goto("/");
  await expect(page.getByRole("heading", { name: FRONT_PAGE })).toBeVisible({ timeout: 2_000 });
  await expect(
    page.getByRole("list", { name: "Films to rate" }).getByRole("listitem").first(),
  ).toBeVisible({ timeout: 3_000 });
  await expect(page.getByText(/Waking the server/i)).toHaveCount(0);
});

test("Signing in while the first session check is still out keeps the new session", async ({
  page,
}) => {
  // A first-time visitor gets the sign-in form without waiting for a sleeping
  // API, so they can sign in before the page-load session check answers. Its
  // late "no session" must not sign them straight back out.
  await installApiMock(page, { signedOut: true, refreshDelayMs: 2_500 });
  await page.goto("/login");
  await page.getByLabel("Email").fill("someone@example.com");
  await page.getByLabel("Password", { exact: true }).fill(MOCK_SIGNUP_PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  const signedIn = page.getByRole("navigation", { name: "Main" });
  await expect(signedIn).toBeVisible();

  // Let the delayed check land, then use something that needs the token.
  await page.waitForTimeout(3_000);
  await expect(signedIn).toBeVisible();
  const request = page.waitForRequest((r) => new URL(r.url()).pathname.endsWith("/watchlist"));
  await page.getByRole("link", { name: "Watchlist" }).first().click();
  expect((await request).headers()["authorization"]).toBe("Bearer mock-access-token");
});

test("Signing out in one tab signs the other out too", async ({ page, context }) => {
  await installApiMock(page, { onboardingComplete: true });
  await page.goto("/account");
  await expect(page.getByRole("heading", { name: "Email and password" })).toBeVisible();

  const second = await context.newPage();
  await installApiMock(second, { onboardingComplete: true });
  await second.goto("/account");
  await expect(second.getByRole("heading", { name: "Email and password" })).toBeVisible();

  // Sign out in the first tab. The second shares the origin's localStorage, so
  // it hears about it without making a request of its own. A deliberate sign
  // out goes home, in every tab, rather than to a sign-in form.
  await page.getByRole("button", { name: "Sign out" }).click();

  await expect(page).toHaveURL(/\/$/, { timeout: 10_000 });
  await expect(second).toHaveURL(/\/$/, { timeout: 10_000 });
  await expect(second.getByRole("heading", { name: FRONT_PAGE })).toBeVisible();
  await second.close();
});

test("Deleting the account ends on a page that says it worked", async ({ page }) => {
  await installApiMock(page, { onboardingComplete: true });
  await page.goto("/account");
  await page.getByRole("button", { name: "Delete my account" }).click();

  await page.locator('input[autocomplete="current-password"]').fill(MOCK_SIGNUP_PASSWORD);
  await page.getByLabel("Type DELETE to confirm").fill("DELETE");
  await page.getByRole("button", { name: "Delete everything" }).click();

  await expect(page).toHaveURL(/\/$/);
  await expect(
    page.getByText("Your account and everything in it have been deleted."),
  ).toBeVisible();
});

test("A wrong password on delete says so once, without refreshing the session", async ({
  page,
}) => {
  const api = await installApiMock(page, { onboardingComplete: true });
  await page.goto("/account");
  await page.getByRole("button", { name: "Delete my account" }).click();
  const refreshesBefore = api.refreshCalls();

  await page.locator('input[autocomplete="current-password"]').fill("not-my-password");
  await page.getByLabel("Type DELETE to confirm").fill("DELETE");
  await page.getByRole("button", { name: "Delete everything" }).click();

  await expect(page.getByRole("alert")).toHaveText("Password is incorrect");
  await expect(page).toHaveURL(/\/account$/);
  expect(api.refreshCalls()).toBe(refreshesBefore);
});

test("A reset link opened where you are still signed in still resets the password", async ({
  page,
}) => {
  // The usual case: the email is opened in the browser that has an old session.
  // The page used to redirect signed-in visitors home and lose the token.
  await installApiMock(page, { onboardingComplete: true });
  await page.goto("/reset-password?token=one-time-token-from-email");

  await expect(page).toHaveURL(/\/reset-password\?token=/);
  await expect(page.getByText("signs you out on every device")).toBeVisible();
  await page.getByLabel("New password").fill("a-brand-new-pass-1");
  await page.getByLabel("Confirm password").fill("a-brand-new-pass-1");
  await page.getByRole("button", { name: "Save password" }).click();

  // Every session was revoked server-side, so this one ends here too.
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByText("Your password is changed. Sign in with the new one.")).toBeVisible();
});

test("Signed in, Account offers a password change by email", async ({ page }) => {
  await installApiMock(page, { onboardingComplete: true });
  await page.goto("/account");
  await page.getByRole("link", { name: "Change password" }).click();

  await expect(page).toHaveURL(/\/forgot-password$/);
  await expect(page.getByRole("textbox", { name: "Email" })).toHaveValue(/@/);
  await page.getByRole("button", { name: "Send the link" }).click();
  await expect(page.getByRole("link", { name: "Back to your account" })).toBeVisible();
});

test("Guest: a pick you've already seen can be rated, not only passed", async ({ page }) => {
  // Before, a guest shown a film they loved could only answer "Want to watch"
  // or "Not for me" — and the rejection followed them into their account.
  await installApiMock(page, { signedOut: true });
  await page.goto("/");
  await chooseThreeFilms(page);

  // Guests have no keyboard shortcuts, so none are announced.
  const want = page.getByRole("button", { name: `Want to watch — ${mockSecondPick.name}` });
  await expect(want).toBeVisible();
  await expect(want).not.toHaveAttribute("aria-keyshortcuts", /.+/);

  await page.getByRole("button", { name: `Seen it — rate ${mockSecondPick.name}` }).click();
  await page.getByRole("button", { name: `Loved it — ${mockSecondPick.name}` }).click();
  await expect(want).toHaveCount(0);

  const draft = await page.evaluate(() =>
    JSON.parse(window.localStorage.getItem("cinetaste.guestDraft.v1") ?? "{}"),
  );
  expect(draft.reactions).toContainEqual({ title_id: mockSecondPick.id, action: "rate_4" });
});

test("A link to a page that needs an account survives signing in", async ({ page }) => {
  await installApiMock(page, { signedOut: true });
  await page.goto("/watchlist");
  await expect(page).toHaveURL(/\/login$/);

  await page.getByLabel("Email").fill("someone@example.com");
  await page.getByLabel("Password", { exact: true }).fill(MOCK_SIGNUP_PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();

  await expect(page).toHaveURL(/\/watchlist$/);
  await expect(page.getByRole("heading", { name: "Watchlist", level: 1 })).toBeVisible();
});
