# Handoff: Playbox audit and hardening (branch `Ares`)

## Update: second session on Ubuntu (2026-12-06), read this first

**State:** all work is committed on `Ares` (local). **It isn't pushed:** this machine has no GitHub credentials. Run `git push -u origin Ares` from a shell where you're signed in. `main` hasn't been touched.

**Done in this session** (details in `07-changes-applied.md`; ticked in `06-todo.md`):

| To-do | Result |
|---|---|
| T-01 | Verified on Ubuntu (`wasp build`, real Postgres, browser pass for every role). Fixed `wasp start` (missing `public/`), the mobile console tabs (only one was visible), and the favicon |
| T-04 | Atomic bookings, check-ins, check-outs, and payments (Postgres advisory locks). **Also fixed: checking out any booked guest returned a 500 in production** (`Booking` missing from `checkOutGuest` entities) |
| T-05 | The unpaid bills ledger no longer drops bills older than 7 days; the overview shows the outstanding total |
| T-03 | Team tab (roles, deactivate, reset password, create member without email), `/account` password change, forced change after a temporary password |
| T-06 | App-level rate limits and a per-account login lockout |
| T-07 | Audit log and Activity tab |
| T-08 | **Wasp 0.20.2 → 0.22.0** (audit 13 → 5) and Dependabot. 0.23+ is blocked by a root-route hydration error (see `05-improvements.md` §2.6) |
| T-09 | Per-phone cap on online bookings, staff bulk cancel by phone, optional Cloudflare Turnstile |
| T-10, T-14 | One capacity model: service units **and** venue-wide players, across bookings, walk-ins, and guests on the floor |
| T-11 | Check-in only on the booking day; `NO_SHOW` status |
| T-12 | UI fixes (form reset, customer sign-out, open-days text, check-out confirmation) |
| T-13 | Booking views: date range, search (name, phone, reference), status filter, paging |
| T-15 | Billing grace period and increment are configurable. **The defaults keep the old rule; the owner must choose** |
| T-16 | CI runs on PRs, with probe, audit, and server-bundle gates; public operations validated with zod |
| T-17 | `deploy/backup.sh`, `deploy/restore.sh`, `GET /health`, `deploy/OPERATIONS.md` |

**Owner actions now (no code):** everything under "Now" in `06-todo.md` still applies. Also:
1. **Deploy `Ares` through a reviewed PR (T-02).** Six new migrations apply automatically when the API starts.
2. After deploying, rotate the demo accounts with the new **Team** tab (steps under S-02 in `02-security-vulnerabilities.md`).
3. Apply the template changes to the live vhost by hand (rate limits, `server_tokens off`, the `location = /health` block).
4. Install the backup cron with an off-box copy, and add an uptime monitor on `/health` (`deploy/OPERATIONS.md`).
5. Choose the billing policy (Cafe setup → Billing) and the early check-in window (default 30 minutes).

**How to verify locally** (Ubuntu, Node 24 in `~/.local/node/bin`, Wasp CLI 0.22.0):
`wasp start db`, then `wasp db migrate-dev`, `wasp db seed`, and `wasp start`. Then run the API suites against the dev server: `npm run test:api`, `node --experimental-strip-types scripts/qa-probes.mjs` (all 28 pass), and `node scripts/{race,team,ratelimit,spam,capacity,bookings}-check.mjs`. For the browser pass, `npm i --no-save playwright-core`, then `node scripts/e2e-browser.mjs` (30 checks). The scripts read seeded local accounts from `.env.server` (`PLAYBOX_SEED_USERS=true`). Stop `wasp start` before running `wasp build`: it kills the dev server and can orphan Vite on port 3000.

---

## Original handoff (Windows session)
**Date:** 2026-12-06 · **From:** Claude session on Windows 11 · **To:** next session on Ubuntu 22.04 (same PC, dual boot)

## Why the work moved to Ubuntu

The project is a **Wasp 0.20** app. The Wasp CLI (`@wasp.sh/wasp-cli`) ships binaries for Linux and macOS only (`os: ["linux","darwin"]`), so Windows can't run `wasp build`, `wasp start`, or migrations. Installing it inside WSL was blocked by a permission rule against piping a remote install script into bash. Because of that, everything in this branch was verified **without** a real Wasp build:

- `scripts/api-smoke.mjs` ran against the real `operations.ts`, with `wasp/server` stubbed by a Node loader hook: **passes**.
- `scripts/qa-probes.mjs` (new, 20 probes) ran the same way. Results are below and in `03-qa-report.md`.
- `tsc --strict` passed on `operations.ts`, `AdminDashboard.tsx`, and `BookingPage.tsx`, with Wasp modules stubbed as `any`.
- Read-only checks ran against the live site (headers, role access with the three demo accounts, port exposure).

**Not yet verified, and the first thing to do on Ubuntu:** `npm run build` (Wasp compile and Vite build) and running the stack against a real Postgres.

## Getting the branch onto Ubuntu

