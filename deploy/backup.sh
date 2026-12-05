#!/bin/sh
# Nightly Postgres backup for Playbox (F-19, T-17).
#   deploy/backup.sh [BACKUP_DIR]
# Env: BACKUP_DIR (default ~/backups/playbox), RETENTION_DAYS (default 14), DB_CONTAINER (default playbox-db),
#      BACKUP_COPY_CMD: optional command run with the new file as $1, to copy it off the server, e.g.
#      'rclone copy "$1" remote:playbox-backups' or 'scp "$1" backup@host:playbox/'.
# Cron (daily 03:30 server time):
#   30 3 * * * /home/<user>/projects/muqtu/playbox/deploy/backup.sh >> /home/<user>/backups/playbox/backup.log 2>&1
set -eu

BACKUP_DIR="${1:-${BACKUP_DIR:-$HOME/backups/playbox}}"
RETENTION_DAYS="${RETENTION_DAYS:-14}"
DB_CONTAINER="${DB_CONTAINER:-playbox-db}"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
FILE="$BACKUP_DIR/playbox-$STAMP.dump"

umask 077
mkdir -p "$BACKUP_DIR"

# Custom-format dump (compressed, restorable table by table with pg_restore). Written to a temp name first
# so a failed or partial dump never looks like a good backup.
docker exec "$DB_CONTAINER" pg_dump -U playbox -d playbox --format=custom --no-owner --no-privileges > "$FILE.partial"
# Integrity check: pg_restore must be able to read the table of contents.
docker exec -i "$DB_CONTAINER" pg_restore --list < "$FILE.partial" > /dev/null
mv "$FILE.partial" "$FILE"
echo "$(date -u +%FT%TZ) backup ok: $FILE ($(du -h "$FILE" | cut -f1))"

if [ -n "${BACKUP_COPY_CMD:-}" ]; then
  sh -c "$BACKUP_COPY_CMD" backup-copy "$FILE"
  echo "$(date -u +%FT%TZ) off-box copy ok"
fi

# Rotation: keep RETENTION_DAYS days of local dumps (never deletes the one just written).
find "$BACKUP_DIR" -maxdepth 1 -name 'playbox-*.dump' -type f -mtime +"$RETENTION_DAYS" ! -name "$(basename "$FILE")" -print -delete
find "$BACKUP_DIR" -maxdepth 1 -name 'playbox-*.dump.partial' -type f -mmin +120 -delete
