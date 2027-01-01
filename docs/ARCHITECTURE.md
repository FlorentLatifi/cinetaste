# Architecture

How CineTaste is put together and why. Product scope lives in
[PRODUCT.md](PRODUCT.md); the recommender's measured quality in
[EVALUATION.md](EVALUATION.md); signal weights in
[TASTE_SIGNALS.md](TASTE_SIGNALS.md).

## System

```
┌───────────────┐        /api/*        ┌────────────────────────┐
│  React SPA    │ ───────────────────▶ │  FastAPI (async)       │
│  Vite, TS     │  same-origin proxy   │  uvicorn               │
└───────────────┘                      └───────────┬────────────┘
   access token in memory                          │
   refresh token in httpOnly cookie                │
                                                   ▼
                         ┌─────────────────────────────────────────┐
                         │ PostgreSQL 16 + pgvector                │
                         │  titles(embedding vector(384), HNSW)    │
                         │  interaction_events (append-only)       │
                         │  taste_profiles (vector + JSONB)        │
                         └─────────────────────────────────────────┘
                         ┌─────────────────────────────────────────┐
                         │ Cache / rate-limit store                │
                         │  Redis when REDIS_URL is set,           │
                         │  otherwise in-process                   │
                         └─────────────────────────────────────────┘
                                          ▲
                              TMDb (catalog + watch providers)
```

The SPA and API share an origin in production (a Vercel rewrite forwards
`/api/*` to Render), which keeps the refresh cookie first-party — Safari blocks
third-party cookies, which would silently end sessions on reload.

## Layers

```
backend/app
├── api/            routes + Pydantic schemas. HTTP only: no business rules.
├── application/    use cases: auth, taste, recommendations, onboarding, ingest.
├── domain/         taste signal policy, errors. No framework, no I/O.
├── recommendation/ features, content vectors, profile, ranking, explanations,
│                   metrics, evaluation. Pure functions over plain objects.
└── infrastructure/ SQLAlchemy models/session, cache store, TMDb client, email.
```

Dependencies point inward. `domain/` and `recommendation/` import neither
FastAPI nor the database, which is what lets the evaluation harness run the real
ranking code with no database at all.

## Data model

| Table | Holds | Notes |
|---|---|---|
| `titles` | catalog + `embedding vector(384)` + `extra` JSONB | HNSW index (`vector_cosine_ops`), trigram indexes on names |
| `genres`, `keywords`, `people`, `credits` | normalised metadata | `credits` carries role and billing order |
| `interaction_events` | append-only log of every action | indexed by `(user_id, created_at)`; `source` marks imported ratings, one per title |
| `user_title_state` | current state per user+title | drives feed exclusion, watchlist, history |
| `taste_profiles` | dense vector + sparse features JSONB + version | version bump invalidates cached slates |
| `recommendation_impressions` | what each slate showed | offline evaluation and future engagement metrics |
| `users`, `refresh_tokens`, `password_reset_tokens`, `email_verification_tokens` | auth | every token hashed at rest; refresh tokens rotate with family + successor |

Events are the source of truth; the profile is derived and can be rebuilt after
any scoring change. That is why Undo is a `clear` event rather than a delete.
The one exception is undoing an import: its events are deleted, so that the
account is as it was before.

## Recommendation pipeline

1. **Ingest** (`application/catalog_ingest.py`) — TMDb details fetched
   concurrently in batches. Each batch is written with a fixed set of
   statements, one per table, because every statement is a round trip to the
   database. A row the database rejects sends its batch through one savepoint
   per title, so only that title fails. For every title ingest stores a
   **sparse feature snapshot** and a **384-d content vector**.
2. **Signals** (`domain/taste_signals.py`) — one policy table: weight, polarity,
   tier, resulting state, feed exclusion. Per title the latest event of the
   strongest tier wins (opinion > intent > implicit), after the last `clear`.
3. **Profile** (`recommendation/profile.py`) — sparse features accumulate
   `snapshot × weight`, clamped and normalised per family so keywords can't
   drown directors; the dense vector is the weighted mean of **positively**
   rated titles. Strong positives become explanation anchors.
4. **Candidates** (`application/recommendation_service.py`) — pgvector ANN
   (cosine, `hnsw.ef_search` raised to match the requested limit) plus a
   popularity slice; cold start is popularity-ordered. Rated titles are dropped
   afterwards, not in the query. When that leaves fewer than 120, as it can
   after an import, one more query takes the nearest titles not yet judged
   (an exact scan: the HNSW index filters after it searches).
