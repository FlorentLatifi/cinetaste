#!/usr/bin/env bash
#
# Accounts, onboarding and engagement from an encrypted backup.
#
# Restores the copy into a throwaway Postgres that only this machine can reach,
# runs engagement_report on it, and removes the container again. Production is
# never contacted, and the decrypted dump is never written to disk.
#
#   tools/launch_numbers.sh cinetaste-<stamp>.dump.gpg --since 2026-12-28
#
# Run it from backend/ with the virtual environment active. It asks for
# BACKUP_PASSPHRASE; everything after the file goes to engagement_report.
# Where the file comes from: docs/RUNBOOK.md, "The weekly backup".

set -euo pipefail

BACKUP="${1:-}"
if [ ! -f "$BACKUP" ]; then
  echo "Usage: tools/launch_numbers.sh <backup.dump.gpg> [--since YYYY-MM-DD]" >&2
  exit 2
fi
shift

for tool in docker gpg python; do
  command -v "$tool" >/dev/null || { echo "$tool is not on PATH." >&2; exit 2; }
done

# The same image the Backup workflow restores into: not older than production.
IMAGE="pgvector/pgvector:1.0.0-pg18"
NAME="cinetaste-launch-numbers-$$"

if [ -z "${BACKUP_PASSPHRASE:-}" ]; then
  read -rsp "Backup passphrase: " BACKUP_PASSPHRASE
  echo
fi

# --rm drops the container's anonymous volume too, so no personal data stays.
trap 'docker stop "$NAME" >/dev/null 2>&1 || true' EXIT
docker run -d --rm --name "$NAME" -e POSTGRES_PASSWORD=scratch -e POSTGRES_DB=restored \
  -p 127.0.0.1::5432 "$IMAGE" >/dev/null

# Over TCP: during first start the image runs a temporary server on the socket.
for _ in $(seq 60); do
  docker exec "$NAME" pg_isready -q -h 127.0.0.1 -U postgres -d restored && break
  sleep 1
done

gpg --batch --quiet --pinentry-mode loopback --passphrase-fd 3 --decrypt "$BACKUP" \
  3<<<"$BACKUP_PASSPHRASE" |
  docker exec -i "$NAME" pg_restore -U postgres --dbname=restored \
    --no-owner --no-privileges --exit-on-error

PORT="$(docker port "$NAME" 5432/tcp | head -1 | sed 's/.*://')"
# The settings insist on a JWT secret; the report never uses it.
DATABASE_URL="postgresql+asyncpg://postgres:scratch@localhost:$PORT/restored" \
  JWT_SECRET="unused-by-the-report-but-required-by-settings" \
  APP_ENV=development PYTHONUTF8=1 \
  bash -c '# A copy taken before a newer migration lacks columns the report reads.
    python -m alembic upgrade head >&2 && python -m app.scripts.engagement_report "$@"' _ "$@"
