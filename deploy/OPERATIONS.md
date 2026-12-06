# Playbox operations runbook

For whoever looks after the VPS. Commands assume the app lives in `~/projects/muqtu/playbox` and the
containers are named `playbox-db`, `playbox-api`, and `playbox-web` (see `docker-compose.yml`).

## Backups (F-19)

`deploy/backup.sh` writes a compressed `pg_dump` (custom format) to `~/backups/playbox/`, checks that it is
readable, keeps 14 days locally, and can copy each dump off the server.

**Every deploy** also runs `backup.sh` before starting the new containers (in `.github/workflows/deploy.yml`),
so there is always a dump from just before each set of migrations. If the backup fails, the deploy stops.

**Install once:**

```sh
mkdir -p ~/backups/playbox && chmod 700 ~/backups/playbox
crontab -e
# add (daily at 03:30 server time):
30 3 * * * BACKUP_COPY_CMD='rclone copy "$1" offsite:playbox-backups' $HOME/projects/muqtu/playbox/deploy/backup.sh >> $HOME/backups/playbox/backup.log 2>&1
```

- **Off-box copies matter.** A backup on the same disk doesn't survive losing the VPS. `BACKUP_COPY_CMD` receives the new file as `$1`. Any of `rclone copy "$1" remote:path`, `scp "$1" user@host:dir/`, or `aws s3 cp "$1" s3://bucket/` works. Leave it unset to keep local copies only.
- `RETENTION_DAYS` (default 14) controls local rotation. Set retention on the off-box side separately.
- Check it's working: `tail ~/backups/playbox/backup.log` should show a `backup ok` line for every day.

## Restore

```sh
cd ~/projects/muqtu/playbox
deploy/restore.sh ~/backups/playbox/playbox-YYYYMMDDTHHMMSSZ.dump --yes
```

The script refuses an unreadable dump. It stops `playbox-api`, drops and recreates the `playbox`
database, restores, and starts the API again. Sessions are restored with the data, so people stay signed
in unless the dump predates their session. Anything written after the dump was taken is lost.

**Restore drill (do it once a quarter):** take a fresh backup, restore it, and confirm the console works.
The drill was rehearsed on a local copy of the production stack on 2026-12-06: 17 bookings, one added,
restore, back to 17, API healthy, sign-in works.

## Health and uptime (F-20)

- `GET /health` returns `{"status":"ok","db":"ok"}`, or `503` when the API can't reach Postgres. It needs no
  login and reveals nothing else. The API container's Docker healthcheck uses it, so `docker ps` shows
  `unhealthy` if the database connection is lost.
- `deploy/https-vhost.conf` proxies `/health` to the API. On the VPS, add the `location = /health { … }` block
  to the live vhost (443 server) by hand, like the rate-limit changes, then run `sudo nginx -t && sudo systemctl reload nginx`.
- **Uptime monitor:** point a free external monitor (UptimeRobot, Better Stack, or similar) at
  `https://<domain>/health`. Check every 1–5 minutes, alert by email or SMS after 2 failures. Add a second check
  for `https://<domain>/` (the web container).

## Errors and logs

- API logs: `docker logs --since 1h playbox-api`. Errors from Wasp operations appear with stack traces.
- Who did what: the **Activity** tab in the admin console (audit log of bookings, payments, settings, team
  changes, sign-ins, and lockouts).
- Error tracking (optional): to get alerts for server errors, add Sentry (or similar) to the server through
  `src/server/middleware.ts` and put its DSN in `.env.production`. This isn't installed by default, because it
  needs an account.

## Routine checks

| When | What |
|---|---|
| Daily (automatic) | Backup cron; uptime monitor |
| Weekly | `tail ~/backups/playbox/backup.log`; `docker ps` shows all three containers healthy; Activity tab for anything unusual |
| Monthly | Review Dependabot PRs; `npm audit` in CI output |
| Quarterly | Restore drill (above); rotate the admin password |
