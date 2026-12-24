# Runbook

What to do when something is wrong, written while nothing is. Every command
here has been run against this project's schema at least once.

Deploy topology: the API is a Docker service on Render, the SPA is on Vercel,
Postgres is on Neon. On every boot `backend/entrypoint.sh` runs
`app.scripts.serve`: it waits up to 30 seconds for the database, runs
`alembic upgrade head`, then starts uvicorn with a single worker in the same
process, so migrations never race each other. Render's health check asks
`/health`, which needs no database; `/ready` is for people and the Uptime
workflow.

---

## 1. Triage: which layer is broken

Work outwards. Each step tells you whether to stop.

```bash
# 1. Is the API alive at all?
curl -sS https://<api-host>/api/v1/health
#    {"status":"ok",...}  -> the process is up, go to step 2
#    connection refused   -> the service is down or asleep; check Render logs
#    ~35s then a response -> it was asleep, not broken (free tier)
#    502 at once          -> Render has no running instance: read the
#                            x-render-routing response header, its logs, and
#                            status.render.com

# 2. Can it reach its dependencies?
curl -sS https://<app-host>/api/v1/ready
#    200 {"database":"ok","cache":"redis","catalog":"ok"}   -> API is fine
#    503 {"database":"error"}                               -> §5, database
#    200 {"catalog":"unembedded"}                           -> §4, empty For You
#    200 {"cache":"memory (redis unavailable)"}             -> degraded, not down

# 3. Is the SPA being served?
curl -sS -o /dev/null -w '%{http_code}\n' https://<app-host>/

# 4. Does the SPA reach the API through its own domain?
curl -sS -o /dev/null -w '%{http_code}\n' https://<app-host>/api/v1/health
#    404 here but 200 in step 1 -> the vercel.json rewrite is wrong or stale

# 5. Does the API accept what the site sends?
curl -sS -o /dev/null -w '%{http_code}\n' https://<app-host>/api/v1/ready
#    403 here -> ORIGIN_SECRET differs between Vercel and Render, or the site was
#                not redeployed after it changed. Render's log says which:
#                origin_secret=missing (no header) or origin_secret=wrong
#    403 on <api-host> is normal: only /health answers there
```

The Uptime workflow runs steps 2 and 3 every ten minutes and emails you when
either fails. A failure there is the same investigation, already half done.

---

## 2. Roll back a deploy

**API (Render).** Dashboard → the service → Events → find the previous
successful deploy → **Rollback**. Render redeploys that image.

Careful: rolling the image back does **not** roll the database back. If the
deploy you are undoing added a migration, the old code now runs against a newer
schema. Additive migrations (a new nullable column, a new table) are safe that
way — every migration in this repository so far is additive. A migration that
drops or renames something is not, and needs §3 as well.

**SPA (Vercel).** Dashboard → Deployments → the previous one → **Promote to
Production**. Instant, no build.

---

## 3. Roll back a migration

Every migration in `backend/alembic/versions/` has a real `downgrade()` — none
of them are `pass`. Current chain:

```
20260710_0001  initial schema
20260717_0002  HNSW index on titles.embedding
20260717_0003  password_reset_tokens
20260717_0004  refresh_token_families
20260717_0005  recommendation_impressions
20260717_0006  pg_trgm search index
20260919_0007  refresh rotation + query indexes
20260922_0008  users.password_changed_at
20260923_0009  email verification
```

From a shell on the API service:

```bash
python -m alembic current          # where are we
python -m alembic history --verbose | head -20
python -m alembic downgrade -1     # one step back
python -m alembic downgrade 20260922_0008   # or to a named revision
```

**Take a dump first** (§5). A downgrade that drops a column destroys the data in
it, and `upgrade` afterwards brings the column back empty.

Roll the code back in the same movement — old code against a new schema is
usually fine, new code against an old schema is not.

### A migration failed half-way

Alembic wraps each migration in a transaction on Postgres, so a failure rolls
that migration back and leaves `alembic_version` at the previous revision. The
container then crash-loops, because `app.scripts.serve` will not start uvicorn
after a failed `upgrade`.

```bash
python -m alembic current    # confirm it did not advance
```

