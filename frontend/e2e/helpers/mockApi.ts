import type { Page, Route } from "@playwright/test";

/** Stable mock user for authenticated axe / smoke tests (no real API). */
export const mockUserComplete = {
  id: "11111111-1111-4111-8111-111111111111",
  email: "a11y@cinetaste.test",
  display_name: "A11y Tester",
  email_verified_at: "2026-01-02T00:00:00.000Z",
  onboarding_completed_at: "2026-01-15T12:00:00.000Z",
  created_at: "2026-01-01T00:00:00.000Z",
};

export const mockUserNeedsOnboarding = {
  ...mockUserComplete,
  onboarding_completed_at: null,
};

/** Registered but has not clicked the link in the verification email. */
export const mockUserUnverified = {
  ...mockUserComplete,
  email_verified_at: null,
};

export const mockTitle = {
  id: "22222222-2222-4222-8222-222222222222",
  media_type: "movie",
  name: "Mock Classic",
  overview: "A sample title used for accessibility tests.",
  release_date: "2010-07-16",
  runtime: 120,
  popularity: 40,
  vote_average: 7.8,
  poster_path: null,
  backdrop_path: null,
  original_language: "en",
  genres: [{ id: "33333333-3333-4333-8333-333333333333", name: "Drama" }],
  poster_url: null,
};

/** A small deck for guest mode: enough cards to pass the 3-rating gate. */
export const mockDeck = [
  mockTitle,
  { ...mockTitle, id: "44444444-4444-4444-8444-444444444444", name: "Mock Sequel" },
  { ...mockTitle, id: "66666666-6666-4666-8666-666666666666", name: "Mock Thriller" },
  { ...mockTitle, id: "77777777-7777-4777-8777-777777777777", name: "Mock Comedy" },
];

/** A second pick, so the row of picks has somewhere to go. */
export const mockSecondPick = {
  ...mockTitle,
  id: "88888888-8888-4888-8888-888888888888",
  name: "Mock Discovery",
};

/** A film that is not on the front page: only the search finds it. */
export const mockSearched = {
  ...mockTitle,
  id: "abababab-abab-4bab-8bab-abababababab",
  name: "Mock Searched Film",
};

/** The film a link leads to: on no wall, so where it shows it came from the link. */
export const mockSharedTitle = {
  ...mockTitle,
  id: "cdcdcdcd-cdcd-4dcd-8dcd-cdcdcdcdcdcd",
  name: "Mock Shared Film",
  overview: "A film that a friend sent, with a story of its own.",
  credits: [
    { name: "Ava Voss", credit_type: "crew", job: "Director", character: null, billing_order: null, profile_url: null },
    { name: "Ben Oduya", credit_type: "cast", job: null, character: "The Driver", billing_order: 0, profile_url: null },
  ],
  keywords: ["road trip"],
};

/** The reason the first guest pick gives, as the API words it: two lines. */
export const mockReason = `Because you loved ${mockTitle.name}.\nSame director, Ava Voss.`;

/** The film that reason names, as the API sends it along. */
export const mockCited = [
  { id: mockTitle.id, name: mockTitle.name, poster_path: mockTitle.poster_path },
];

/** The password the confirm-registration mock accepts. */
export const MOCK_SIGNUP_PASSWORD = "Str0ng!signup-pass";

function json(data: unknown, status = 200) {
  return {
    status,
    contentType: "application/json",
    body: JSON.stringify(data),
  };
}

/**
 * Intercept SPA API calls so authenticated routes render without a backend.
 * Matches Vite preview / production base path `/api/v1`.
 */
/** One POST …/interactions as the mock server saw it. */
export type InteractionLogEntry = {
  event: string;
  /** ms since the mock was installed, when the request arrived / was answered. */
  receivedAt: number;
  fulfilledAt: number | null;
};

export type ApiMockHandle = {
  /** Number of POST …/interactions calls fulfilled (or attempted). */
  interactionPosts: () => number;
  /** Every interaction in arrival order, with timing (for ordering races). */
  interactionLog: () => InteractionLogEntry[];
  /** Number of POST /auth/refresh calls so far. */
  refreshCalls: () => number;
  /** The country and number of titles of each "where to watch" question. */
  availabilityCalls: () => { region: string | null; ids: number }[];
};