5. **Ranking** (`recommendation/pipeline.py`, `rank_titles` =
   `candidate_channels` → `blend_scores` → `select_slate`) —
   `0.2·cosine + 0.6·overlap − 0.5·penalty + gem + 0.2·quality − 0.3·low rating + cold prior`, then MMR
   (λ=0.8), a per-genre cap of 40% of the slate, a per-director cap of 10%
   (2 in 20) and a per-collection (franchise) cap of 5% (1 in 20, 2 in 40),
   exploration slots interleaved, and score-ordered backfill under the same
   caps. All three caps live in one `_SlateQuotas` shared by MMR, exploration
   and backfill. When the catalog can't fill a slate under them, backfill
   relaxes the genre cap first, then the director cap, and the collection cap
   last: one more drama is mild repetition, another sequel the most repetitive
   card there is. The collection is TMDb's `belongs_to_collection`, stored by
   ingest as `Title.extra["collection"] = {"id", "name"}` (no schema change;
   it comes with the movie detail call). Titles without it (standalone films,
   TV, rows ingested before it existed) are never held back. Hidden gems and
   the cold prior use catalog-wide popularity / vote-count percentiles stored
   in `Title.extra["catalog_percentiles"]` by ingest and re-embed
   (`application/catalog_percentiles.py`), not raw TMDb popularity, whose
   scale drifts. Gem bonuses and percentiles are computed in
   `candidate_channels`; the caps are enforced in `select_slate`. Vectorised
   with numpy and run in a worker thread.

   Two more caps follow the person rather than the slate. **Language**: each
   original language may take the larger of 40% of the slate and its share of
   the user's positive taste, so an English-only rater keeps an English slate
   while four non-English favourites no longer collapse into one language.
   **TV**: at most 20% of the slate, or the user's share of positive TV taste
   if larger; guest slates pass `max_tv=0` (the page promises films). Both
   shares are the profile's *taste mix* (`recommendation/mix.py`), computed
   from effective signal weights when the profile is built and stored under
   `features["__taste_mix__"]` — not from the stored `lang:` / `media:`
   features, which are clamped per key and understate a dominant language.
   No language signal (cold start) means no language cap. When a slate cannot
   be filled, the language cap relaxes right after genre, and TV last.
   Reasons rotate themes: once a theme word has been named on three cards,
   later cards name another real shared theme instead.

   Three more rules look at the slate the way a person does. **Franchise
   order** (`recommendation/franchises.py`): a sequel waits until the earlier
   films of its story are seen; a franchise of more than 12 films is a loose
   series and has no order. The order needs every film of a franchise, not only
   the candidates, so `application/story_cache.py` reads it once an hour.
   **Children's films** wait too, unless the person likes a family or kids'
   film. Both only fill a slate nothing else can (`_SlateQuotas.held_back`).
   **Loved films**: when no pick stands for one of the person's most loved
   films, a card that does replaces the weakest pick (`_cover_loved_films`, up
   to a quarter of the slate, under the same caps). Exploration picks must score
   at least half the median of the main picks, not counting how well rated they
   are (`fit_scores`), and be well rated after allowing
   for few votes (`trusted_rating`); only a genre the slate lacks is labelled
   `discovery`.
6. **Explanations** (`recommendation/explanations.py`) — templates fed only by
   evidence that exists: shared director, cast, themes and tone, with the loved
   film they come from. A second film is named only for what both share, no fact
   is said twice on a card, and what is true of most films (American, English,
   the decade) is never a reason. The genre is used only when nothing better is.
   The rarest theme in the catalog is named first: `application/theme_cache.py`
   counts titles per keyword once an hour, and `recommendation/themes.py` holds
   which keywords are worth saying, the words for them, and which are places
   ("Set in Paris, like Amélie."). Both choose words only; ranking never reads them.
   Each card's answer also carries `cited`: id, name and poster of the loved
   films its `subtitle` names (at most two, in the sentence's order, empty when
   it names none). `Reason.cited` is filled from the same list as the names, the
   cache keeps only the ids, and `RecommendationService.cited_films` reads names
   and posters in one query per slate.

## Request path: `GET /recommendations/for-you`

```
auth (JWT) → profile row → cached slate? ──yes──▶ hydrate titles → respond
                              │no
                              ▼
        excluded states → candidates (ANN + popular) → franchise order → rank (thread)
                              │
                              ▼
        cache slate (keyed by profile version) → log impressions → respond
```

The cache key contains the profile version, so any rating invalidates it
without an explicit purge; the TTL only bounds memory. Impressions are written
once per computed slate, not per cache hit.

## Request path: `POST /me/ratings/import`

