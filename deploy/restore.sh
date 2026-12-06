#!/bin/sh
# Restore a Playbox Postgres backup made by deploy/backup.sh (F-19, T-17). DESTRUCTIVE: replaces the database.
#   deploy/restore.sh /path/to/playbox-YYYYMMDDTHHMMSSZ.dump --yes
# Stops the API, recreates the "playbox" database, restores the dump, then starts the API again.
set -eu

DUMP="${1:-}"
CONFIRM="${2:-}"
DB_CONTAINER="${DB_CONTAINER:-playbox-db}"
API_CONTAINER="${API_CONTAINER:-playbox-api}"

if [ -z "$DUMP" ] || [ ! -f "$DUMP" ]; then echo "usage: $0 <dump-file> --yes" >&2; exit 2; fi
if [ "$CONFIRM" != "--yes" ]; then
  echo "This replaces the live database with $DUMP. Re-run with --yes to continue." >&2
  exit 2
fi

docker exec -i "$DB_CONTAINER" pg_restore --list < "$DUMP" > /dev/null   # refuse unreadable dumps before touching anything
echo "Stopping $API_CONTAINER…"
docker stop "$API_CONTAINER" > /dev/null
trap 'echo "Starting $API_CONTAINER…"; docker start "$API_CONTAINER" > /dev/null' EXIT

docker exec "$DB_CONTAINER" psql -U playbox -d postgres -v ON_ERROR_STOP=1 -c 'DROP DATABASE IF EXISTS playbox WITH (FORCE);' -c 'CREATE DATABASE playbox OWNER playbox;'
docker exec -i "$DB_CONTAINER" pg_restore -U playbox -d playbox --no-owner --no-privileges --exit-on-error < "$DUMP"
echo "$(date -u +%FT%TZ) restore ok from $DUMP"