If it did advance but the schema is wrong, the migration committed something it
should not have. Restore from backup (§5) rather than patching by hand — the
schema and `alembic_version` have to agree, and guessing which one is lying
costs more than a restore.

The one thing not inside that transaction is `CREATE INDEX` on a large table:
it holds a lock for the duration. On this catalog size it is seconds; if the
catalog grows past a few hundred thousand rows, switch those to
`CREATE INDEX CONCURRENTLY` in a migration of its own, outside a transaction.

---

## 4. For You is empty for everyone

`/ready` reports `"catalog":"unembedded"` and the logs carry
`slate_candidates_unembedded`. It means `ingest_catalog` ran and
`reembed_catalog` did not — ranking drops every title whose embedding is NULL,
so the slate comes back empty with a perfectly healthy 200.

```bash
python -m app.scripts.reembed_catalog          # or --force after a schema bump
```

`"catalog":"empty"` means no titles at all: run `ingest_catalog --pages 10`
first (needs `TMDB_API_KEY`).

---

## 5. Database backup and restore

### Take a backup

```bash
export DATABASE_URL='postgresql://…'     # the plain URL, not +asyncpg
backend/tools/backup_database.sh ./backups 14
```

The script refuses to report success unless `pg_restore --list` can read the
archive and finds `users`, `interaction_events` and `taste_profiles` in it — a
truncated dump fails at backup time rather than at restore time.

### The weekly backup