*You* reads the Letterboxd file in the browser (`features/letterboxd`: columns
by name, 5 MB at most), shows what it holds, and sends name, year and stars only,
oldest first, at most 2,000 rows and 200 KiB a request, one request after
another. The server (`application/ratings_import.py`):

1. takes a per-user lock, and answers 409 if the account already has an import
   or undo running; then waits for the process's one slot (503 if it stays taken)
   and commits before answering;
2. loads the catalog's names once and matches in Python (`domain/letterboxd.py`):
   name without case, accents and punctuation, the year one off at most, films
   before series. What is missing is reported, never fetched from TMDb;
3. locks the state rows of the matched titles, then reads their events, so a
   rating made meanwhile is seen. A title already judged here, or imported
   before, is left alone;
4. writes events and states with one statement each, stamped with the time of
   the import in the order of the file, and rebuilds the taste once.

`GET` says how many imported ratings there are; `DELETE` removes them all,
derives the states again from what is left, and rebuilds the taste.

## Request path: `POST /guest/search`

A visitor without an account looks for a film we didn't offer, in the field under
the films on the front page (`features/guest/searchAsYouType.ts`: one request per
300 ms pause, the one before it cancelled). On the server
(`application/guest_search.py`) it runs the same query as `/titles/search` over
our own catalog, never TMDb, and writes nothing. One short word is also read as
initials, so "LOTR" finds its films (`application/search_initials.py`). When it finds nothing, the page says
that an account can add the film. The answer is cached for five
minutes under a hash of the text (case and extra spaces ignored), and only the
ids are kept, so many different searches cannot fill the small in-process store
with film descriptions. Two run at once at most, on a gate of their own so that
typing never holds up picks. It is a POST although it only reads: see
[SECURITY.md](SECURITY.md#what-a-visitor-types).

## Request path: `GET /guest/titles/{id}`

One film for someone who was sent a link to it. It is the signed-in
`/titles/{id}` without the viewer's own state (`PublicTitleOut`, which
`TitleDetailOut` extends), so the answer is the same for everyone and Vercel's
CDN may keep it: an hour fresh, then up to a week old while a new copy is
fetched. An unknown film is a 404, kept for a minute.

## A film's link: `/titles/{id}`

The same address serves a chat, a visitor and someone signed in.

```
/titles/{id} ──▶ Vercel's CDN ──miss──▶ frontend/api/title.ts (Node, Frankfurt)
                                           │ GET /api/v1/guest/titles/{id}
                                           │ through the live site, at most 2.5 s
                                           ▼
                             the built index.html, with the film's tags
```

A chat reads a page's tags without running JavaScript, so the app cannot write
them itself. The function takes the built `index.html` and changes the title,
the description and the `og:` and `twitter:` tags; the rest is the app, to the
letter. The logic is in
`frontend/api/_titlePage.ts` (a leading `_` keeps Vercel from publishing it).

| Case | Answer | Kept by the CDN |
|---|---|---|
| The film exists | its name, story and still | 1 hour, then up to a day old while a new copy is made |
| No such film, or not an id | 404 with the app, which says so | 1 minute |
| The API sleeps, is busy or fails | the site's own card | 30 seconds |

In the browser, `TitleRoute` (`App.tsx`) then shows `SharedTitlePage` to a
visitor and `TitleDetailPage` to an account. The visitor's page has one button,
"I love this film": it puts the film in the guest draft and opens the front page,
where two more give picks. `vite` and `vite preview` don't run the function;
there the page opens with the site's own card.

## The sitemap: `/sitemap.xml`

`frontend/api/sitemap.ts`, the other function in the frontend, asks
`GET /api/v1/guest/titles` for the ids of every film with a story and writes the
front page and those films as XML. The CDN keeps both answers for a day, then up
to a week more while a new copy is made. When the API can't answer, the sitemap
is a 503 that asks to come back, never a shorter list. One file holds 50,000
addresses; the catalog has about 5,650.

`robots.txt` names the sitemap and lets a search engine read
`/api/v1/guest/titles/`. A film's page is drawn in the browser from that answer,
so with the whole API closed a search engine would see it empty.

## Cross-cutting

- **Config** — `pydantic-settings`, one `Settings` object. `APP_ENV` is
  validated against a fixed list, and production refuses to start with a weak
  secret, localhost CORS, default database credentials, or SMTP enabled with a
  non-https public URL.
- **Cache / rate limiting** — one `KeyValueStore` interface. Redis when
  configured, in-process otherwise; a Redis failure degrades to in-process for
  30 seconds rather than failing requests.