export async function installApiMock(
  page: Page,
  opts: {
    onboardingComplete?: boolean;
    /** No picks at all (items: []). */
    forYouEmpty?: boolean;
    /** Answer the request for picks with a 500. */
    forYouError?: boolean;
    /**
     * First /auth/refresh succeeds (bootstrap). Later refreshes fail and
     * interactions return 401 — exercises session-expiry → guest UI.
     */
    sessionDeadOnInteraction?: boolean;
    /** Artificial delay before fulfilling interactions (ms). */
    interactionDelayMs?: number;
    /** Signed in but the email address has not been confirmed yet. */
    emailUnverified?: boolean;
    /** Force POST /auth/verify-email to fail (expired or reused link). */
    verifyEmailFails?: boolean;
    /** Paths whose first request returns 500; the retry after it succeeds. */
    failOnce?: string[];
    /** Delay /auth/refresh, to exercise the slow-bootstrap message. */
    refreshDelayMs?: number;
    /** Server enforces REQUIRE_EMAIL_VERIFICATION: gated routes answer 403. */
    verificationEnforced?: boolean;
    /** No session cookie: /auth/refresh answers 401, as for a first visit. */
    signedOut?: boolean;
    /** Server requires a proven email before any account exists (202 on register). */
    verifyFirst?: boolean;
    /** The viewer's state on the title detail page (my_state). */
    detailState?: string;
    /** The viewer's rating on the title detail page (my_rating). */
    detailRating?: string;
    /** Imported Letterboxd ratings already on the account. */
    importedRatings?: number;
    ratingsImportFails?: boolean;
  } = {},
): Promise<ApiMockHandle> {
  const onboardingComplete = opts.onboardingComplete !== false;
  const base = onboardingComplete ? mockUserComplete : mockUserNeedsOnboarding;
  const user = opts.emailUnverified ? { ...base, email_verified_at: null } : base;
  let interactionPosts = 0;
  let importedRatings = opts.importedRatings ?? 0;
  const interactionLog: InteractionLogEntry[] = [];
  const startedAt = Date.now();
  const failedOnce = new Set<string>();
  let refreshCalls = 0;
  const availabilityCalls: { region: string | null; ids: number }[] = [];

  // A signed-in user signed in before, so the browser carries the hint that
  // makes pages wait for the session check (features/auth/sessionHint).
  if (!opts.signedOut) {
    await page.addInitScript(() => {
      try {
        window.localStorage.setItem("ct_signed_in", "1");
      } catch {
        // ignore
      }
    });
  }

  await page.route("**/api/v1/**", async (route: Route) => {
    const req = route.request();
    const url = new URL(req.url());
    // pathname may be /api/v1/... 
    let path = url.pathname;
    const idx = path.indexOf("/api/v1");
    if (idx >= 0) path = path.slice(idx + "/api/v1".length) || "/";
    if (!path.startsWith("/")) path = `/${path}`;

    const method = req.method();

    // One failure per path, then success — the shape of a transient outage,
    // which is what a retry button is for.
    if (opts.failOnce?.includes(path) && !failedOnce.has(path)) {
      failedOnce.add(path);
      await route.fulfill(
        json({ message: "The server is having a moment.", code: "internal_error" }, 500),
      );
      return;
    }

    if (method === "POST" && path === "/auth/refresh") {
      refreshCalls += 1;
      if (opts.refreshDelayMs) {
        await new Promise((r) => setTimeout(r, opts.refreshDelayMs));
      }
      if (opts.signedOut || (opts.sessionDeadOnInteraction && refreshCalls > 1)) {
        await route.fulfill(
          json({ message: "Session expired", code: "unauthorized" }, 401),
        );
        return;
      }
      await route.fulfill(
        json({
          access_token: "mock-access-token",
          token_type: "bearer",
          user,
          email_verification_required:
            Boolean(opts.verificationEnforced) && !user.email_verified_at,
        }),
      );
      return;
    }

    if (method === "POST" && path === "/auth/register") {
      const body = JSON.parse(req.postData() || "{}");
      if (opts.verifyFirst) {
        await route.fulfill(
          json(
            {
              status: "confirmation_sent",
              email: String(body.email).toLowerCase(),
              dev_confirmation_token: null,
            },
            202,
          ),
        );
        return;
      }
      await route.fulfill(
        json(
          {
            access_token: "mock-access-token",
            token_type: "bearer",
            user: { ...mockUserNeedsOnboarding, email: body.email },
          },
          201,
        ),
      );
      return;
    }

    if (method === "POST" && path === "/auth/confirm-registration") {
      const body = JSON.parse(req.postData() || "{}");
      if (body.password !== MOCK_SIGNUP_PASSWORD) {
        await route.fulfill(
          json(
            {
              message: "That isn't the password you chose when signing up.",
              code: "invalid_credentials",
            },
            401,
          ),
        );
        return;
      }
      await route.fulfill(
        json(
          {
            access_token: "mock-access-token",
            token_type: "bearer",
            user: mockUserNeedsOnboarding,
            email_verification_required: false,
          },
          201,
        ),
      );
      return;
    }

    if (method === "POST" && path === "/auth/login") {
      const body = JSON.parse(req.postData() || "{}");
      if (body.password !== MOCK_SIGNUP_PASSWORD) {
        await route.fulfill(
          json({ message: "Invalid email or password", code: "invalid_credentials" }, 401),
        );
        return;
      }
      await route.fulfill(
        json({
          access_token: "mock-access-token",
          token_type: "bearer",
          user,
          email_verification_required: false,
        }),
      );
      return;
    }

    if (method === "DELETE" && path === "/me") {
      const body = JSON.parse(req.postData() || "{}");
      if (body.password !== MOCK_SIGNUP_PASSWORD) {
        await route.fulfill(
          // 403 like the API: a 401 would send the client off to refresh.
          json({ message: "Password is incorrect", code: "invalid_credentials" }, 403),
        );
        return;
      }
      await route.fulfill({ status: 204, body: "" });
      return;
    }

    if (method === "POST" && path === "/auth/forgot-password") {
      await route.fulfill(json({ message: "If an account exists…", dev_reset_token: null }));
      return;
    }

    if (method === "POST" && path === "/auth/reset-password") {
      await route.fulfill({ status: 204, body: "" });
      return;
    }

    if (method === "POST" && path === "/auth/logout") {
      await route.fulfill({ status: 204, body: "" });
      return;
    }

    if (method === "GET" && path.startsWith("/guest/cards")) {
      const exclude = new Set(url.searchParams.getAll("exclude"));
      await route.fulfill(json({ items: mockDeck.filter((t) => !exclude.has(t.id)) }));
      return;
    }

    if (method === "GET" && path.startsWith("/guest/titles/")) {
      const id = path.slice("/guest/titles/".length);
      if (id === mockSharedTitle.id) {
        await route.fulfill(json(mockSharedTitle));
      } else if (id.length === 36) {
        await route.fulfill(json({ message: "Title not found", code: "not_found" }, 404));
      } else {
        await route.fulfill(json({ message: "Input should be a valid UUID", code: "validation_error" }, 422));
      }
      return;
    }

    if (method === "POST" && path === "/guest/search") {
      const { q } = JSON.parse(req.postData() || "{}") as { q: string };
      const found = mockSearched.name.toLowerCase().includes(q.toLowerCase());
      await route.fulfill(json({ items: found ? [mockSearched] : [] }));
      return;
    }

    if (method === "POST" && path === "/guest/recommendations") {
      // A searched film speaks first, so a test can see that it counted.
      const loved = req.postData()?.includes(mockSearched.id) ? mockSearched : mockTitle;
      await route.fulfill(
        json({
          items: [mockSecondPick, { ...mockSecondPick, id: "99999999-9999-4999-8999-999999999999", name: "Mock Gem" }].map(
            (title) => ({
              title,
              score: 0.8,
              subtitle: mockReason.replace(mockTitle.name, loved.name),
              cited: [{ id: loved.id, name: loved.name, poster_path: loved.poster_path }],
              reasons: [{ code: "because_you_liked", message: `Because you liked ${loved.name}` }],
            }),
          ),
          slate_id: null,
        }),
      );
      return;
    }

    if (method === "GET" && path === "/where-to-watch") {
      const ids = url.searchParams.getAll("ids");
      const region = url.searchParams.get("region");
      availabilityCalls.push({ region, ids: ids.length });
      const service = { name: region === "DE" ? "MUBI" : "Netflix", logo_url: null };
      await route.fulfill(
        json({
          region,
          // The second title is on no service: that is an answer too.
          items: Object.fromEntries(
            ids.map((id, i) => [id, { stream: i === 1 ? [] : [service], paid: [], link: null }]),
          ),
          attribution: "Data by JustWatch via TMDB.",
        }),
      );
      return;
    }

    // Gated product routes when the deployment requires a confirmed address.
    // /me, /me/taste and the auth routes stay open, which is what lets the
    // account page still work.
    if (
      opts.verificationEnforced &&
      !path.startsWith("/auth/") &&
      path !== "/me" &&
      path !== "/me/taste" &&
      // Seeing and undoing an import needs no confirmed address; adding does.
      !(path === "/me/ratings/import" && method !== "POST")
    ) {
      await route.fulfill(
        json(
          {
            message: "Confirm your email address to use CineTaste.",
            code: "email_not_verified",
          },
          403,
        ),
      );
      return;
    }

    if (method === "POST" && path === "/auth/verify-email") {
      if (opts.verifyEmailFails) {
        await route.fulfill(
          json(
            {
              message: "Invalid or expired verification link",
              code: "invalid_verification_token",
            },
            400,
          ),
        );
        return;
      }
      await route.fulfill(
        json({ ...user, email_verified_at: "2026-02-01T00:00:00.000Z" }),
      );
      return;
    }

    if (method === "POST" && path === "/auth/resend-verification") {
      await route.fulfill(
        json({
          message: "If this address still needs confirming, a verification link has been sent.",
          dev_verification_token: null,
        }),
      );
      return;
    }

    if (method === "GET" && path === "/me") {
      await route.fulfill(json(user));
      return;
    }

    if (path === "/me/ratings/import") {
      if (method === "GET") {
        await route.fulfill(
          json({
            count: importedRatings,
            imported_at: importedRatings ? "2026-01-16T12:00:00.000Z" : null,
          }),
        );
        return;
      }
      if (method === "DELETE") {
        const removed = importedRatings;
        importedRatings = 0;
        await route.fulfill(json({ removed }));
        return;
      }
      if (opts.ratingsImportFails) {
        await route.fulfill(
          json({ message: "Something went wrong on our side.", code: "internal_error" }, 500),
        );
        return;
      }
      const { ratings } = route.request().postDataJSON() as {
        ratings: { name: string; year: number | null }[];
      };
      // One film the catalog knows nothing of, the rest are added.
      const missing = ratings.filter((r) => r.name.startsWith("Unknown"));
      const added = importedRatings ? 0 : ratings.length - missing.length;
      const already = ratings.length - missing.length - added;
      importedRatings += added;
      await route.fulfill(
        json({
          added,
          already_rated: already,
          not_found: missing.map(({ name, year }) => ({ name, year })),
        }),
      );
      return;
    }

    if (method === "GET" && path === "/me/taste") {
      await route.fulfill(
        json({
          version: 3,
          updated_at: "2026-01-15T12:00:00.000Z",
          has_vector: true,
          feature_count: 4,
          anchor_count: 1,
          has_import_overlay: false,
          import_overlay_count: 0,
          ready: true,
          likes: [
            {
              key: "genre:drama",
              family: "genre",
              label: "Drama",
              weight: 2.1,
            },
            {
              key: "person:director:ava voss",
              family: "person:director",
              label: "Director: Ava Voss",
              weight: 1.6,
            },
          ],
          dislikes: [
            {
              key: "genre:horror",
              family: "genre",
              label: "Horror",
              weight: -1.2,
            },
          ],
        }),
      );
      return;
    }

    if (method === "GET" && path === "/me/taste/export") {
      await route.fulfill(
        json({
          schema: "cinetaste.taste_snapshot.v1",
          exported_at: "2026-01-15T12:00:00.000Z",
          profile_version: 3,
          updated_at: "2026-01-15T12:00:00.000Z",
          has_vector: true,
          feature_count: 4,
          anchor_count: 1,
          likes: [
            {
              key: "genre:drama",
              family: "genre",
              label: "Drama",
              weight: 2.1,
            },
          ],
          dislikes: [
            {
              key: "genre:horror",
              family: "genre",
              label: "Horror",
              weight: -1.2,
            },
          ],
          anchors: [{ name: "Mock Classic", year: 2010 }],
        }),
      );
      return;
    }

    if (method === "POST" && path === "/me/taste/import") {
      await route.fulfill(
        json({
          merged_features: 2,
          profile_version: 4,
          summary: {
            version: 4,
            updated_at: "2026-01-16T12:00:00.000Z",
            has_vector: true,
            feature_count: 5,
            anchor_count: 1,
            has_import_overlay: true,
            import_overlay_count: 2,
            ready: true,
            likes: [
              {
                key: "genre:drama",
                family: "genre",
                label: "Drama",
                weight: 2.4,
              },
            ],
            dislikes: [
              {
                key: "genre:horror",
                family: "genre",
                label: "Horror",
                weight: -1.4,
              },
            ],
          },
        }),
      );
      return;
    }

    if (method === "DELETE" && path === "/me/taste/import") {
      await route.fulfill(
        json({
          version: 5,
          updated_at: "2026-01-16T13:00:00.000Z",
          has_vector: true,
          feature_count: 3,
          anchor_count: 1,
          has_import_overlay: false,
          import_overlay_count: 0,
          ready: true,
          likes: [
            {
              key: "genre:drama",
              family: "genre",
              label: "Drama",
              weight: 2.0,
            },
          ],
          dislikes: [],
        }),
      );
      return;
    }

    if (method === "GET" && path.startsWith("/recommendations/for-you")) {
      if (opts.forYouError) {
        await route.fulfill(
          json({ detail: "Recommendation service unavailable" }, 500),
        );
        return;
      }
      if (opts.forYouEmpty) {
        await route.fulfill(json({ items: [] }));
        return;
      }
      await route.fulfill(
        json({
          items: [
            {
              title: mockTitle,
              score: 0.91,
              subtitle: "Fits the drama side of your taste.",
              cited: [],
              reasons: [
                {
                  code: "shared_genre",
                  message: "Fits the drama side of your taste",
                  evidence: { genres: ["Drama"] },
                },
                {
                  code: "hidden_gem",
                  message:
                    "Highly rated (★7.8) but not a chart-topper — a hidden gem",
                  evidence: {},
                },
              ],
            },
            {
              title: mockSecondPick,
              score: 0.74,
              // As an API from before subtitles and cited films would answer.
              reasons: [{ code: "discovery", message: "A step outside your usual genres" }],
            },
          ],
        }),
      );
      return;
    }

    if (method === "GET" && path === "/watchlist") {
      await route.fulfill(json([mockTitle]));
      return;
    }

    if (method === "GET" && path.startsWith("/me/history")) {
      const stateFilter = url.searchParams.get("state");
      const cursor = url.searchParams.get("cursor");
      const page1 = {
        title: mockTitle,
        state: "like",
        label: "Liked",
        rating: "rate_4",
        updated_at: "2026-01-15T12:00:00.000Z",
      };
      const page2Title = {
        ...mockTitle,
        id: "55555555-5555-4555-8555-555555555555",
        name: "Mock Classic II",
      };
      const page2 = {
        title: page2Title,
        state: "like",
        label: "Liked",
        rating: null,
        updated_at: "2026-01-10T12:00:00.000Z",
      };
      const all = !stateFilter || stateFilter === "like" ? [page1, page2] : [];
      if (cursor === "page2") {
        await route.fulfill(
          json({ items: all.slice(1), next_cursor: null, has_more: false }),
        );
        return;
      }
      const hasMore = all.length > 1;
      await route.fulfill(
        json({
          items: all.slice(0, 1),
          next_cursor: hasMore ? "page2" : null,
          has_more: hasMore,
        }),
      );
      return;
    }

    if (method === "GET" && path.startsWith("/titles/search")) {
      await route.fulfill(json([mockTitle]));
      return;
    }

    if (method === "GET" && path.startsWith("/onboarding/cards")) {
      const exclude = new Set(url.searchParams.getAll("exclude"));
      await route.fulfill(json({ items: mockDeck.filter((t) => !exclude.has(t.id)) }));
      return;
    }

    if (method === "GET" && path.startsWith("/catalog/status")) {
      await route.fulfill(
        json({
          title_count: 100,
          with_embeddings: 100,
          ready_for_onboarding: true,
        }),
      );
      return;
    }

    if (method === "GET" && /\/titles\/[^/]+\/similar/.test(path)) {
      await route.fulfill(json([]));
      return;
    }

    if (method === "GET" && /\/titles\/[^/]+\/where-to-watch/.test(path)) {
      await route.fulfill(
        json({
          region: "US",
          link: null,
          flatrate: [
            {
              provider_id: 8,
              name: "Netflix",
              logo_url: null,
              display_priority: 0,
            },
          ],
          free: [],
          ads: [],
          rent: [],
          buy: [],
          available: true,
          attribution: "Streaming data by JustWatch via TMDB",
          source: "mock",
        }),
      );
      return;
    }

    if (method === "GET" && /^\/titles\/[^/]+$/.test(path)) {
      await route.fulfill(
        json({
          my_state: opts.detailState ?? null,
          my_rating: opts.detailRating ?? null,
          ...(path.endsWith(mockSharedTitle.id) ? mockSharedTitle : mockTitle),
          credits: [
            {
              name: "Jane Director",
              credit_type: "crew",
              job: "Director",
              character: null,
              billing_order: null,
              profile_url: null,
            },
            {
              name: "Lead Actor",
              credit_type: "cast",
              job: null,
              character: "Hero",
              billing_order: 0,
              profile_url: null,
            },
          ],
          keywords: ["intimate", "character study"],
        }),
      );
      return;
    }

    if (method === "POST" && path.includes("/interactions")) {
      interactionPosts += 1;
      let event = "";
      try {
        event = String((req.postDataJSON() as { event_type?: string })?.event_type ?? "");
      } catch {
        // not JSON
      }
      const entry: InteractionLogEntry = {
        event,
        receivedAt: Date.now() - startedAt,
        fulfilledAt: null,
      };
      interactionLog.push(entry);
      if (opts.interactionDelayMs && opts.interactionDelayMs > 0) {
        await new Promise((r) => setTimeout(r, opts.interactionDelayMs));
      }
      if (opts.sessionDeadOnInteraction) {
        await route.fulfill(
          json({ message: "Unauthorized", code: "unauthorized" }, 401),
        );
        entry.fulfilledAt = Date.now() - startedAt;
        return;
      }
      await route.fulfill({ status: 204, body: "" });
      entry.fulfilledAt = Date.now() - startedAt;
      return;
    }

    if (method === "POST" && path === "/onboarding/complete") {
      await route.fulfill(
        json({
          ...mockUserComplete,
          onboarding_completed_at: "2026-01-15T12:00:00.000Z",
        }),
      );
      return;
    }

    await route.fulfill(
      json({ detail: "unmocked", method, path }, 404),
    );
  });

  return {
    interactionPosts: () => interactionPosts,
    interactionLog: () => interactionLog.map((e) => ({ ...e })),
    refreshCalls: () => refreshCalls,
    availabilityCalls: () => availabilityCalls.map((c) => ({ ...c })),
  };
}

/** The three films every guest test starts from. */
export const chosenFilms = [mockTitle.name, "Mock Sequel", "Mock Thriller"];

/** Tap three films on the front page and ask for the picks. */
export async function chooseThreeFilms(page: Page): Promise<void> {
  for (const name of chosenFilms) {
    await page.getByRole("button", { name: `Loved it — ${name}` }).click();
  }
  await page.getByRole("button", { name: "Show my picks" }).click();
}
