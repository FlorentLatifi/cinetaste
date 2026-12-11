# CineTaste status

Last updated: 2026-12-11 (time to first pick measured on the live site, wake-up request added in `perf/wake-api`; before that, 2026-12-09: GitHub security switches turned on, CodeQL's false alarms dismissed, workflow hardening merged in [#79](https://github.com/FlorentLatifi/cinetaste/pull/79)); the rest was checked on 2026-12-06 against the live app, GitHub and CI. **Live; soft launch not recorded yet.** The MVP in [PRODUCT.md](PRODUCT.md) is built and deployed: the app at https://cinetaste-rho.vercel.app, the API at https://cinetaste-api.onrender.com (`/api/v1/ready` ok, catalog loaded). CI is green on master. Nothing is in progress: the last changes were the workflow hardening (2026-12-09), the launch fixes (2026-11-22) and a light-mode contrast fix (2026-12-03).

## Next

1. **Confirm the two owner items that can't be checked from here:** email (`BREVO_API_KEY` and `EMAIL_FROM` on Render, *Forgot password* delivers, then `REQUIRE_EMAIL_VERIFICATION=true`) and one restore drill ([RUNBOOK.md](RUNBOOK.md#5-database-backup-and-restore)). Then tick what is done in [SOFT_LAUNCH_CHECKLIST.md](SOFT_LAUNCH_CHECKLIST.md#1-owner-actions-before-inviting-anyone).
2. **Run the 10-minute smoke test** on the live site, phone first ([checklist, section 3](SOFT_LAUNCH_CHECKLIST.md#3-smoke-test-on-the-live-site-10-minutes-phone-first)).
3. **Soft launch:** invite the first outside users, write the date here, and follow guest → account, onboarding completion and D7 return ([PRODUCT.md](PRODUCT.md#success-metrics)). With traffic, `backend/app/scripts/engagement_report.py`, run on a local copy of the database, shows what people do with their picks.
4. **Merge the Dependabot PRs.** #74 (`sentry-sdk` 3.0) is a major version, so read its migration notes first. #80 and #81 are the minor groups: they replaced #75 and #76 on 2026-12-09, when the new cooldown went in.
5. **Add a "Report a vulnerability" section** to [SECURITY.md](SECURITY.md), and add a `security.txt`. These are the last open items from the 2026-12-07 security review.
6. **Land or drop the November quality audit** (see Known problems), then delete the stale branches.
7. **After launch, still open from the audit's roadmap:** a learned text embedding for the dense channel (the weakest today), a binary pgvector codec for faster cold slates, and later an explainable "people who loved X also loved this" signal from `interaction_events`.

## Owner items (checked 2026-12-06)

| Item | State |
|---|---|
| Database and catalog | Done: `DATABASE_URL` and `TMDB_API_KEY` secrets set; `/ready` says `"catalog":"ok"` |
| Backups | Weekly encrypted Backup workflow is green; no restore drill recorded |
| Monitoring | Uptime workflow on; no Sentry DSN in the live app build; API Sentry unknown |
| Contact address, site URL | Done: the live build has a contact address, and link previews use the Vercel URL |
| Email | Can't be checked from the repo (Render settings) |
| Own domain | Not set (optional) |

## What works

- **Guest mode** (`/try`): rate 3 posters and get explained picks; nothing is stored server-side, and the answers carry into sign-up.
- **Accounts:** verify-first sign-up (when switched on), rotating refresh tokens in an httpOnly cookie, a password reset that signs out every session, export and delete.
- **For You:** a swipeable slate with 1–3 reasons per pick, MMR diversity, exploration slots, at most 3 hidden gems (by catalog percentile), caps per director and franchise, language and TV caps sized to the person's own mix, quality prior 0.05 and low-rating penalty 0.3 ([DECISIONS.md](DECISIONS.md)).
- **Around it:** title detail with *Want to watch / Seen it / Not for me* and where to watch by region, watchlist, history with ratings, title search, taste export and import.
- **Hosting:** the API in Docker on Render's free plan, the SPA on Vercel, Postgres with pgvector on Neon's free plan.
- **Checks** (CI on 2026-12-06): ruff; 592 backend tests (491 unit, 101 integration run with and without Redis) at 89% coverage against an 80% gate; frontend typecheck, 128 Vitest tests and build; 72 Playwright tests with axe. A dependency audit runs weekly. On GitHub since 2026-12-07: CodeQL default setup (Python, TypeScript, Actions), Dependabot alerts and security updates, private vulnerability reporting, and secret scanning with push protection; Dependabot's first scan found no vulnerable packages. CodeQL's first three alerts were false alarms and are dismissed with reasons: two are in tests, and one flags SHA-256 over random tokens, which is the right hash for them (passwords use bcrypt). Since [#79](https://github.com/FlorentLatifi/cinetaste/pull/79) (2026-12-09), every action is pinned to a commit SHA, no checkout keeps its token, and Dependabot waits 7 days before proposing a release; zizmor finds nothing.

## Known problems

- **Slow first pick, even with the API awake.** Measured on 2026-12-10 with `frontend/scripts/measure-cold-start.mjs` (fastest possible guest: landing → `/try` → three ratings): 13–16 s to the first recommendation in three runs. About 7 s is `POST /guest/recommendations` and 2–3 s `GET /guest/cards`, which runs twice (landing posters, then the deck). Being profiled next.
- **Free tiers.** Render's free API is meant to sleep after 15 idle minutes and take about 50 s to answer again, but in all three runs above (the last after 6 hours with no Uptime ping) it answered at once, so a cold start could not be measured. Every page load already reaches the API (`/auth/refresh`, landing posters), and since `perf/wake-api` `/` and `/try` also send one `/health` per tab session before rendering. GitHub runs the Uptime schedule only every 3–9 hours, so it won't keep the API awake. Neon's 0.5 GB holds about 30,000 titles at today's density ([DEPLOY.md](DEPLOY.md)).
- **No Redis in production** (`/ready` says `"cache":"memory"`): fine for one instance; add Redis before running a second.
- **The November quality audit never reached master.** `docs/QUALITY_AUDIT.md` exists only on `florent/fervent-keller-0l0j9b`. Most of that branch's code reached master through later PRs, but the doc, a `Server-Timing` header and these findings did not: no `HEAD` on `/health` and `/ready`, most pages keep the tab title "CineTaste", and CI doesn't run `ruff format --check`.
- **The frontend has no `lint` or `typecheck` script** (`npm run build` runs `tsc -b`).
- **SOFT_LAUNCH_CHECKLIST.md lags behind:** its owner boxes are unticked although several are done (table above).
- **11 stale remote branches.** Seven are fully in master, including the old `claude/kind-fermi-6bvikm`; `florent/confident-pasteur-rtx3yu` and `florent/ecstatic-hypatia-gexedy` were superseded by #61 and #63. `florent/fervent-keller-0l0j9b` still holds the audit, and `florent/eager-rubin-ynzz5d` a TESTING.md count refresh: decide on those two, then delete all eleven.
- **Open product decisions** ([PRODUCT.md](PRODUCT.md#open-product-decisions-need-founder-input-soon)): the brand name is still a placeholder; Google sign-in waits until sign-up friction is measured.

## Where things are

Product: [PRODUCT.md](PRODUCT.md) · Design: [ARCHITECTURE.md](ARCHITECTURE.md) · Decisions: [DECISIONS.md](DECISIONS.md) · Deploy: [DEPLOY.md](DEPLOY.md) · Operations: [RUNBOOK.md](RUNBOOK.md) · Recommendation quality: [EVALUATION.md](EVALUATION.md) · Tests: [TESTING.md](TESTING.md) · Security: [SECURITY.md](SECURITY.md)
