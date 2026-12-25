# Launch checklist

What has to be true before CineTaste is opened to people who are not on the
team. Section 1 needs accounts and secrets, so only the owner can do it; the
rest is already in the code and is listed so it can be checked, not redone.

A box is ticked only with evidence, and the evidence is dated. Last check:
2026-12-11, against the live site, the GitHub repository and the Vercel project;
the guest rows of section 3 on 2026-12-24.

## 1. Owner actions (before inviting anyone)

- [x] **Database that lasts.** Render deletes free databases after 30 days, so
      the API uses Neon's free Postgres (no expiry, pgvector included): paste
      its connection string, pooling off, as `DATABASE_URL` on the API and as
      the `DATABASE_URL` repository secret.
      *2026-12-11: `/api/v1/ready` reports `"database":"ok"`; the repository
      secret `DATABASE_URL` exists.*
- [x] **Backups.** In the private repository
      [cinetaste-backups](https://github.com/FlorentLatifi/cinetaste-backups): the
      secrets `DATABASE_URL` and `BACKUP_PASSPHRASE` (20 or more characters,
      with a copy in a password manager), then Actions → Backup once.
      *2026-12-24: both are set, the passphrase is new, and a manual run
      succeeded.*
- [x] **Restore drill.** The Backup workflow restores every copy it makes into
      a scratch database and compares row counts with production
      ([RUNBOOK.md](RUNBOOK.md#5-database-backup-and-restore)).
      *2026-12-24: passed on Neon's data; `users`, `interaction_events` and
      `titles` match.*
- [x] **No public backups left.** Delete the 12 `cinetaste-db-*` artifacts that
      the old workflow left in this public repository.
      *2026-12-24: deleted; the repository lists none.*
- [x] **Email.** Set `BREVO_API_KEY` and `EMAIL_FROM` on the API (Render's free
      plan blocks SMTP; see [DEPLOY.md](DEPLOY.md)). Check that
      *Forgot password* delivers a mail, **then** set
      `REQUIRE_EMAIL_VERIFICATION=true`. With it on, sign-up is verify-first:
      no account exists until the mailed link is opened with the chosen
      password (see [DEPLOY.md](DEPLOY.md#requiring-a-confirmed-email)).
      *2026-12-16: the first resets failed with Brevo `401 unrecognised IP`
      after the move to Frankfurt; with the Frankfurt ranges authorised, the
      API logged `email_sent` and the reset worked. Verification is on: a new
      sign-up was confirmed from its mail and continued to onboarding.
      Owner-tested.*
- [x] **Contact address.** Set `VITE_CONTACT_EMAIL` in the Vercel project and
      redeploy. The privacy and terms pages show it; without it they link to the
      GitHub issue tracker.
      *2026-12-11: the live build contains a contact address.*
- [x] **Site URL.** `frontend/.env.production` sets `VITE_SITE_URL`, which link
      previews (WhatsApp, Facebook, X, Slack) use for the share image. Update it
      if the site moves to its own domain. It is also the only host that loads
      visitor analytics.
      *2026-12-11: the live `og:image` is
      `https://cinetaste-rho.vercel.app/og-image.jpg` and answers 200
      `image/jpeg`.*
- [x] **Catalog.** Repository secrets `DATABASE_URL` and `TMDB_API_KEY`, then
      Actions → Catalog → `seed-only`, then `popular`. `/api/v1/ready` must say
      `"catalog":"ok"`.
      Both runs end by storing catalog percentiles, which "Hidden gem"
      needs; on a catalog filled before them, run `seed-only` once
      ([DEPLOY.md](DEPLOY.md)).
      *2026-12-11: both secrets exist and `/ready` says `"catalog":"ok"`.*
- [x] **Monitoring.** Repository variables `API_BASE_URL` and `APP_BASE_URL`
      switch on the Uptime workflow. It is scheduled every 10 minutes
      (`*/10` in `uptime.yml`), but GitHub runs scheduled workflows on a
      best-effort basis: the recent scheduled runs landed roughly every 3–9
      hours. Treat it as a coarse down-check, not as something that reliably
      keeps the free API from sleeping.
      `SENTRY_DSN` (API) and `VITE_SENTRY_DSN` (SPA) are optional; the CSP
      already allows Sentry.
      *2026-12-11: both variables are set and point at the live hosts; the
      last three Uptime runs succeeded. No Sentry DSN is set (optional).*
- [x] **Visitor counts.** Vercel Web Analytics on (Hobby: 50,000 events a
      month, 30 days of history, no charge; collection pauses at the cap).
      Guests store nothing server-side, so this is the only count of how many
      people open `/` and `/picks`. Export what you need within 30 days.
      *2026-12-11: enabled in the Vercel project.*
- [x] **TMDb logo** at `frontend/public/tmdb.svg`. The required wording is
      already in the footer; the mark appears once the file exists.
      *2026-12-11: the live `/tmdb.svg` answers 200 `image/svg+xml`.*
- [ ] **Own domain (optional).** Add it to `TRUSTED_HOSTS`, `CORS_ORIGINS` and
      `PUBLIC_APP_URL` on the API and to `VITE_SITE_URL` before pointing DNS.

## 2. Already in place

| Area | What protects it |
|------|------------------|
| Accounts | Verify-first sign-up (when enabled); bcrypt; password reset revokes every session and proves the mailbox; deletion with password + `DELETE` |
| Sessions | Access token in memory only; rotating refresh token in an httpOnly, Secure, SameSite=Lax cookie scoped to `/api/v1/auth`; reuse of a rotated token kills the family |
| Abuse | Per-IP limits per route family (auth, guest, API) plus per-account throttles on login, reset, sign-up and confirmation; request bodies over 256 KB refused unread |
| Browser | CSP with no `unsafe-inline` scripts (the one inline script is pinned by hash, and a unit test fails if it drifts), HSTS, `nosniff`, `frame-ancestors 'none'`; fonts self-hosted, so no visitor IP goes to Google |
| Privacy | Guest mode stores nothing server-side; export and delete in Account; privacy and terms pages describe what is actually stored |
| Supply chain | Dependency audit workflow (weekly and on dependency changes): `pip-audit` and `npm audit` |
| Ops | `/health` and `/ready`, structured request logs with request ids, Uptime workflow, CI on every PR |

## 3. Smoke test on the live site (10 minutes, phone first)

| Step | Expect | Live site, 2026-12-24 |
|------|--------|------------------------|
| Open `/` in a private window | A still with "What are we watching tonight?" and films to tap, at once (no spinner even if the API sleeps) | Pass. Films visible after 0.8–1.7 s with the API awake; not repeated with it asleep<br>**2026-12-25, new look:** pass, after 1.3–1.9 s |
| Tap 3 films → *Show my picks* | One pick at a time: still, reason and buttons visible without scrolling; *Want to watch* counts "1 saved" | Pass. 20 picks about 0.9 s after the tap; reason and all three buttons on the first screen; "1 saved" and *Undo* work<br>**2026-12-25, new look:** pass. 20 picks 1.7–3.1 s after the tap, the first beside the film it comes from; *Undo* returns to the tenth |
| Look at a pick | It says which service has the film in your country, or asks for the country; Kosovo and Albania are in the list | Pass, with a gap. Germany names services, and a browser that could be in Kosovo or Serbia is asked. Choosing Kosovo says "Not on any service in Kosovo" for nearly every film (see below)<br>**2026-12-25, new look:** pass. Germany names services, a browser that could be in Kosovo is asked, and Kosovo says "No reliable list for Kosovo" |
| *Create a free account* | "Check your inbox" (with verification on); the link asks for the password and continues to rating films, with the three answers carried over | Pass, on a real phone by the owner: the mail reached the inbox, the link asked for the password and the three answers were still there |
| Rate six films | *Tonight*: picks to go through, at most 3 "little known" and none of them a famous film; no more than 2 by one director (S2) or 1 from one franchise in 20. Measured offline in [EVALUATION.md](EVALUATION.md#before-and-after-director-and-franchise-caps-catalog-percentile-gems) | Pass, with a wrong reason. 20 picks, at most 2 by one director and 1 from a franchise, 2 "little known", the same after a reload. *Boyz n the Hood* is called "A war story" (see below) |
| Open a pick | The film's page keeps the reason and shows *Want to watch / Seen it / Not for me*; after saving, a reload still says it is on your watchlist | Pass |
| Watchlist, History, Search | Saved titles listed; history shows the ratings; search finds by title | Pass. Saving, rating, *Undo* and *Remove* all hold after a reload; signed out, `/watchlist` asks to sign in |
| Sign out | Back to the front page | Pass |
| Forgot password | Mail arrives; reset works; old sessions are signed out | Pass. Owner, on a phone: mail arrived, the old password was refused and the new one worked; a session open in another browser was signed out |
| *You* → Delete | The front page confirms the deletion; signing in again fails | Open: the owner deletes the test account later |
| Unknown URL | Real 404 page | Pass<br>**2026-12-25, new look:** pass; `/privacy`, `/terms`, `/login` and `/register` open too |
| Share the site link in a chat | Preview card with the CineTaste image | Partly. The preview tags and the image (200, `image/jpeg`) are live; no real chat tried<br>**2026-12-25, new look:** the new image is served; still no real chat tried |

**How the live column was filled:** on 2026-12-24, after
[#95](https://github.com/FlorentLatifi/cinetaste/pull/95) went live, by a script
in Chromium at phone size (390 x 664), light and dark. No real phone was used
for those. The account rows were done later that day on the live site: sign-up,
confirmation and the new password by the owner on a phone, the rest in a browser
at phone size (375 x 812).

The 2026-12-25 entries were filled the same way after [#115](https://github.com/FlorentLatifi/cinetaste/pull/115) went live: Chromium
at 390 x 664 and 1280 x 800, Firefox at 1280 x 800 and WebKit as an iPhone 15,
dark and light, as a guest. Nothing in the browser consoles but the expected 401
for a visitor who isn't signed in. The account rows were not repeated live; they
pass in the automated tests.

**Wrong "war" reasons:** a keyword such as "drug war" or "gang war" counts as the
war mood, so crime films are explained as "A war story" (*Scarface*, *Boyz n the
Hood*) and *Your taste* can say "Moods: war" without a single war film rated.
Seen on both accounts tested. Fixed the same day (#107) and checked on the live
site: neither film is called a war story any more.

**Kosovo gap:** of 74 well-known films asked for on the live API, 2 had a service
listed in Kosovo and 32 in Albania. The source barely covers Kosovo, but the page
says "Not on any service in Kosovo", which claims more than it knows.

## 4. Automated gates

CI must be green: backend lint, unit and integration tests (with and without
Redis) and the coverage gate; frontend typecheck, unit tests with coverage,
build, and the Playwright suite including axe accessibility checks.

## 5. Done when

Someone who has never heard of it can open the link on a phone, get picks
without signing up, create an account, and come back the next day to picks
that remember them, without anyone on call, and `/ready` stays green.