- **Security** — bcrypt in a thread pool, short-lived access tokens in memory
  that expire early when the password changes, rotating refresh cookies with
  reuse detection plus a short grace window for concurrent refreshes, two
  rate limiters (per IP *and* per account, because an IP is only as
  trustworthy as the proxy chain), security headers, strict CORS. Threat
  model and reasoning: [SECURITY.md](SECURITY.md).
- **Errors** — every failure is `{code, message, request_id}`; validation adds
  `errors[]`.
- **Observability** — request-id middleware, structured access logs, optional
  Sentry on both sides. httpx request logging is capped at WARNING because TMDb
  v3 puts the API key in the query string.

## Performance notes

| Concern | Approach |
|---|---|
| Slate latency | Cached per profile version; ranking vectorised with numpy (370 candidates: 246 ms → 22 ms) and run in a worker thread |
| Candidate generation | ANN via HNSW with `ef_search` raised so filtering doesn't silently shrink the pool |
| N+1 queries | Relationships never load implicitly (`lazy="raise"`); each query states what it needs |
| Password hashing | bcrypt in a worker thread |
| Profile recompute | Still O(interactions), but off the request path: the rating bumps `profile.version` so the next slate is rebuilt, and the profile itself is rebuilt after the response. A rating costs ~18 ms at any history, against 558 ms inline at 2,000 ratings |
| Free-tier Redis | Optional by design: one process uses an in-process store |
| Cache invalidation | Each user's slate keys are tracked in a Redis set and deleted by name. Deleting by prefix means SCAN, which walks the whole keyspace — measured 449 ms at 100k keys, on a path that runs for every rating |
| Already-seen titles | Over-fetched from the ANN query rather than excluded in SQL: ranking filters them anyway, and a 2,000-id `NOT IN` cost 210 ms against 98 ms for a larger pool |
| Connection pool | Explicit size/overflow/recycle; `pool_timeout` is 5s so exhaustion fails fast instead of queueing |

## Frontend

- React 19 + TypeScript, Vite, React Router. A first visit downloads the front page
  and the account forms; every other page loads when it is opened.
- **The front page is the films** (`pages/LandingPage`, `features/onboarding/Deck`):
  tap three, get picks at `/picks` without an account. The answers stay in the
  browser (`features/guest/guestDraft`) and go into the account at sign-up.
- **One pick is one stage** (`components/Stage`): the loved film its reason names
  in black and white, a yellow line, the new film's still in colour
  (`components/Cut`), and the reason under them (`components/Reason`). The film's
  own page, opened from the pick, is the same stage.
- **A reason brings its own pictures.** The API sends at most two sentences
  (`subtitle`, `app/recommendation/subtitles.py`) and the loved films they name
  with their posters (`cited`), and the card draws those. A reason can be worded
  freely: nothing in the app reads the sentence. The picks shipped with the app
  carry the same (`cited` ids into `films`, `features/guest/starterPicks.json`).
  Only *You* asks for the liked history (`features/for-you/useLovedFilms`), for
  the strip of films at its top.
- **Where to watch** is one request for a whole row of picks (`GET /where-to-watch`),
  for the country the browser's time zone and languages suggest
  (`features/watch/region`). When they don't settle it, the page asks. A failed
  lookup is shown as unknown, never as "on no service", and so is an empty answer
  for the few countries the source barely covers (`isThinlyCovered`).
- Styles are plain CSS, one file per area under `src/styles`, with every colour
  and size a token in `tokens.css` for dark (the default), light and high contrast.
  What each is for, and the rules for a new screen: [DESIGN.md](../DESIGN.md).
- `AuthContext` keeps the access token in memory only; session restore and 401
  retries share one single-flight refresh, so two tabs can't trip reuse detection.
- The rating scale is defined once (`features/taste/ratingScale.ts`). Wherever
  someone rates a film they have seen (onboarding, *Seen it* on a pick or on the
  film's page) it is four steps: Didn't like it (`rate_1`), It was ok
  (`mid`), Really liked it (`rate_3`), Loved it (`rate_4`). `rate_2` ("Liked
  it") and `haven't_seen` remain valid events with their own labels, which the
  undo toast and History use, so older ratings keep their meaning.
- What the app has learned is on the *You* page (`/account`). It claims only what
  at least two rated films share (`app/recommendation/recurring.py`) and leaves
  out what is true of most films, such as being in English.
- Accessibility: [A11Y.md](A11Y.md).

## Testing and CI

Unit tests (pure logic, no I/O) → integration tests (real Postgres, schema built
by Alembic, fail rather than skip when the database is missing) → Playwright e2e
with axe. CI additionally builds the image and boots the container. See
[TESTING.md](TESTING.md).
