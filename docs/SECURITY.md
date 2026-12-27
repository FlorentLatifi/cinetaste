# Security

What this application defends against, how, and what it deliberately does not
try to do. Written after a full audit of the codebase; every claim below points
at code or a test rather than at an intention.

## Report a vulnerability

Please report security problems privately, not in a public issue:

- **GitHub:** [Report a vulnerability](https://github.com/FlorentLatifi/cinetaste/security/advisories/new)
  (the repository's *Security* tab). Only the maintainer sees the report.
- The same link is in [`/.well-known/security.txt`](https://cinetaste-rho.vercel.app/.well-known/security.txt).

A useful report says what an attacker can do, the steps or request that show
it, and the page or endpoint involved. Please test only with accounts you
created yourself, and don't read, change or delete other people's data.

What to expect: CineTaste is run by one person, so there is no bounty and no
24-hour team. You will get an answer within 7 days, and a note when the fix is
live. If you want credit, say how you want to be named; you will be credited
once the fix is out.

Out of scope: denial of service and load tests (the app runs on free plans,
so a flood only takes it down for everyone), reports that only list missing
headers or software versions without a way to use them, and the hosting
platforms themselves (Vercel, Render, Neon), which have their own programs.

## Threat model

CineTaste holds an email address, a password hash, and a record of what someone
has watched and how they rated it. The viewing history is the interesting part:
it is personal, and unlike a password it cannot be rotated after a leak.

Worth defending against:

- **Credential stuffing and brute force** — the most likely attack on any app
  with a login form.
- **Session theft** — a stolen token should be short-lived and revocable.
- **One user reading another's data** — the taste profile is the product.
- **Injection** into the catalog search, which is the only place free text
  reaches a query.

Explicitly out of scope:

- A determined attacker with database access. Password and token hashes limit
  the damage; they do not prevent it.
- Denial of service beyond per-IP and per-account rate limits. Absorbing a real
  flood is the platform's job, not the application's.
- Multi-tenancy. There are no roles, no admin surface, no shared documents.

## Authentication

| Concern | Decision | Where |
|---|---|---|
| Password hashing | bcrypt, cost 12, run in a worker thread so it never blocks the event loop | [`core/security.py`](../backend/app/core/security.py) |
| Access token | Short-lived JWT, **in memory only** — never `localStorage` | [`api/tokenStore.ts`](../frontend/src/api/tokenStore.ts) |
| Refresh token | httpOnly cookie, `SameSite=Lax`, scoped to `/api/v1/auth` | [`core/cookies.py`](../backend/app/core/cookies.py) |
| Rotation | Every refresh issues a new token and revokes the old one | [`auth_service.py`](../backend/app/application/auth_service.py) |
| Theft detection | Reusing a revoked token revokes the whole token family | same |
| Account enumeration | Unknown emails cost the same as real ones (a dummy hash is verified) | same |

**Why the refresh token is a cookie and the access token is not.** JavaScript
cannot read an httpOnly cookie, so an XSS bug cannot steal a long-lived
credential. The access token is readable by design, which is why it expires in
15 minutes and is never written to storage that survives a reload.

**Why `SameSite=Lax` and not `None`.** The SPA reaches the API through a
same-origin rewrite, so the cookie is first-party. `None` would require the
browser to accept a third-party cookie, and Safari does not — sessions would
silently end on every reload for those users.

**Why rotation needs a grace window.** Two tabs refreshing at the same moment
present the same cookie. Without a window that looks exactly like token theft,
and the honest user gets logged out. A token that was rotated within the last
20 seconds yields a sibling instead of revoking the family.

### Concurrent refresh

The client funnels every refresh through a single in-flight promise
([`api/client.ts`](../frontend/src/api/client.ts)). Two tabs are separate
JavaScript contexts and cannot share it, which is what the server-side grace
window is for. The two mechanisms cover different halves of the same problem.

## Rate limiting

Two independent limiters, because neither is sufficient alone.

**Per IP** ([`core/middleware.py`](../backend/app/core/middleware.py)) — fixed
window, separate budgets for login, password reset, other auth routes, and the
rest of the API. Families do not share a counter: refresh traffic must not be
able to spend the login budget. The public `GET /where-to-watch` has the guest
limit and a counter of its own, takes at most 20 titles, and answers from a
cache where it can, because each title it does not know costs a TMDb request.
`POST /guest/search` has a counter of its own too
(`RATE_LIMIT_GUEST_SEARCH_REQUESTS`, 60 a minute): it is asked at each pause in
typing, and must not use up the requests a guest has left for picks. At most two
searches run at once (`GUEST_SEARCH_MAX_CONCURRENT`), and one that waits a second
for its turn gets 503 with `Retry-After`. A two-letter search reads the whole
catalog, so without this cap one visitor's burst, inside the limit, held every
database connection and made other requests fail.
`GET /guest/titles/{id}` has its own as well (`RATE_LIMIT_GUEST_TITLE_REQUESTS`,
120 a minute). It is higher because the function that writes a shared link's
preview card asks it, from one address for every link sent.
Someone asking for many made-up ids through that function can use the counter up;
picks, search and sign-in are not touched by it. Films the CDN already has keep
their card, and the others get the site's own for up to a minute and a half.

The visitor's address comes from `X-Vercel-Forwarded-For`, which Vercel writes
itself. It is believed only while `ORIGIN_SECRET` is set, because then nobody
but Vercel gets this far ([next section](#only-vercel-reaches-the-api)).
Otherwise, or if the header is missing, `client_ip` counts entries in
`X-Forwarded-For`, as described here.

Deriving the client IP behind a proxy is genuinely hard, and this is where the
audit found its worst bug. Each proxy appends the address it received from, so
the entry `TRUSTED_PROXY_HOPS` from the right is the one our outermost trusted
proxy wrote. That reasoning holds only while the request actually passes
through the full chain — and the origin host stays publicly reachable, so it
often will not. The old code fell back to the *left-most* entry in that case,
which is the one the caller wrote:

```
X-Forwarded-For: 1.1.1.1, 2.2.2.2   peer: 198.51.100.66   ->  bucket "1.1.1.1"
```

Rotating one header per request gave a fresh budget every time. `client_ip` now
returns the socket peer whenever the chain is shorter than configured, and
rejects entries that are not addresses.

That closes the short chain. A forged full-length chain from a caller that
reaches the origin directly cannot be told apart by parsing headers, so such a
caller is refused before any limit is counted (next section).

**Per account** ([`core/throttle.py`](../backend/app/core/throttle.py)) —
counts failed logins and reset requests against the email in the request.
Neither header forgery nor a botnet changes that key. Only failures count, so
signing in correctly never uses up the budget. The limit is checked before the
password, though, so someone who knows an address can lock its owner out of
signing in by failing 10 times in 15 minutes. Identifiers are hashed before they become
keys, so no address reaches Redis or a log line.

An attempt is counted before the password is checked, in one atomic step, and
handed back if the password was right. Before 2026-12-26 the counter was read
first and added to after the check, so attempts sent at the same moment all
passed: in a test, 30 of 30 wrong logins against a budget of 10
([`test_account_throttle_concurrency.py`](../backend/tests/integration/test_account_throttle_concurrency.py)).
The price: an attempt holds its place while it is being checked, so correct
sign-ins to one account sent at once beyond what is left of the budget get a 429
and can be sent again.

Both fail **closed** on credential routes: if the counter store is unreachable
we cannot distinguish an attacker from a user, and an open login form is worse
than a brief outage. Everything else fails open.

## What a visitor types

The search without an account keeps nothing a visitor types.

- It is sent in the body of a POST. An address, query string included, is written
  to logs on the way (Vercel's among them) and into the browser's error reports.
- The access log holds the method, path and status. Sentry is not sent request
  bodies, query strings or stack variables.
- The cache key is an HMAC of the text under a server secret, so nobody without
  the secret can guess a search back from it, and the entry holds only title ids.
- The database engine runs with `hide_parameters`. Without it a failed query
  listed its values in the error, which reaches the log and Sentry; that was
  true of every query, an email address at sign-in included. It does not cover a
  `DETAIL` line that Postgres writes itself, as it does for a duplicate key.
- A null character is refused, because Postgres rejects it with an error that
  would quote the text.

`tests/integration/test_guest.py` checks the log, the cache and what Sentry would
send (errors and traces), for a search that works and one that fails.

## Only Vercel reaches the API

The API's own host on Render is public. Vercel adds `X-Origin-Secret` to every
request it forwards, through a `routes` rule in
[`vercel.json`](../frontend/vercel.json), and overwrites any value a visitor
sent. `OriginSecretMiddleware`
([`core/middleware.py`](../backend/app/core/middleware.py)) answers 403 to a
request without it, before the rate limiter, CORS and every route. The
comparison is timing-safe, and a wrong value is logged as wrong without being
written down.

- `/api/v1/health` stays open, because Render's health check has nothing to
  send. It returns the app's name and environment and touches no data.
- Production does not start without `ORIGIN_SECRET`, so a lost variable is a
  failed deploy and not an open door.
- The value lives in Vercel and Render only. It must never get a `VITE_` name,
  which would publish it in the JavaScript bundle.

## The function behind a film's link

`frontend/api/title.ts` writes the preview card of `/titles/{id}`
([ARCHITECTURE.md](ARCHITECTURE.md#a-films-link-titlesid)).

- **It sees the address and nothing else.** A direct call to `/api/title` matches
  the `routes` rule, so its headers carry `X-Origin-Secret`. The function hands
  only `request.url` to the code that builds the page, logs nothing, and calls
  the API through the live site, where Vercel adds the secret again. It never
  needs the value.
- **An id is a UUID or nothing.** Anything else is a 404 before any request, so
  the address cannot steer where the function connects.
- **A film's words are escaped** before they go into the HTML, and its image is
  taken only as a TMDb file name, never as an address.
- **The sitemap's function** (`frontend/api/sitemap.ts`) takes nothing at all from
  the request, and writes an id into the XML only if it is a UUID.
- `frontend/src/titlePage.test.ts` holds all of this, quotes, `</title>`,
  `<script>` and `$&` included.

## Authorization

There is no endpoint that takes a user identifier from the client. Every
`/me*` route derives the user from the bearer token, and `/titles/{id}` refers
to the shared public catalog, not to per-user rows. Interactions are always
written under the authenticated user's id.

`/guest/titles/{id}` is the same film without an account. The CDN hands one copy
to everyone, so nothing about the viewer may be in it: its schema
(`PublicTitleOut`) has no such field, the route never reads the token, and
`tests/integration/test_guest_title.py` asks with a session and compares.
`/guest/titles` lists the ids of those same public films and nothing else. It
makes copying the catalog easier, but opens nothing that was closed, and each
film asked for still counts against the limit above.

`get_current_user` loads the user from the database on every request rather
than trusting the token's contents, so deleting an account invalidates its
tokens immediately.

**Access tokens expire with the password.** Resetting a password revokes every
refresh token, but an access token is stateless and used to keep working for
the rest of its lifetime — the attacker the victim had just locked out still
had a session. `users.password_changed_at` records the cut-off and
`_issued_before_password_change` rejects anything older.

An import of ratings (`/me/ratings/import`) is the same: rows name films, never
accounts, and undo deletes only the caller's imported events. It takes at most
2,000 rows a request, and 20 imports and 20 undos an hour per account. The work
is heavy for a small server and each request holds a database connection, so one
account runs one at a time (409 for a second), one runs in the whole process
while a few wait their turn (503 after 15 s), and a refused body names only its
first 20 errors. The file itself stays in the browser.

## Injection

No SQL is built by string concatenation anywhere in the codebase. Catalog
search — the only place free text reaches a query — escapes LIKE
metacharacters and passes the term as a bound parameter to both `ILIKE` and
`pg_trgm`'s `similarity()`
([`recommendation_service.py`](../backend/app/application/recommendation_service.py)).

The SPA renders everything through React, and there is no
`dangerouslySetInnerHTML`, no `innerHTML` and no `eval` in the source. The
Content-Security-Policy is defence in depth for a dependency compromise, not a
patch for a known sink.

Request bodies reject fields they do not declare. Pydantic's default is to drop
unknown keys, which meant a client sending `new_pasword` got a `200` and an
unchanged password.

## Email verification

Registration accepts an address; verification proves the person owns it. Until
then, `users.email_verified_at` is NULL and the account page says so.

Enforcement is behind `REQUIRE_EMAIL_VERIFICATION`, **off by default**. With it
on, the product surface requires a confirmed address while `/me`, taste export,
resending the link and deleting the account stay reachable — gating those would
leave the user with no way forward and no way out. Production refuses to start
with the flag on and no SMTP configured, because that combination locks out
every account with no path to recovery.

`/auth/resend-verification` requires a session on purpose. An endpoint that
took an email address would mail anyone on request and confirm which addresses
are registered.

The SPA handles the `403 email_not_verified` rather than showing it: the router
sends the user to the account page, which is the only place the state can be
resolved and whose own calls are not gated. A flag that produces a dead end is
a flag nobody will turn on.

## Secrets

No secret has ever been committed: the full git history was scanned for JWT,
hex-32, `sk-` and AWS key shapes. Only `*.example` files are tracked;
`.env` and `.env.*` are ignored with explicit exceptions for the examples.

TMDb v3 authenticates with a query parameter, so the key appears in request
URLs. httpx and httpcore are pinned to `WARNING`
([`core/logging.py`](../backend/app/core/logging.py)) because their INFO lines
log full URLs. A TMDb `401` returns a generic message rather than echoing the
key.

Auth logging records user ids only — never an email, a token or a password.

A caller may name its own request with `X-Request-ID`, and that value is logged.
Only 8 to 64 letters, digits and dashes are accepted; anything else is replaced
with a new id, so nobody can write extra fields into a log line
([`core/middleware.py`](../backend/app/core/middleware.py)).

## Transport and headers

The API sets `X-Content-Type-Options`, `X-Frame-Options: DENY`,
`Referrer-Policy`, `Permissions-Policy`, a restrictive CSP and HSTS. HSTS keys
off the environment rather than `request.url.scheme`: TLS terminates at the
platform proxy, uvicorn does not trust that proxy by default, and the scheme
therefore stays `http` — which meant production sent no HSTS header at all.

The SPA ships its own CSP through `vercel.json`. `script-src` is `'self'` plus
one hash for the theme script that has to run before first paint;
`connect-src 'self'` works because the API is reached through a same-origin
rewrite. That single setting decides three things at once — the cookie stays
first-party, the CSP stays simple, and CORS stays one explicit origin — so
`VITE_API_BASE_URL` must stay relative.

Production refuses `CORS_ORIGINS="*"`. Starlette answers a credentialed
request by echoing the caller's `Origin` when origins are `*`, which would let
any site read authenticated responses.

## Dependencies

`pip-audit` over `requirements.txt` and `requirements-dev.txt`, and `npm audit`
including dev dependencies, both report zero known vulnerabilities. Dependabot
opens grouped weekly PRs; CI runs with `contents: read` so an update PR cannot
write to the repository.

## Known gaps

Stated rather than hidden, and last reviewed on 2026-12-24:

- **Backups sit with one GitHub account.** The weekly encrypted backup is an
  artifact of a private repository
  ([RUNBOOK §5](RUNBOOK.md#the-weekly-backup)), so only that account can
  download it, and AES-256 with `BACKUP_PASSPHRASE` protects it after that.
  Whoever takes over the account can read the backup workflow's secrets by
  editing the workflow, so its two-factor sign-in matters. Until 2026-12-24
  these copies were artifacts of this public repository. They are deleted, but
  anyone may have kept one, protected by the passphrase of its day.
- **No 2FA.** A single-factor account holding viewing history is a reasonable
  trade for a project of this size; it would not be for one holding payments.

Closed since the list was written:

- **A forged `X-Forwarded-For` sent straight to the API host**: refused with 403
  ([above](#only-vercel-reaches-the-api)).
- **The per-IP limit counting proxies instead of visitors**: on 2026-12-24, 167
  of 200 requests sent within 7 seconds from one computer passed a limit of 30 a
  minute. `TRUSTED_PROXY_HOPS=2` read the address of a proxy in a chain of four.
  The limiter now reads the visitor from Vercel's own header.
- **Registration revealing whether an email is in use**: production requires a
  confirmed address (`REQUIRE_EMAIL_VERIFICATION=true` since 2026-12-16), and
  that sign-up answers the same for every address. The `409` remains only where
  the flag is off.
- **HSTS unverified in production**: both hosts sent
  `Strict-Transport-Security` on 2026-12-24.