All work is committed locally on branch `Ares` in `D:\playbox` and has **not** been pushed. Choose one option:

1. **Push from Windows first** (simplest): run `git push -u origin Ares`, then on Ubuntu run `git clone <origin> ~/playbox && cd ~/playbox && git checkout Ares`.
2. **Clone from the NTFS partition**: mount the Windows D: drive in Ubuntu, then run `git clone /media/$USER/<D-drive>/playbox ~/playbox -b Ares`. If the partition mounts read-only, Windows Fast Startup or hibernation is on: shut Windows down fully, or disable Fast Startup.

Work from an ext4 path such as `~/playbox`, not directly on the NTFS mount. Wasp and npm depend on symlinks and file permissions that NTFS handles poorly.

## Ubuntu setup (commands for the next session)

```sh
# Node 22 (README needs >= 22.12; CI uses 24.x)
curl -fsSL https://raw.githubusercontent.com/nvm-sh/nvm/v0.40.1/install.sh | bash
source ~/.bashrc && nvm install 22 && nvm alias default 22

# Wasp CLI, pinned to the version CI uses
npm install --global @wasp.sh/wasp-cli@0.20.2 && wasp version

# Docker is needed for `wasp start db` (dev Postgres)
sudo apt-get install -y docker.io && sudo usermod -aG docker $USER   # then log out and back in

cd ~/playbox
cp .env.server.example .env.server && cp .env.client.example .env.client
# Leave PLAYBOX_SEED_USERS=false locally, or set your own local-only passwords.
# Never reuse the production demo passwords in local files.

wasp start db            # terminal 1
wasp db migrate-dev      # terminal 2 (applies migrations/)
npm run seed
wasp start               # http://localhost:3000

npm run build            # Wasp and Vite production build: must pass
npm run test:api         # existing smoke test
node --experimental-strip-types scripts/qa-probes.mjs   # expected: 7 DEFECT lines (Q10–Q15, Q18), see below
```

A Python `.venv` was created at the repo root because you asked for one. It's git-ignored and **the project doesn't use Python**, so it can be ignored or deleted.

## What was done on this branch

See `07-changes-applied.md` for the full list. In short:

- **Fixed (Low severity):** strict input validation on bookings, walk-ins, and settings (time, date window, length limits, phone format, ISO currency); an invalid currency no longer crashes every page; public queries no longer write to the database; recording a payment twice is rejected; web security headers added and the nginx `add_header` inheritance bug fixed; CI actions pinned to commit SHAs; optional SSH host-key pinning; CI stops re-seeding demo accounts and fails the deploy if a port is published publicly.
- **Fixed (QA):** admin errors were shown as green "success" notices; the booking page kept a stale reference after a failed rebooking.
- **Template only (needs a manual step on the VPS):** nginx rate limiting for `/auth/*` and public bookings, plus `server_tokens off` in `deploy/https-vhost.conf`.

## Urgent items for the owner (no code needed)

1. **S-01, High: production is reachable over plain HTTP.** `http://72.62.247.199:8098` (web) and `:8099` (API) answer from the internet and bypass TLS. The repo's compose file already binds to `127.0.0.1`, so the VPS is most likely running containers from before commit `479afbe`. **Redeploy** (set the `PLAYBOX_SSH_PRIVATE_KEY` secret and rerun the workflow), then confirm with `curl -m5 http://72.62.247.199:8099/`, which should time out or be refused.
2. **S-02, High: rotate the demo passwords.** The Admin, Staff, and Customer passwords were shared in plaintext in chat, and they're also stored in `INITIAL_CREDENTIALS.txt` on the VPS. The app has no password-change UI and SMTP isn't configured, so rotating them needs a code change (TODO T-03) or a direct database or seed step. Delete `INITIAL_CREDENTIALS.txt` afterwards.
3. **Apply the nginx template changes on the VPS by hand** (rate limiting, `server_tokens off`). The steps are in `02-security-vulnerabilities.md` under S-03.

## Where to continue

Follow `06-todo.md` in order. The next code tasks are:

1. Verify the build on Ubuntu (T-01).
2. Booking race condition: transaction plus advisory lock (T-04, probe Q10).
3. Unpaid bills older than 7 days disappear from the console (T-05, probe Q18). This is a revenue-loss bug.
4. Password change and admin user management (T-03, needed for S-02).
5. App-level login rate limiting and an audit log (T-06, T-07).
6. Upgrade Wasp 0.20.2 to 0.26.x to clear the vulnerable dependency tree (T-08).

## Report index

| File | Contents |
|---|---|
| `01-environment-setup.md` | Toolchain findings and setup steps |
| `02-security-vulnerabilities.md` | 20 security findings with severity, evidence, fix, and status |
| `03-qa-report.md` | QA method, probe results, UI and code findings |
| `04-unimplemented-features.md` | Missing or half-built features |
| `05-improvements.md` | Improvements and how to implement them |
| `06-todo.md` | Ordered to-do list |
| `07-changes-applied.md` | Everything changed on `Ares`, with verification |
