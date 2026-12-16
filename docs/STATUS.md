# CineTaste status

Last updated: 2026-12-16 (email working on the Frankfurt API: Brevo had to authorise Render's Frankfurt IP ranges, see [DEPLOY.md](DEPLOY.md); verify-first sign-up on; launch prep: the checklist ticked with dated evidence, the guest half of the smoke test passed on the live site, visitor analytics on, and the invite in [INVITE.md](INVITE.md); vulnerability reporting: a "Report a vulnerability" section in SECURITY.md and `/.well-known/security.txt`, the last items of the 2026-12-07 review; Dependabot minor groups merged in #81 and #82, and `sentry-sdk` 3.0 in [#87](https://github.com/FlorentLatifi/cinetaste/pull/87) with personal data kept out of events (#74 is superseded and should close itself); the API moved to Frankfurt, next to its database, in [#84](https://github.com/FlorentLatifi/cinetaste/pull/84) and [#85](https://github.com/FlorentLatifi/cinetaste/pull/85): first pick on the live site from 13–16 s to 5.5–6.8 s; a one-time wake-up request in [#83](https://github.com/FlorentLatifi/cinetaste/pull/83); before that, 2026-12-09: GitHub security switches turned on, CodeQL's false alarms dismissed, workflow hardening merged in [#79](https://github.com/FlorentLatifi/cinetaste/pull/79)); the rest was checked on 2026-12-06 against the live app, GitHub and CI. **Live; soft launch not recorded yet.** The MVP in [PRODUCT.md](PRODUCT.md) is built and deployed: the app at https://cinetaste-rho.vercel.app, the API at https://cinetaste-api-eu.onrender.com (`/api/v1/ready` ok, catalog loaded). CI is green on master. Nothing is in progress: the last changes were the workflow hardening (2026-12-09), the launch fixes (2026-11-22) and a light-mode contrast fix (2026-12-03).

## Next

1. **Owner item left before inviting anyone:** one restore drill on today's Neon data ([RUNBOOK.md](RUNBOOK.md#5-database-backup-and-restore)). Email is done (2026-12-16): reset mails arrive and sign-up is verify-first. Everything else in [SOFT_LAUNCH_CHECKLIST.md](SOFT_LAUNCH_CHECKLIST.md#1-owner-actions-before-inviting-anyone) is ticked with dated evidence.
2. **Finish the smoke test by hand:** the guest half passed on 2026-12-11 (automated, phone size, live site); the rows from *Keep my picks → sign up* on need a real account and mailbox ([checklist, section 3](SOFT_LAUNCH_CHECKLIST.md#3-smoke-test-on-the-live-site-10-minutes-phone-first)).
3. **Soft launch:** send [INVITE.md](INVITE.md) (Albanian and English) to the first 20–30 people, write the date here, and follow guest → account, onboarding completion and D7 return ([PRODUCT.md](PRODUCT.md#success-metrics)). Visitors to `/` and `/try` come from Vercel Web Analytics (on since 2026-12-11; Hobby keeps 30 days), accounts and onboarding from the database. With traffic, `backend/app/scripts/engagement_report.py`, run on a local copy of the database, shows what people do with their picks.
4. **Land or drop the November quality audit** (see Known problems), then delete the stale branches.
5. **After launch, still open from the audit's roadmap:** a learned text embedding for the dense channel (the weakest today), a binary pgvector codec for faster cold slates, and later an explainable "people who loved X also loved this" signal from `interaction_events`.

## Owner items (checked 2026-12-11)

| Item | State |
|---|---|
| Database and catalog | Done: `DATABASE_URL` and `TMDB_API_KEY` secrets set; `/ready` says `"catalog":"ok"` |
| Backups | Weekly encrypted Backup workflow is green (last runs 11-29, 12-06, 12-09); no restore drill since the move to Neon |
| Monitoring | Uptime workflow on and green; no Sentry DSN on the API or in the app build (optional); Vercel Web Analytics on since 2026-12-11 |
| Contact address, site URL | Done: the live build has a contact address, and link previews use the Vercel URL |
| Email | Done 2026-12-16: Brevo with the Frankfurt IP ranges authorised, reset mail delivered, `REQUIRE_EMAIL_VERIFICATION=true` and a verify-first sign-up tested by the owner |
| Own domain | Not set (optional) |

## What works

- **Guest mode** (`/try`): rate 3 posters and get explained picks; nothing is stored server-side, and the answers carry into sign-up.
- **Accounts:** verify-first sign-up (when switched on), rotating refresh tokens in an httpOnly cookie, a password reset that signs out every session, export and delete.
- **For You:** a swipeable slate with 1–3 reasons per pick, MMR diversity, exploration slots, at most 3 hidden gems (by catalog percentile), caps per director and franchise, language and TV caps sized to the person's own mix, quality prior 0.05 and low-rating penalty 0.3 ([DECISIONS.md](DECISIONS.md)).
- **Around it:** title detail with *Want to watch / Seen it / Not for me* and where to watch by region, watchlist, history with ratings, title search, taste export and import.
- **Hosting:** the API in Docker on Render's free plan in Frankfurt (`cinetaste-api-eu`), the SPA on Vercel, Postgres with pgvector on Neon's free plan.
- **Checks** (CI on 2026-12-06): ruff; 592 backend tests (491 unit, 101 integration run with and without Redis) at 89% coverage against an 80% gate; frontend typecheck, 128 Vitest tests and build; 72 Playwright tests with axe. A dependency audit runs weekly. On GitHub since 2026-12-07: CodeQL default setup (Python, TypeScript, Actions), Dependabot alerts and security updates, private vulnerability reporting, and secret scanning with push protection; Dependabot's first scan found no vulnerable packages. CodeQL's first three alerts were false alarms and are dismissed with reasons: two are in tests, and one flags SHA-256 over random tokens, which is the right hash for them (passwords use bcrypt). Since [#79](https://github.com/FlorentLatifi/cinetaste/pull/79) (2026-12-09), every action is pinned to a commit SHA, no checkout keeps its token, and Dependabot waits 7 days before proposing a release; zizmor finds nothing.

## Known problems

- **First pick took 13–16 s until 2026-12-11; now 5.5–6.8 s.** The API ran in Oregon and Neon in Frankfurt, so every query crossed the Atlantic (~150–190 ms a round trip). The API now runs as `cinetaste-api-eu` in Frankfurt. Measured directly: `/ready` 1.45 → 0.13 s, uncached `/guest/cards` 3.09 → 0.43 s, a guest slate 3.7–7.3 → 0.6–1.1 s. With `frontend/scripts/measure-cold-start.mjs` (landing → `/try` → three ratings → first pick): 13.0–16.1 s before and 5.5–6.8 s after on the live site (three runs each, 11+ minutes apart so no cache is warm). Of what is left, 3.4–4.0 s is loading the landing page itself, and the API calls take 0.15–1.2 s. **Owner:** delete the old `cinetaste-api` service in Render (Oregon) once the live site has run on the new one for a day; keep Render and Neon in one region from now on.
- **Free tiers.** Render's free API is meant to sleep after 15 idle minutes and take about 50 s to answer again, but in all three runs above (the last after 6 hours with no Uptime ping) it answered at once, so a cold start could not be measured. Every page load already reaches the API (`/auth/refresh`, landing posters), and since `perf/wake-api` `/` and `/try` also send one `/health` per tab session before rendering. GitHub runs the Uptime schedule only every 3–9 hours, so it won't keep the API awake. Neon's 0.5 GB holds about 30,000 titles at today's density ([DEPLOY.md](DEPLOY.md)).
- **No Redis in production** (`/ready` says `"cache":"memory"`): fine for one instance; add Redis before running a second.
- **The November quality audit never reached master.** `docs/QUALITY_AUDIT.md` exists only on `florent/fervent-keller-0l0j9b`. Most of that branch's code reached master through later PRs, but the doc, a `Server-Timing` header and these findings did not: no `HEAD` on `/health` and `/ready`, most pages keep the tab title "CineTaste", and CI doesn't run `ruff format --check`.
- **The frontend has no `lint` or `typecheck` script** (`npm run build` runs `tsc -b`).
- **11 stale remote branches.** Seven are fully in master, including the old `claude/kind-fermi-6bvikm`; `florent/confident-pasteur-rtx3yu` and `florent/ecstatic-hypatia-gexedy` were superseded by #61 and #63. `florent/fervent-keller-0l0j9b` still holds the audit, and `florent/eager-rubin-ynzz5d` a TESTING.md count refresh: decide on those two, then delete all eleven.
- **Open product decisions** ([PRODUCT.md](PRODUCT.md#open-product-decisions-need-founder-input-soon)): the brand name is still a placeholder; Google sign-in waits until sign-up friction is measured.

## Where things are

Product: [PRODUCT.md](PRODUCT.md) · Design: [ARCHITECTURE.md](ARCHITECTURE.md) · Decisions: [DECISIONS.md](DECISIONS.md) · Deploy: [DEPLOY.md](DEPLOY.md) · Operations: [RUNBOOK.md](RUNBOOK.md) · Recommendation quality: [EVALUATION.md](EVALUATION.md) · Tests: [TESTING.md](TESTING.md) · Security: [SECURITY.md](SECURITY.md)
