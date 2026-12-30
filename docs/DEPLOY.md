# Deploy guide — CineTaste production

Goal: host a **public beta** that is secure enough for real users, without overbuilding ops.

Recommended split (matches constitution):

| Piece | Host |
|-------|------|
| Frontend (React SPA) | **Vercel** |
| API (FastAPI) | **Render** or **Railway** |
| Postgres + pgvector | Managed DB on same host |
| Redis | Managed Redis on same host |

---

## Prerequisites

1. GitHub repo: `FlorentLatifi/cinetaste` (done)
2. Strong secrets generated locally:

```powershell
python -c "import secrets; print(secrets.token_urlsafe(48))"
```

3. Optional but recommended for real catalog: [TMDb API key](https://www.themoviedb.org/settings/api)

---

## 1. Backend on Render (blueprint)

**Production:** `render.yaml` → service `cinetaste-api-eu` in Frankfurt, next to the Neon database (see `DATABASE_URL`). Keep the two in one region: a slate makes dozens of round trips, and across the Atlantic each costs ~150 ms  
**Staging:** `render.staging.yaml` → services `*-staging` (see §9d)

1. Open [Render](https://render.com) → **New** → **Blueprint**
2. Connect `FlorentLatifi/cinetaste`
3. Apply `render.yaml` for production (or `render.staging.yaml` for staging)
4. Set secrets in the dashboard:
   - `CORS_ORIGINS` = your Vercel URL (live: `https://cinetaste-rho.vercel.app`; keep `render.yaml` in sync, a blueprint sync overwrites dashboard edits)
   - `TMDB_API_KEY` (optional at first)
   - Confirm `JWT_SECRET` was generated
5. After first deploy, open a shell / connect to Postgres and ensure:

```sql
CREATE EXTENSION IF NOT EXISTS vector;
```

Migrations run automatically at start (`entrypoint.sh` → `app.scripts.serve` → `alembic upgrade head`), including the **HNSW** index on `titles.embedding` for ANN candidate generation.

After a large catalog ingest, optional (usually automatic on first queries):

```sql
-- Verify index exists
SELECT indexname FROM pg_indexes WHERE tablename = 'titles' AND indexname LIKE '%embedding%';
```

6. Liveness: `https://<api-host>/api/v1/health` (process up)  
7. Readiness: `https://<app-host>/api/v1/ready` — returns **503** if the database is down. For people and the Uptime workflow. Point platform health checks at `/health`: a probe on `/ready` takes the whole API out when the database hiccups, and keeps a scale-to-zero database awake  

### Where to watch

| Item | Notes |
|------|--------|
| Endpoint | `GET /titles/{id}/where-to-watch?region=US` |
| Source | TMDb watch providers (JustWatch-sourced); SPA shows Stream / Free / Rent / Buy |
| Config | `TMDB_API_KEY` required for live data; `WATCH_PROVIDER_REGION` default country |
| Cache | Redis key `watch_providers:{movie\|tv}:{tmdb_id}:{region}` (default TTL 12h) |
| Failure mode | Empty `available=false` if key missing or TMDb down — title detail still loads |
| Attribution | UI shows “Streaming data by JustWatch via TMDb” |

### Resilience notes (production)

| Concern | Behavior |
|---------|----------|
| Redis down | `/recommendations/for-you` still computes (no cache). Auth routes **fail closed** (503) if rate limiter cannot reach Redis. |
| Taste onboarding | Reactions validated first; profile recomputed **once** after all events. |
| Proxy headers | Set `FORWARDED_ALLOW_IPS` to your LB/proxy IPs (not `*` in hostile networks). |

### Observability (Sentry)

Optional but recommended for public beta.

| Surface | Env var | Notes |
|---------|---------|--------|
| API | `SENTRY_DSN` | Leave empty to disable. `sentry-sdk` no-ops without DSN. |
| API | `SENTRY_TRACES_SAMPLE_RATE` | Default `0.1` (10% of requests) |
| API | `SENTRY_RELEASE` | Optional git SHA / version tag |
| SPA (Vercel) | `VITE_SENTRY_DSN` | Build-time; baked into the bundle |
| SPA | `VITE_SENTRY_TRACES_SAMPLE_RATE` | Default `0.1` |

Request logs already emit `method path status duration_ms request_id` — pair with Render log drains or a metrics scraper for basic RED signals when Sentry is off.

### Account lifecycle

| Feature | Endpoint | Notes |
|---------|----------|--------|
| Forgot password | `POST /auth/forgot-password` | Generic success (no email enumeration). Requires SMTP outside local/test — see below. |
| Reset password | `POST /auth/reset-password` | One-time token; revokes all sessions. |
| Delete account | `DELETE /me` | Requires password + confirm `DELETE`; cascades taste/interactions via FKs. |
| Refresh reuse | `POST /auth/refresh` | Reusing a rotated refresh token revokes the **whole family** (`refresh_reuse`), except within `REFRESH_REUSE_GRACE_SECONDS` of the rotation, where a sibling token is issued instead (two tabs refreshing at once). |

Set `PUBLIC_APP_URL` to your SPA origin so reset links are correct.

**An email provider is required for password reset outside local/test.**

- **Brevo (use this on Render's free plan).** Render's free instances block
  outbound SMTP ports, so SMTP fails there with a timeout. Brevo sends over
  HTTPS, is free for 300 mails a day, and needs no domain: sign up, verify the
  sender address under *Senders*, create a key under *SMTP & API → API Keys*,
  then set `BREVO_API_KEY` and `EMAIL_FROM` (e.g. `CineTaste <you@gmail.com>`,
  the verified address) on the API.
- **SMTP** (paid hosts, or anywhere port 587 is open): `SMTP_HOST`,
  `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`, `SMTP_FROM`, `SMTP_USE_TLS`.

When both are set, Brevo is used. A failed send logs
`email_send_failed provider=… reason=…` with the provider's answer.

**Brevo only accepts API calls from authorised IPs** (*Security → Authorised
IPs*), and Render's outbound IPs depend on the region. Every send from a new
region fails with `401 … unrecognised IP address` until that region's ranges are
added; *Forgot password* then answers "Could not send reset email". Copy the
ranges from the service's *Connect → Outbound* menu. For `cinetaste-api-eu`
(Frankfurt) they are `74.220.51.0/24` and `74.220.59.0/24`. Add ranges, not the
single IP in the error: the ranges are shared, and the address inside them can
change. Keep the IP check on; it makes a leaked key useless anywhere else.

Without a provider, `POST /auth/forgot-password` returns **503** in staging and
production rather than pretending to send. Reset tokens are never written to
logs and never returned in the response; only `APP_ENV=local`/`test` get a
`dev_reset_token` back so you can test without a mail server. Production also
refuses to start if email is on while `PUBLIC_APP_URL` is not a public https URL,
because that is where reset links point.

### Requiring a confirmed email

Off by default. With it on, a new account can do nothing but confirm its
address, so nobody can use an email they don't own. Production refuses to start
with it on and no email provider, because then nobody could ever confirm.

1. Set up email (see above: Brevo on Render's free plan) and `PUBLIC_APP_URL`.
2. Check that "Forgot password" delivers a mail.
3. Only then set `REQUIRE_EMAIL_VERIFICATION=true` on the API and redeploy.

With it on, sign-up is **verify-first**: `POST /auth/register` answers `202`
and writes a `pending_registrations` row, not a user. The account is created by
`POST /auth/confirm-registration` (the SPA's `/confirm-registration` page), which
needs the mailed token **and** the password chosen at sign-up. So:

- typing someone else's address creates nothing and takes nothing;
- if that person clicks the link, they cannot finish an account whose password
  an impostor chose, and the impostor never sees the link;
- an address that already has an account gets the same `202`, and its owner a
  "you already have an account" mail — the response never reveals who is
  registered;
- signing up again replaces the earlier link; links expire after
  `EMAIL_VERIFICATION_TTL_HOURS` (48) and stale rows are swept on the next
  sign-up.

Accounts created before the switch keep the older gate: "Check your inbox"
until confirmed, with `/account` reachable to delete a mistyped address. A
password reset also confirms an address, since it proves the same thing.

### Guest mode

The front page lets anyone tap three films and get picks (`/picks`) without an
account, via the public `GET /guest/cards` and `POST /guest/recommendations`.
Nothing is written server-side. Both share a lower rate-limit bucket
(`RATE_LIMIT_GUEST_REQUESTS`, default 30/min per IP), the unfiltered deck is
cached for 10 minutes, and a slate is capped at 30 titles. `POST /guest/search`
finds a title in the catalog, on a counter of its own
(`RATE_LIMIT_GUEST_SEARCH_REQUESTS`, default 60/min per IP).
`GET /guest/titles/{id}` returns one film for a shared link, also on its own
counter (`RATE_LIMIT_GUEST_TITLE_REQUESTS`, default 120/min per IP); its
`Cache-Control` lets Vercel's CDN answer repeats. `/try`, the old
address, redirects to the front page.

### Auth cookies (SPA)

| Item | Value |
|------|--------|
| Refresh token | **httpOnly** cookie `ct_refresh` (not in JSON / not localStorage) |
| Access token | Short-lived JWT in SPA memory only |
| Cookie path | `{API_PREFIX}/auth` |
| Production | `Secure; SameSite=Lax` — the SPA proxies `/api/*` to the API through its own domain, so the cookie is **first-party** |
| Local | `SameSite=Lax` (Vite proxies `/api` to the backend) |
| Cross-site fallback | `COOKIE_SAMESITE=none` only if the browser calls the API host directly |
| CORS | `allow_credentials=true` + explicit `CORS_ORIGINS` (never `*`) |

Frontend must call the API with `credentials: "include"`.

> **Why the proxy matters.** Pointing the SPA straight at
> Three things depend on this one setting: the refresh cookie stays
> first-party, the CSP can keep `connect-src 'self'`, and CORS stays a
> single explicit origin. Setting it to
> `https://your-api.onrender.com` makes `ct_refresh` a third-party cookie.
> Safari (and Firefox, partitioned) blocks those, so session restore fails and
> users are logged out on every reload. `frontend/vercel.json` rewrites
> `/api/:path*` to the API host — set `VITE_API_BASE_URL=/api/v1` and update the
> rewrite destination to your Render URL.

### Database URL note

SQLAlchemy expects async URLs:

```
postgresql+asyncpg://...
```

If the host injects `postgresql://...`, add a small transform or set:

```
DATABASE_URL=postgresql+asyncpg://user:pass@host:5432/db
```

(Render sometimes provides `postgres://` — convert scheme to `postgresql+asyncpg`.)

---

## 2. Frontend on Vercel

1. Import the GitHub repo in Vercel
2. **Root directory:** `frontend`
3. Framework: Vite
4. Build: `npm run build` · Output: `dist`
5. Environment variable — keep it same-origin so the refresh cookie stays
   first-party (see the cookie note above):

```
VITE_API_BASE_URL=/api/v1
```

   and point the rewrite in `frontend/vercel.json` at your API host.

   Optional, also in Vercel → Settings → Environment Variables:

```
VITE_CONTACT_EMAIL=you@example.com   # shown on /privacy and /terms
VITE_SENTRY_DSN=…                    # frontend error tracking
```

   Then the origin secret, which lets the API tell requests from Vercel apart
   from direct ones. Generate it on your own machine and paste it only into the
   two dashboards:

```bash
openssl rand -hex 32
```

   Vercel → Settings → Environment Variables → `ORIGIN_SECRET`, for
   **Production and Preview**. A `routes` rule in `frontend/vercel.json` adds it
   to every `/api/` request as `x-origin-secret`. It must never start with
   `VITE_`, which would publish it in the JavaScript bundle. A changed value
   takes effect with the next deployment.

   Without it for Preview, every preview gets `403 direct_access_refused` from
   the API (seen and fixed 2026-12-25). With it, a preview uses the production
   API and database: an account or rating made there is real.

   `VITE_SITE_URL` (absolute site URL for link previews) is committed in
   `frontend/.env.production`; change it there if the domain changes.

6. Deploy → copy the production URL into API `CORS_ORIGINS`
7. Redeploy API if CORS changed
8. Confirm browser login sets `ct_refresh` cookie on the **API** host (Application → Cookies)

`frontend/vercel.json` enables SPA fallback + basic security headers.

It also sends `/titles/:id` to a Vercel Function, `frontend/api/title.ts`, which
puts the film's own preview card in the page
([ARCHITECTURE.md](ARCHITECTURE.md#a-films-link-titlesid)). There is nothing to
set up: Vercel builds it with the site, `includeFiles` gives it the built
`index.html`, and it finds the live site by `VERCEL_PROJECT_PRODUCTION_URL`,
which Vercel sets itself (Settings → Environment Variables → *Automatically
expose System Environment Variables*, on by default). Without that variable the
page works and every film gets the site's own card.

`/sitemap.xml` is a second function, `frontend/api/sitemap.ts`. It asks the live
site, so on a preview it lists what production has. When a release adds an API
route, Vercel can be live minutes before Render: until then it answers 503.
`robots.txt` holds the site's full address; change it there too if the domain
changes.

`frontend/public/google321fe1f7696c931b.html` proves to Google Search Console
that the site is ours. It is public by design, and Google checks it again from
time to time, so deleting it ends the access. A new domain needs its own file.

---

## 3. Railway alternative (API)

1. New project from GitHub
2. Add **Postgres** (install pgvector extension) + **Redis**
3. Deploy Docker service from `/backend`
4. Set env vars from `.env.production.example`
5. Map `PORT` automatically (entrypoint respects `$PORT`)

---

## 3b. Settings that matter in production

| Variable | Set it to | Why |
|---|---|---|
| `APP_ENV` | `production` | Validated against a fixed list; anything else (a typo, `prod-eu`) used to silently disable production safety checks |
| `REDIS_URL` | empty on free tier | Cache and rate limits fall back to an in-process store; with one worker that is equivalent |
| `RATE_LIMIT_ENABLED` | `true` | No longer needs Redis. Leaving it off means no brute-force protection on login |
| `TRUSTED_PROXY_HOPS` | `4` behind Vercel → Render | Which `X-Forwarded-For` entry, counted from the right, is the visitor. A fallback: with `ORIGIN_SECRET` set, the visitor comes from Vercel's `X-Vercel-Forwarded-For`. The access log's `forwarded=` is the number to use |
| `ORIGIN_SECRET` | the same value as in Vercel | Requests sent straight to the API host get a 403; only `/health` is open to them. Production does not start without it. Accepts two comma-separated values while one replaces the other ([RUNBOOK §6](RUNBOOK.md#6-a-secret-leaked)) |
| `COOKIE_SAMESITE` | `lax` with the same-origin proxy | `none` only when the browser calls the API cross-site |
| `PUBLIC_APP_URL` | your SPA origin (https) | Password-reset links point here |
| `TASTE_HALF_LIFE_DAYS` | `365` (0 disables) | How fast old ratings fade |
| `WEB_CONCURRENCY` | `1` on free tiers | Each worker keeps its own in-process cache |

After any change to embeddings or feature weights, re-embed the catalog:

```bash
python -m app.scripts.reembed_catalog        # only stale rows
python -m app.scripts.reembed_catalog --force
```

**Catalog percentiles (one-off, right after deploying them).** "Hidden gem"
and the cold-start prior read where a title sits in the whole catalog,
`Title.extra["catalog_percentiles"]`, which every ingest and re-embed now
recomputes at the end. Rows stored before that have none, and ranking then
falls back to percentiles *within the candidate pool* — a weaker rule, since
the pool is the user's nearest neighbours plus the popular head. Fill them
once, without waiting for the monthly catalog run: Actions → Catalog →
`seed-only` (the 62-title onboarding deck, then the refresh), or from a shell:

```bash
python -m app.scripts.reembed_catalog --percentiles-only   # one SQL statement, no TMDb
```

**Franchise cap backfill (one-off).** Ranking allows one title per TMDb
collection per 20 cards, read from `Title.extra["collection"]`, which ingest
stores from the movie detail call. Rows ingested before that only gain it when
re-fetched; until then they are simply not capped. The next ordinary ingest run
(including the scheduled one) refreshes the mainstream titles, which hold most
franchises. To re-fetch the discovery-only titles too, run the catalog workflow
with `refresh_existing: true`, or from a shell with the same discovery options as
the original fill:

```bash
python -m app.scripts.ingest_catalog --refresh-existing
```

This costs about as many TMDb requests as a first fill (~5,900). It
re-fetches what this run's discover lists return, so a title that has since left
every list keeps no collection until it reappears. Re-embedding never removes the
field.

## 4. Production env checklist

| Variable | Required | Notes |
|----------|----------|--------|
| `APP_ENV=production` | Yes | Enables safety validators |
| `APP_DEBUG=false` | Yes | Hides stack traces / OpenAPI |
| `JWT_SECRET` | Yes | ≥48 chars, unique |
| `CORS_ORIGINS` | Yes | Exact frontend origin(s) |
| `DATABASE_URL` | Yes | asyncpg URL |
| `REDIS_URL` | Yes | Rate limit + slate cache |
| `TMDB_API_KEY` | Recommended | Real catalog |
| `RATE_LIMIT_*` | Optional | Defaults are sane |

Startup **fails closed** if production secrets look like local defaults.

---

## 5. Post-deploy product steps

Fill the catalog with the **Catalog** workflow (`.github/workflows/catalog.yml`).
Render's free plan has no shell, and running the ingest from a laptop against
the external database URL is slow and dies when the machine sleeps.

1. GitHub → Settings → Secrets and variables → Actions → **Secrets**:
   - `DATABASE_URL` = the same connection string the API uses (Neon → Connect)
   - `TMDB_API_KEY`
2. Actions → **Catalog** → Run workflow. `seed-only` fills the 62-title onboarding
   deck; `plan` counts what `popular` would fetch (TMDb discover only, writes
   nothing); `popular` fills the catalog (see below).
3. It then refreshes monthly on its own. Re-running is always safe (upserts).

### Catalog size and discovery passes

`popular` runs these discover passes in priority order, so a run cut short keeps
the most valuable titles:

| Pass | Default | Query |
|------|---------|-------|
| Mainstream (`pages`) | 10 pages × popularity, vote count × movie, TV | 100+ votes |
| Most-voted movies (`most_voted_pages`) | 100 pages = 2,000 | `vote_count.desc`, whatever the rating |
| Movies from the region (CLI only: `--region-pages`) | 6 language codes × up to 10 pages | original language `sq mk sr bs sh tr`, most-voted first, 10+ votes (`sh` is TMDb's old code for Serbo-Croatian) |
| Top-rated movies (`rated_pages`) | 30 pages = 600 | `vote_average.desc`, 250+ votes |
| Top-rated per language (`languages`, `language_pages`) | 12 languages × 6 pages | original language `ko ja fr es it de hi pt zh da sv fa`, 150+ votes |
| Top-rated per decade (`decades`, `decade_pages`) | 1940s–2020s × 10 pages | release date within the decade, 200+ votes |
| Top-rated TV (`tv_pages`) | 8 pages overall + 2 pages per language | 200+ / 100+ votes |

Pages hold 20 titles. Every depth input takes `0` to switch that pass off;
`languages` and `decades` take `none`. Leave an input empty to use the default.

**Default run size (counted against live TMDb on 2026-12-30, re-check with `plan`):**
4,661 movies and 706 TV shows after overlap, 5,367 titles in all. Without the
most-voted and region passes it was 3,401.

**TMDb requests, first run:** up to 424 discover pages + 2 genre lists + about one detail
request per unique title (plus the 62-title onboarding deck fetched first), so
roughly 5,900. A re-run costs roughly 1,100: the same discover pages, the
deck, and the mainstream titles, which are refreshed. Titles found only by a
discovery pass are **not** fetched again once stored, so an interrupted run resumes
where it stopped. Set `refresh_existing` to re-fetch everything (also how existing
titles gain fields that ingest learns to store, such as the TMDb collection used
by the franchise cap; see *Franchise cap backfill* above). Requests are capped
at 25 per second (TMDb allows about 50) and retried with backoff on 429/5xx.

**Storage:** measured at about 15 KB per title in Postgres once its credits,
keywords, join rows and indexes are counted: the embedding alone is about 1.5 KB,
the JSONB `extra` about 0.6 KB, the HNSW index another 2 KB, and credits plus
keyword rows the rest. At ~4,700 titles that is roughly 55–75 MB, plus a few MB for
the schema. Neon's free plan (0.5 GB per project at the time of writing; check the
Neon console) leaves room for about 30,000 titles at this density.

**Recommended first run:** `mode = plan` (about 270 requests, no writes) to see the
real counts, then `mode = popular` with all other inputs empty. The job times out at
150 minutes, and re-running continues from what was committed.

**How long a run takes.** Almost all of a run is round trips to the database, which
is ~150 ms from the runner. Ingest writes a batch of 25 titles with a fixed set of
about a dozen statements. Measured locally with 150 ms of added latency, that is
about 0.11–0.16 s per title, against 8.5 s per title before the November change
(run #8). So the database side of a ~3,500-title `popular` fill should take about
10 minutes, and fetching at 25 TMDb requests per second adds about 3 more. To
measure it yourself (local database only; it empties the catalog tables):

```bash
python tools/profile_catalog_ingest.py --fetch ~/cinetaste-ingest-payloads.jsonl
python tools/profile_catalog_ingest.py --payloads ~/cinetaste-ingest-payloads.jsonl --rtt-ms 150
```

| Want | Inputs |
|------|--------|
| Default fill (≈5.4k titles) | `mode: popular`, rest empty |
| Smaller catalog | `most_voted_pages: 25`, `rated_pages: 10`, `language_pages: 2`, `decade_pages: 3`, `tv_pages: 2` |
| Only Korean and Japanese depth | `languages: ko,ja`, `language_pages: 15`, `decades: none`, `rated_pages: 0`, `most_voted_pages: 0` |
| Original ~800-title catalog, plus the region's films | `most_voted_pages: 0`, `rated_pages: 0`, `language_pages: 0`, `decade_pages: 0`, `tv_pages: 0` |

The same options exist on the CLI (`python -m app.scripts.ingest_catalog --help`):
`--most-voted-pages`, `--region-pages`, `--rated-pages`, `--rated-min-votes`, `--languages`, `--language-pages`,
`--language-min-votes`, `--decades`, `--decade-pages`, `--decade-min-votes`,
`--tv-rated-pages`, `--tv-language-pages`, `--no-discovery`, `--refresh-existing`,
`--max-rps`, `--dry-run`.

TMDb numbers films and series separately, so titles are keyed by media type and
TMDb id together (migration `20261223_0011`). Deploy the API before running the
Catalog workflow with this code: on the old schema, the second title of a pair is
still refused (logged as `title_upsert_failed`; the rest of the run is unaffected).
The downgrade stops, changing nothing, while a film and a series share a number;
the older API code runs on the new schema, so rolling back needs no downgrade.

**Earlier films of a franchise.** A sequel waits for the films before it, which
only works for films in the catalog. So after the passes, `popular` asks TMDb's
`/collection/{id}` once for every franchise in the catalog and adds the films
released before the latest one stored. It skips franchises with more than 12
released films (`STORY_MAX_FILMS`) and films with fewer than 100 votes. Estimated
from cached TMDb data, not measured: 450–500 more requests a run (about 20 seconds)
and a few dozen films the first time. The counts are under `earlier_films` in the
run's last line; `plan` leaves them out, because it does not read the database.

`/api/v1/ready` reports `"catalog":"empty"` or `"unembedded"` when this is missing.

Then:

1. Register a test user on the live frontend  
2. Complete onboarding  
3. Verify every pick shows its reason under the still  
4. Confirm `/api/v1/ready` shows db+redis ok  

---

## 6. Security baseline (what we ship)

- Argon-level intent via bcrypt password hashing  
- Short-lived access JWT + rotating hashed refresh tokens  
- Rate limits (auth stricter) via Redis  
- Security headers middleware  
- OpenAPI/docs disabled in production  
- Generic 500 responses (no stack traces)  
- Catalog ingest API disabled when `APP_ENV=production`  
- Non-root Docker user + healthcheck  

**Already in place for beta:**

- httpOnly refresh cookie + in-memory access JWT  
- Optional Sentry (`SENTRY_DSN` / `VITE_SENTRY_DSN`)  
- CI with Postgres/pgvector + Redis integration tests  
- axe gate on guest SPA routes  

**Already documented:**

- Staging stack: `docker-compose.staging.yml` + `.env.staging.example` (see §9)  
- Hosted staging blueprint: `render.staging.yaml` (see §9d)  
- Authenticated axe + interaction smokes in CI (`npm run test:a11y`)  

**Still recommended before a large launch:**

- WAF / CDN in front of API  
- Automated DB backups verification (host-managed snapshots)  

---

## 6b. Soft-launch checklist (public beta)

Use this before inviting real users beyond friends/family.

### Pre-flight

| Check | How |
|-------|-----|
| CI green on `master` | GitHub Actions |
| API `/ready` returns 200 with db + redis | `curl https://api…/api/v1/ready` |
| SPA loads over HTTPS | Vercel production URL |
| CORS matches SPA origin exactly | API env `CORS_ORIGINS` |
| `JWT_SECRET` strong & unique | ≥48 chars, not in git |
| `TMDB_API_KEY` set if you expect a real catalog | Render/Railway secrets |
| Password reset path known | SMTP configured **or** log-only tokens acceptable |
| Sentry optional | Blank DSN = disabled |

### Smoke path (10 minutes)

1. Register → verify refresh cookie on **API** host  
2. Complete onboarding (≥6 ratings, ≥2 positive)  
3. **Tonight** shows picks, each with its reason under the still and where to watch it  
4. **Not for me** → **Undo** brings the pick back  
5. A film's page → **Seen it** opens the four answers; rating, skipping and Undo work; **Where to watch** lists services for the chosen country, or says the list didn't load  
6. Search finds a known title; open detail; Similar row loads  
7. History filters + Clear + Load more / infinite scroll  
8. **You** → *Your taste* reads true; **Download** → **Open a downloaded file** → add it → **Remove what came from a file**  
9. **You** → *Change password*: the mail arrives (or the token is in the API logs)  
10. Sign out → `/watchlist` asks you to sign in  

### Backups (host-managed)

| Host | Action |
|------|--------|
| **Render Postgres** | Enable point-in-time / daily backups on the paid plan; note restore docs |
| **Railway Postgres** | Use platform backups or `pg_dump` cron to object storage |
| **Redis** | Ephemeral OK (cache + rate limits); no durable user data |
| **Verify** | Once before launch: restore a dump into a scratch DB and run migrations |

Optional dump from a shell with network access:

```bash
pg_dump "$DATABASE_URL_SYNC" -Fc -f cinetaste-$(date +%Y%m%d).dump
```

(Use a `postgresql://` URL for `pg_dump`, not `postgresql+asyncpg://`.)

### After invite

- Watch Sentry / host logs for 5xx and auth spikes  
- Confirm rate limits don’t false-positive on shared NATs  
- Keep catalog ingest **off** in production (`APP_ENV=production`)  

---

## 7. CI

GitHub Actions (`.github/workflows/ci.yml`) runs on every push/PR:

- Ruff + pytest (with Postgres/pgvector + Redis services)
- Frontend typecheck/build + Playwright axe on guest routes

Merge only when CI is green.

---

## 8. Local production-like smoke

```powershell
copy .env.production.example .env.production
# fill secrets
docker compose -f docker-compose.prod.yml --env-file .env.production up --build
```

---

## 9. Staging environment

Goal: a **production-shaped** stack that does not share Postgres/Redis volumes with local
dev (`docker-compose.yml`) or prod compose, so you can break things safely.

| Concern | Local staging | Hosted staging (optional) |
|---------|---------------|---------------------------|
| Compose | `docker-compose.staging.yml` | Second Render Blueprint / service names |
| Env file | `.env.staging` (from `.env.staging.example`) | Separate dashboard secrets |
| `APP_ENV` | `staging` (not `production` — looser boot validators) | `staging` or `production` if you want full checks |
| API port | **8001** (default) | Render URL |
| Postgres | host **5433** → container 5432 | Separate DB instance |
| Redis | host **6380** → container 6379 | Separate Redis |
| SPA | local Vite or Vercel Preview | Vercel Preview / `*-staging` project |
| Data | volume `postgres_staging_data` | never point at prod DB |

### 9a. Start staging API locally

```powershell
cd cinetaste
copy .env.staging.example .env.staging
# set POSTGRES_PASSWORD + JWT_SECRET (and TMDB_API_KEY if testing catalog)

# ENV_FILE points the API service at your secrets file (defaults to the example).
$env:ENV_FILE=".env.staging"
docker compose -p cinetaste-staging -f docker-compose.staging.yml --env-file .env.staging up --build
```

Checks:

```powershell
curl http://127.0.0.1:8001/api/v1/health
curl http://127.0.0.1:8001/api/v1/ready
```

Point the SPA at staging:

```powershell
cd frontend
# .env.local or shell:
$env:VITE_API_BASE_URL="http://127.0.0.1:8001/api/v1"
npm run dev
```

Ensure `CORS_ORIGINS` in `.env.staging` includes `http://localhost:5173` (and any preview URL).

### 9b. Seed / migrate

Migrations run on API start (`entrypoint.sh` → `app.scripts.serve`).

Optional catalog (with `TMDB_API_KEY` set):

```powershell
docker compose -p cinetaste-staging -f docker-compose.staging.yml --env-file .env.staging exec api `
  python -m app.scripts.seed_demo_catalog
```

### 9c. Tear down staging (wipe data)

```powershell
docker compose -p cinetaste-staging -f docker-compose.staging.yml down -v
```

### 9d. Hosted staging (Render + Vercel)

Repo file: **`render.staging.yaml`** (distinct service names from production `render.yaml`).

| Resource | Staging name |
|----------|----------------|
| Web | `cinetaste-api-staging` |
| Postgres | `cinetaste-db-staging` |
| Redis | `cinetaste-redis-staging` |

1. **Render → New → Blueprint** → connect this repo → apply **`render.staging.yaml`**  
   (do **not** re-apply production `render.yaml` into the same staging stack).  
2. Dashboard secrets after first deploy:  
   - `CORS_ORIGINS` = fixed staging SPA origin (see Vercel below)  
   - `PUBLIC_APP_URL` = same origin  
   - `TMDB_API_KEY` (optional)  
   - `SENTRY_DSN` (optional; prefer a staging project)  
   - `JWT_SECRET` is auto-generated — keep it distinct from production  
3. On the staging DB shell: `CREATE EXTENSION IF NOT EXISTS vector;`  
4. **Vercel:** create a **second project** or a production branch alias  
   (e.g. `cinetaste-staging` → `https://cinetaste-staging.vercel.app`).  
   Avoid relying on one-off Preview URLs for CORS (`https://*.vercel.app` is not valid).  
5. Vercel env for that project — same relative base URL as production:  
   `VITE_API_BASE_URL=/api/v1`  
   and point the rewrite in that project's `frontend/vercel.json` at the
   staging API host. An absolute cross-origin URL here would make
   `ct_refresh` third-party (Safari drops it) **and** be blocked by the
   SPA's `connect-src 'self'`.  
6. Smoke the soft-launch path (§6b) against staging before promoting to production.  
7. **Never** share production `DATABASE_URL` or `JWT_SECRET` with staging.

### 9e. Staging vs production checklist

| Item | Staging | Production |
|------|---------|------------|
| Isolated DB + Redis | Required | Required |
| Strong unique `JWT_SECRET` | Required | Required (≥48 chars enforced when `APP_ENV=production`) |
| Real user data | Synthetic / throwaway | Real |
| Catalog ingest | Allowed for testing | Disabled when `APP_ENV=production` |
| SMTP | Log-only OK | Real SMTP recommended |
| Soft-launch smoke (§6b) | Run here first | Run again after promote |

Promote path: green CI → staging smoke (§6b) → production deploy → production smoke.