The **Backup** workflow lives in a private repository,
[cinetaste-backups](https://github.com/FlorentLatifi/cinetaste-backups), because
artifacts of this public one can be downloaded by any signed-in GitHub user.
Every Sunday it checks out the script above from `master`, dumps the database,
encrypts the dump with `BACKUP_PASSPHRASE` and keeps it as an artifact for 90
days. It then decrypts that same copy, restores it into a throwaway Postgres
and fails unless `users`, `interaction_events` and `titles` have production's
row counts, so a green run is a restored backup.

Neon's free plan can only rewind a few hours, so these are the copies that
matter. Run it by hand ([Backup](https://github.com/FlorentLatifi/cinetaste-backups/actions/workflows/backup.yml)
→ Run workflow) before anything risky: a migration you are unsure of, a bulk
delete.

Both secrets, `DATABASE_URL` and `BACKUP_PASSPHRASE`, are set in the private
repository. Keep the passphrase in a password manager: lose it and every backup
is lost with it. After changing it, keep the old one for 90 days, because the
older copies still need it. If you change or move the backup script, run the
workflow once: it uses whatever is on `master`.

To get a dump back:

1. In the private repository: Actions → Backup → the run you want → Artifacts →
   download, then unzip.
2. Decrypt (gpg asks for the passphrase):

   ```bash
   gpg --output cinetaste.dump --decrypt cinetaste-<stamp>.dump.gpg
   ```

3. Restore it as below.

### Restore

Never into the live database. Restore into a scratch one, look at it, then
promote by pointing `DATABASE_URL` at it.

```bash
createdb -T template0 cinetaste_restored
pg_restore --dbname=cinetaste_restored --no-owner --no-privileges \
           --clean --if-exists backups/cinetaste-<stamp>.dump

# Extensions live in the database, not the dump's data:
psql -d cinetaste_restored -c 'CREATE EXTENSION IF NOT EXISTS vector'
psql -d cinetaste_restored -c 'CREATE EXTENSION IF NOT EXISTS pg_trgm'

# Sanity before you trust it:
psql -d cinetaste_restored -c 'SELECT count(*) FROM users'
psql -d cinetaste_restored -c 'SELECT count(*) FROM titles WHERE embedding IS NOT NULL'
psql -d cinetaste_restored -c 'SELECT version_num FROM alembic_version'
```

If you refilled an empty database instead of restoring a dump, every title has a
new id. Refresh the films and picks the site shows while the API wakes
(`node scripts/snapshot-starter-deck.mjs` in `frontend/`, about three minutes) and commit
the result; the Catalog workflow fails until you do. It also fails when the picks are
150 days old: TMDb allows a copy for six months. After a change to ranking, refresh
them too, and see how close they are to the server's with `--compare`.

The `version_num` check matters: if `version_num` is older than the code you are about to
run, `alembic upgrade head` on the next boot will bring it forward — which is
what you want, as long as you knew it was going to happen.

### Launch numbers from a backup

Accounts, onboarding and what people did with their picks, without touching
production. Needs Docker, gpg and the backend's virtual environment:

1. In the private repository, run Backup once, so the copy is fresh, and
   download its artifact.
2. In Git Bash, from `backend/`, with the launch date from
   [STATUS.md](STATUS.md):

   ```bash
   tools/launch_numbers.sh <path to>/cinetaste-<stamp>.dump.gpg --since <launch date>
   ```

It asks for the passphrase, restores into a throwaway Postgres that only your
machine can reach, prints the report and removes the database again. The
decrypted dump is never written to disk. Delete the downloaded file when you
are done: it holds people's email addresses, even if encrypted.

Visitors are not in the database. Read `/` and `/picks` from Vercel → Analytics
at least every 30 days, because older days are gone after that.

### Drill it

The weekly workflow restores every copy it makes and compares three tables. It
does not start the app on the result, nor practise the steps above by hand, so
still run them against a scratch database once a quarter and write the date
here:

| Date | Dump | Result |
|---|---|---|
| 2026-12-24 | Production (Neon), 3,723 titles, 7.6 MB, restored by the Backup workflow | Passed. `users`, `interaction_events` and `titles` have the same row counts as production; Postgres 18 on both sides, pgvector 0.8.6 in production and 1.0.0 in the scratch copy. |
| 2026-09-24 | 500 titles, 3 users, 120 interactions, 3 taste profiles | Passed. Row counts identical, `alembic_version` 20260923_0009 on both sides, 384-dimension embeddings intact, all seven indexes on `titles` rebuilt including the HNSW one, and both `ILIKE`/pg_trgm search and a `<=>` nearest-neighbour query ran on the restored copy. |

---

## 6. A secret leaked

1. **Rotate first, investigate second.**
   - `JWT_SECRET` — change it in Render. Every existing access token and every
     signed history cursor becomes invalid, so everyone is signed out. That is
     the intended effect.
   - `TMDB_API_KEY` — revoke at themoviedb.org, set the new one, redeploy.
   - `ORIGIN_SECRET` — no downtime if done in this order: in Render set
     `new,old` and wait for the deploy; in Vercel set `new` and redeploy the
     site; in Render set `new` alone. Open tabs are not affected.
   - Database — rotate the password in Render; it updates `DATABASE_URL` and
     restarts the service.
2. Check whether it ever reached git: `git log -p --all -S '<the secret>'`.
   Rewriting history is only worth it if the answer is yes *and* the repository
   is public — rotation is what actually fixes it either way.
3. If user data may have been reached, say so to the people affected. The
   privacy policy promises nothing about breaches that this does not keep.

---

## 7. Under unexpected load

- **Redis down.** The cache degrades to in-process for 30 seconds at a time and
  keeps serving. Auth rate limiting fails *closed* — logins return 503 rather
  than going unlimited. That is deliberate.
- **Connection pool exhausted.** `pool_timeout` is 5 seconds, so requests fail
  fast instead of queueing. Raise `DB_POOL_SIZE` only while
  `WEB_CONCURRENCY * (DB_POOL_SIZE + DB_MAX_OVERFLOW)` stays under the host's
  connection limit (~97 on Render free).
- **TMDb rate limit.** Requests reach TMDb for three things: where to watch
  (`/where-to-watch` for a row of picks, at most 20 titles and six at a time, and
  `/titles/{id}/where-to-watch` for one film), the wider search, and adding a
  title. Where to watch is cached per title and region for 12 hours; if it is
  still being hit hard, raise `WATCH_PROVIDER_CACHE_TTL_SECONDS`. When TMDb does
  not answer, nothing errors: the page says the list didn't load.
- **One user hammering the API.** 120 requests a minute per IP, separate
  budgets for login and password reset, plus a per-account limit that a forged
  `X-Forwarded-For` cannot escape. See [SECURITY.md](SECURITY.md).
