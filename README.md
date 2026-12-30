# CineTaste

Tap three films you love and get picks for tonight, **each with its reason**, in
words you can check.

> Because you loved La La Land.
> Same director, Damien Chazelle.

When a reason names one of your films, you see it too: that film in black and
white, a yellow line, and the new one in colour.

Live at **https://cinetaste-rho.vercel.app**. No account needed to try it.

Not a TMDb browser with a search box: a taste profile that updates on every
rating, ranks a catalog against it, keeps the picks varied, and says why.

![A pick: La La Land in black and white, a yellow line, and tonight's film, Whiplash, in colour. Below them the reason, where to watch it and three buttons](docs/screenshots/02-picks.png)

---

## Contents

- [What it does](#what-it-does) · [How the recommender works](#how-the-recommender-works)
- [Does it actually work?](#does-it-actually-work) · [Screenshots](#screenshots)
- [Run it locally](#run-it-locally) · [Architecture](#architecture) · [API](#api)
- [Testing](#testing) · [Design decisions](#design-decisions) · [Limitations](#limitations-and-whats-next)

## What it does

| | |
|---|---|
| **Picks before an account** | The front page is a set of films to tap. Three are enough for a first evening's picks, and they come with you if you sign up. A film that isn't among them can be searched for and tapped the same way. |
| **Low-friction onboarding** | With an account, rate six films you've seen on a four-step scale (Didn't like it · It was ok · Really liked it · Loved it). A poster you leave alone counts as "haven't seen it" and costs nothing. |
| **A taste profile, not a genre checkbox** | Every rating moves weights over genres, keywords, directors, writers, cast, tone, decade, language and country. |
| **Explained recommendations** | Every pick says why in at most two short sentences built from real evidence: a shared director, a shared theme, a mood you keep liking. Nothing that is true of most films, nothing said twice, and nothing that gives an ending away. |
| **Sensible picks** | A sequel waits until you have seen the films before it, children's films wait until you like one, and each of your most loved films gets a pick of its own where the catalog has a match. |
| **Discovery on purpose** | Diversity control, per-genre, per-director and per-franchise caps, language and TV caps sized to your own mix, exploration slots and hidden gems (well-rated titles less known than most of the catalog). |
| **You can inspect and undo it** | *You* shows what the app has worked out (only what at least two films support), History lists every action, Undo reverses one, and your taste downloads as a file. |
| **Where to watch** | Every pick says which service has it in your country, with or without an account (TMDB/JustWatch). |

## How the recommender works

```
rating ──▶ interaction_events (append-only)
             │
             ▼
   effective signal per title          latest opinion wins, time-decayed
             │
             ▼
   taste profile   ├── sparse features {"person:director:denis villeneuve": 2.1, "tone:tense": 1.4}
                   └── content vector  (384-d, pgvector)
             │
             ▼
   candidates      pgvector ANN (HNSW, cosine) + a popular slice   ~370 titles
             │
             ▼
   score = 0.2·cosine + 0.6·feature overlap − 0.5·penalty + hidden-gem + cold-start prior
             │
             ▼
   MMR (λ=0.8) ──▶ caps: genre 40%, director 10%, franchise 5% ──▶ loved films covered ──▶ exploration slots ──▶ reasons
```

**Two representations, on purpose.** The sparse feature map is interpretable, so
explanations cite actual evidence. The dense vector makes nearest-neighbour
retrieval and diversity cheap in the database.

**The vector is a hashed content vector, not a learned embedding.** Each feature
string (`kw:heist`, `person:director:...`, meaningful synopsis words) is hashed
into one of 384 dimensions with a ±1 sign — the hashing trick. It needs no model
or vocabulary to maintain, and it can be swapped for a learned text embedding of
the same size without a schema change (`app/scripts/reembed_catalog.py`).
Popularity and ratings are deliberately *not* in it: they are ranking priors, not
content, and including them made titles "similar" because they scored alike.

**One rule for signals.** `backend/app/domain/taste_signals.py` is the single
source of truth: each event type has a weight, a polarity and a tier
(opinion > intent > implicit). Per title, the latest event of the strongest tier
wins — so like → dislike is a dislike, and "watched" after a 5-star rating
doesn't erase the rating. Older signals decay with a configurable half-life.

## Does it actually work?

Measured, not asserted: `python -m app.scripts.evaluate_recommender` replays
held-out ratings through the production ranking code and compares it with
baselines. Full method, all metrics and caveats in
[docs/EVALUATION.md](docs/EVALUATION.md).

**On real ratings with real metadata** (MovieLens ratings joined to TMDb
details, 581 users, production-sized 4,500-title catalog, slate of 20):

| strategy | recall@20 | hit rate@20 | novelty | catalog coverage |
|---|---|---|---|---|
| random | 0.003 | 0.053 | 0.508 | 0.918 |
| most popular on TMDb | 0.035 | 0.275 | 0.003 | 0.013 |
| most rated by MovieLens users | **0.093** | 0.444 | 0.064 | 0.034 |
| **production** (quality prior 0.2, since Dec 30) | 0.079 | **0.482** | **0.197** | **0.242** |
| production with the quality prior at 0.05 (Nov 22 to Dec 29) | 0.066 | 0.436 | 0.305 | 0.296 |
| production before the quality prior (Nov 21) | 0.052 | 0.377 | 0.390 | 0.328 |
| production + popularity prior (opt-in, off) | 0.077 | 0.482 | 0.100 | 0.211 |

The popularity-prior row was measured with the previous `sparse_negative` (0.12). The
first two production rows are from December, on newer TMDb data; the others are from
November, so compare across the two groups with care.

The honest headline: **with directors, cast, keywords and synopses, the
recommender finds about twice what the popularity it can see does, but "what this
population rated most" still finds more held-out favourites** — by
recommending the charts (a third of the novelty, a seventh of the coverage).
Offline recall rewards re-finding what people would have found anyway, so
every lever that favours famous films raises it; the ones that ship are the
ones that keep discovery.

What the evaluation changed or found:

- On MovieLens' own sparse metadata (September), the hashed content vector was
  the weakest signal, so weight moved to the interpretable features — confirmed
  with real metadata in November.
- "Hidden gem" labels went to famous films (TMDb's popularity scale shrank
  under the rule's thresholds: Pulp Fiction, Forrest Gump), and half of all
  slates held 3+ films by one director. Gems now use catalog percentiles and
  slates cap directors (2 in 20) and franchises (1 in 20): both launch checks
  pass, at a measured 25% of offline recall — half of it the old gem rule
  having doubled as a quality prior. An explicit quality prior (0.05, Nov 22)
  bought a third of it back (+21% recall) for a sixth of the novelty. It is 0.2
  since Dec 30, when the catalog took in the most-voted films: better-known picks
  are the price.
  Details in [docs/EVALUATION.md](docs/EVALUATION.md).
- On a synthetic benchmark where taste is learnable from metadata, the same
  ranker finds 3–4× more held-out favourites than random or popular.

## Screenshots

| Front page | Rating films |
|---|---|
| ![The front page: a still, "What are we watching tonight?" across it, and films to tap](docs/screenshots/01-front-page.png) | ![Rating films you've seen on a four-step scale; an answered film turns black and white](docs/screenshots/03-rating.png) |

| A film | Your taste |
|---|---|
| ![A film's page, opened from a pick and still showing why: "In Korean, like Parasite."](docs/screenshots/04-film.png) | ![What the app has worked out about your taste: the longer the line, the more it counts](docs/screenshots/05-taste.png) |

<img src="docs/screenshots/06-phone.png" width="260" alt="A pick on a phone: both films, the reason, where to watch it and the buttons without scrolling">

Captured from a running stack by `frontend/scripts/capture-screenshots.mjs`
(it chooses films as a guest, registers and rates through the real API).

## Run it locally

**Prerequisites:** Docker Desktop, Node 20+, and a free
[TMDb API key](https://www.themoviedb.org/settings/api) for real data.

```bash
cp .env.example .env          # set JWT_SECRET (32+ chars) and TMDB_API_KEY
docker compose up --build     # API + Postgres/pgvector (+ Redis) — migrations run on start
```

Fill the catalog (either one):

```bash
# Real TMDb data: curated onboarding deck + ~800 popular and most-voted titles
docker compose exec api python -m app.scripts.ingest_catalog --pages 10

# Or, with no API key, a small synthetic catalog
docker compose exec api python -m app.scripts.seed_demo_catalog
```

Start the SPA:

```bash
cd frontend && npm install && npm run dev     # http://localhost:5173
```

- API http://localhost:8000 · docs http://localhost:8000/docs
- Health `/api/v1/health` · readiness `/api/v1/ready`
- Tap three films → your picks → create an account

Deployment (Render + Vercel, free tiers): [docs/DEPLOY.md](docs/DEPLOY.md).

## Architecture

```
backend/app
├── api/            FastAPI routes + Pydantic schemas (HTTP only)
├── application/    use cases: auth, taste, recommendations, ingest, watch providers
├── domain/         taste signal policy + errors (no framework, no I/O)
├── recommendation/ features, content vectors, profile, ranking, explanations, evaluation
└── infrastructure/ SQLAlchemy models, cache store, TMDb client, email
```

Dependencies point inward: routes call use cases, use cases call the domain and
infrastructure, and the domain and ranking layers import neither the database nor
FastAPI — which is why the evaluation harness can run the real ranking code
without a database.

**Stack:** Python 3.13, FastAPI, SQLAlchemy 2 (async), Alembic, PostgreSQL +
pgvector (HNSW), optional Redis, React 19 + TypeScript + Vite, Playwright, Docker,
GitHub Actions.

**Cache and rate limiting** go through one small store interface: Redis when
`REDIS_URL` is set, otherwise an in-process store. A Redis outage degrades to
in-process for 30 seconds instead of failing requests, so the free tier runs
without Redis at all.

## API

35 endpoints under `/api/v1`. Access tokens are short-lived JWTs held in memory;
the rotating refresh token lives in an httpOnly cookie scoped to `/auth`.
The threat model and the controls behind these routes are written up in
[docs/SECURITY.md](docs/SECURITY.md); what to do when something breaks is in
[docs/RUNBOOK.md](docs/RUNBOOK.md).

| Method | Path | Purpose |
|---|---|---|
| GET | `/health` · `/ready` | Liveness; readiness (database required, cache reported) |
| POST | `/auth/register` · `/auth/confirm-registration` · `/auth/login` | Create an account (verify-first when switched on) or a session |
| POST | `/auth/refresh` · `/auth/logout` | Rotate / end a session |
| POST | `/auth/forgot-password` · `/auth/reset-password` | One-time reset tokens |
| POST | `/auth/verify-email` · `/auth/resend-verification` | One-time email-ownership tokens |
| GET | `/me` · `/me/taste` · `/me/history` | Account, learned taste, activity (keyset paginated) |
| GET/POST/DELETE | `/me/taste/export` · `/me/taste/import` | Portable taste snapshot |
| GET/POST/DELETE | `/me/ratings/import` | Ratings from Letterboxd: how many, add them, take them back |
| DELETE | `/me` | Delete the account and its data |
| GET/POST | `/guest/cards` · `/guest/recommendations` | Films to tap and picks without an account; nothing is stored |
| POST | `/guest/search` | Find a title in our catalog without an account; what is typed is not kept |
| GET | `/guest/titles` | Ids of every film with a story, for `/sitemap.xml` |
| GET | `/guest/titles/{id}` | One film, for whoever was sent a link to it; the same answer for everyone |
| GET/POST | `/onboarding/cards` · `/onboarding/complete` | Cold-start deck and gate |
| GET | `/recommendations/for-you` | Ranked slate with reasons, each also worded as a film subtitle |
| GET | `/titles/search` · `/titles/{id}` · `/titles/{id}/similar` | Catalog (fuzzy search via pg_trgm) |
| GET | `/titles/external-search` | TMDb movies & TV for titles the catalog lacks (needs `TMDB_API_KEY`) |
| POST | `/titles/import` | Add a TMDb title to the catalog so it can be rated (30 per user per hour) |
| GET | `/where-to-watch` | Where up to 20 titles can be watched in one country; public |
| GET | `/titles/{id}/where-to-watch` | Every service that has one title, by country |
| POST | `/titles/{id}/interactions` | Record a rating / save / undo; six ratings (two positive) also complete onboarding |
| GET | `/watchlist` · `/catalog/status` | Saved titles; catalog readiness |

Errors share one shape: `{code, message, request_id}` (validation adds `errors[]`).

## Testing

```bash
cd backend && pytest -m "not integration"   # 703 unit tests
docker compose up -d db                      # integration needs Postgres
INTEGRATION_REQUIRED=1 pytest -m integration # 167 API + DB tests, run the migrations
cd frontend && npm run lint && npm run typecheck
cd frontend && npm test                     # 308 unit tests (vitest)
cd frontend && npx playwright test           # 160 e2e + axe accessibility tests
```

Integration tests build the schema with `alembic upgrade head` (migrations are
part of what's tested) and fail rather than skip when the database is missing —
they used to skip silently and hide real failures. CI runs them twice: with and
without Redis, since production runs without.

## Design decisions

**Why not collaborative filtering?** It needs many users before it says anything,
and it can't explain itself. Content-based ranking works for user number one and
every reason it gives can be traced to a feature.

**Why two representations instead of one?** Sparse features explain; a dense
vector retrieves cheaply in the database. Which one should dominate the score
was settled by measurement, not taste: on synthetic data the vector looked
stronger (recall@20 0.163 vs 0.125), but on real MovieLens ratings the features
won clearly (0.036 vs 0.015). The score now weights features 0.6 and the vector
0.2 — the benchmark that flattered the vector was the one generated from the
same features.

**Why cap a genre at 40% of the slate?** Uncapped, a 20-card slate held barely
more than one distinct genre. The cap costs measurable recall; that trade is
made deliberately and written down rather than tuned by feel.

**Why is `rank_titles` a pure function?** It takes title-like objects and returns
ids, so unit tests, the API and the evaluation harness all exercise the same
code. Offline metrics measure what production serves.

**Why an event log plus a derived profile?** Events are append-only, so Undo is
a `clear` event rather than a destructive edit, the profile can be rebuilt after
any scoring change, and offline evaluation can replay history.

More: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) ·
[docs/DECISIONS.md](docs/DECISIONS.md) · [docs/TASTE_SIGNALS.md](docs/TASTE_SIGNALS.md)

## Limitations and what's next

- **The content vector is hashed, not learned.** It cannot tell that "heist" and
  "robbery" are related. A sentence-transformer embedding of the same dimension
  would drop in behind `build_title_signals`.
- **No collaborative signal.** With enough users, "people who liked X also liked
  Y" would complement content-based ranking, especially for cold titles.
- **Offline metrics only measure re-finding what a user already rated.** They say
  nothing about a pleasant surprise. `recommendation_impressions` logs what was
  shown so that engagement can be measured once there is real traffic.
- **Profile recompute is O(interactions)** per rating: fine for thousands of
  interactions per user, but an incremental update is the next step.
- **Free-tier hosting sleeps.** The API cold-starts after idle; the first request
  can take ~30 seconds. A guest's first films and picks come from a copy meanwhile.

## License

MIT — see [LICENSE](LICENSE).
