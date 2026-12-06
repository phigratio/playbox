# 02: Security vulnerabilities and flaws

**Scope:** every tracked file (server operations, auth config, client, Prisma schema and migrations, Docker, Nginx, GitHub Actions), `npm audit` of the lockfile, and **read-only** checks against the live deployment `playbox.72.62.247.199.nip.io` on 2026-12-06. Nothing on the live site was created, modified, or load-tested.

**Severity scale:** Critical (exploitable now, severe impact) · High · Medium · Low · Info.
**Status:** Fixed (on `Ares`) · Partial · Open · Manual (needs an action on the VPS or in GitHub).

## Summary

| ID | Severity | Finding | Status |
|---|---|---|---|
| S-01 | **High** | Production web and API reachable over plain HTTP on the public IP (ports 8098/8099), bypassing TLS and the proxy | Manual (redeploy); CI guard added |
| S-02 | **High** | Demo Admin/Staff/Customer accounts live in production; passwords stored in plaintext on the VPS and shared in chat; no way to rotate them in the app | Partial: CI stops re-seeding; rotation possible in-app after T-03 deploys (owner steps below) |
| S-03 | **High** | No brute-force protection on login, signup, or password reset | **Fixed in app** (T-06): per-IP limits and per-account lockout; nginx template still pending on the VPS |
| S-04 | Medium | Unauthenticated online booking with no throttling or per-phone cap, so capacity can be filled by a script (booking denial of service) | **Fixed** (T-06 per-IP limit, T-09 per-phone cap, bulk cancel, optional Turnstile) |
| S-05 | Medium | Booking race condition (check-then-insert without a lock) allows overbooking | **Fixed** (T-04) |
| S-06 | Medium | Vulnerable dependency tree from Wasp 0.20.2 (nodemailer, react-router, zod, express-side libraries, dev-only critical vitest/tinypool) | **In progress** (T-08): Wasp 0.22.0, 13 → 5 findings |
| S-07 | Medium | No audit trail for staff/admin actions (cancellations, payments, price changes) | **Fixed** (T-07) |
| S-08 | Medium | Web app missing CSP, anti-framing, and HSTS; nginx `add_header` inheritance bug dropped headers on all JS/CSS | Fixed; **full CSP now enforced** (T-23, needs deploy) |
| S-09 | Medium | Roles only assigned at signup from an env allowlist; no demotion, user management, or deactivation | **Fixed** (T-03) |
| S-10 | Low | SMTP not configured in production, so email verification and password reset can't work | Manual |
| S-11 | Low | Input-validation gaps: invalid times, past or far-future dates, unbounded name/notes/phone, junk phone values | Fixed |
| S-12 | Low | Admin-saved invalid currency code crashes the landing, booking, and admin pages (stored DoS) | Fixed |
| S-13 | Low | Anonymous slot query performs database writes (upserts default services) | Fixed |
| S-14 | Low | Recording a payment twice silently overwrote `paidAt` | Fixed |
| S-15 | Low | CI supply chain: actions referenced by mutable tags; SSH host key not verified | Fixed (fingerprint secret optional) |
| S-16 | Low | Nginx version disclosure (`Server: nginx/1.24.0 (Ubuntu)`) | Fixed in templates; Manual on host |
| S-17 | Low | Infrastructure details committed to the repo (VPS IP, SSH user, deploy path) | **Fixed on `Ares`** (T-26): moved to repository variables. **Owner must set them before the next deploy.** Older commits and these reports still mention them |
| S-18 | Low | Session token kept in `localStorage` (Wasp default), so any XSS means account takeover | Mitigated (no XSS found; CSP report-only added) |
| S-19 | Info | Third-party requests (Google Fonts, Unsplash) leak visitor IPs and add supply-chain surface | **Fixed** (T-23): fonts and the default hero image are self-hosted |
| S-20 | Info | Default request body limit of 10 MB on the proxy for a JSON-only API | Fixed in template (1 MB) |

### Controls verified as working (live)

- Customer session calling `get-admin-overview` gets **403**; anonymous gets **401**. A staff session gets data with `totalRevenue: null` (revenue hidden from staff); an admin session gets full analytics.
- Every staff/admin operation checks the role on the server (`requireStaff` / `requireAdmin`).
- Login returns the same 401 for an unknown user and a wrong password, so there's no user enumeration through login.
- CORS doesn't reflect foreign origins. The API sends Helmet headers (CSP, HSTS, XFO). Postgres port 5432 is not exposed. HTTP→HTTPS redirect is active on the domain.
- Signup can't set `role`: `userSignupFields` computes it from the email allowlist only.
- No XSS sinks: no `dangerouslySetInnerHTML`, and all user content is rendered as React text. The hero image URL is restricted to `https://`.

---

## Details

### S-01: Plain-HTTP exposure of production (High)

**Evidence:** From the internet, `http://72.62.247.199:8098/` returns 200 (web) and `http://72.62.247.199:8099/operations/get-public-cafe-data` returns 200 (API). `/auth/email/login` on 8099 accepts requests over cleartext HTTP.
**Impact:** Passwords and session tokens can be sent unencrypted if anyone uses or is phished to those URLs. Any proxy-level control (rate limits, headers, IP logging) is bypassed.
**Cause:** `docker-compose.yml` on `main` binds `127.0.0.1:8098/8099`, but the running containers predate that change. Deployment is skipped while the `PLAYBOX_SSH_PRIVATE_KEY` secret is missing. Docker-published ports also bypass UFW.
**Fix:** Redeploy with the current compose file. CI now **fails the deploy** if any Playbox container publishes a non-loopback port. As defence in depth, add `DOCKER-USER` iptables rules or bind Docker's default IP to 127.0.0.1 (`"ip": "127.0.0.1"` in `/etc/docker/daemon.json`).

### S-02: Demo accounts and credential handling (High)

**Evidence:** The workflow creates `admin@example.com`, `staff@example.com`, and `guest@example.com` on first deploy (`PLAYBOX_SEED_USERS=true`) and writes their passwords to `~/projects/muqtu/playbox/INITIAL_CREDENTIALS.txt`. All three logins work on the live site. The passwords were shared in plaintext in a chat session. `example.com` can't receive mail and SMTP is a placeholder, so password reset can't be used to rotate them.
**Impact:** Anyone holding the chat log or a copy of that file has full admin access to production (bookings with customer names and phone numbers, revenue, settings).
**Fixed on `Ares`:** CI flips `PLAYBOX_SEED_USERS` to `false` after the first seed and warns while `INITIAL_CREDENTIALS.txt` exists.
**Still needed:** (1) Implement password change and admin password reset (TODO T-03), or rotate with a one-off script using `updateAuthIdentityProviderData` from `wasp/server/auth`. (2) Create real owner and staff accounts on real mailboxes. (3) Delete or demote the demo accounts. (4) Delete `INITIAL_CREDENTIALS.txt`.
**T-03 (on `Ares`) makes rotation possible from the UI. Once deployed:** (1) sign in as the demo admin, open **Team**, then **Add a team member** with the owner's real email and role Admin, and note the one-time password; (2) sign in as the owner and set a password on **My account**; (3) in **Team**, **Deactivate** `admin@example.com`, `staff@example.com`, and `guest@example.com` (this also ends their sessions); (4) add real staff accounts the same way; (5) delete `INITIAL_CREDENTIALS.txt` on the VPS.

### S-03: No brute-force protection (High)

Wasp 0.20 has no login throttling, and nothing sits in front of `/auth/email/login`, `/auth/email/signup`, or `/auth/email/request-password-reset`.
**Fixed in template:** `deploy/https-vhost.conf` now defines `limit_req_zone … zone=playbox_auth rate=10r/m` (burst 10) on `/auth/*`, with `/auth/me` exempt because it runs on every page load, and returns 429.
**Manual step:** Certbot edits the installed vhost in place, so the workflow only copies the template on first install. On the VPS, copy the two `limit_req_zone` lines to the top of `/srv/infra/nginx/sites-available/playbox` and the `limit_req` lines into the `^~ /auth/` location of the **443** server block. Add the `location = /auth/me` block, then run `sudo nginx -t && sudo systemctl reload nginx`.
**Still needed (app level, T-06):** A per-account lockout or exponential backoff in a Wasp `server.middlewareConfigFn`. Proxy throttling alone is bypassed while S-01 is open, and it can't detect distributed guessing against one account.
**Status: app-level protection added on `Ares` (T-06).** `src/server/middleware.ts` (Wasp `middlewareConfigFn`) adds per-IP token buckets: login 10/min; signup, password-reset request, reset, and change-password 5 per 10 min; email verification and public booking 10 per 10 min. It also adds a per-account lockout: 5 failed passwords within 15 minutes lock the email for 15 minutes, stored in the `LoginThrottle` table, and an admin password reset unlocks it. `X-Real-IP` is trusted only from loopback or private peers. It returns 429 with `Retry-After`. Verified by `scripts/ratelimit-check.mjs`. The nginx template is still recommended as a first layer. Trade-off: anyone who knows an email can lock that account for 15 minutes. The owner can unlock it with a password reset.

### S-04: Booking spam / capacity DoS (Medium)

`createBooking` is public, so any script can reserve every unit of every service for 90 days. **Partial fix:** strict validation and the 90-day window (S-11), plus the nginx `playbox_public_write` zone (20 req/min per IP) on `/operations/create-booking` in the template.
**Still needed (T-09):** a maximum number of upcoming ONLINE bookings per phone number, optional phone OTP or CAPTCHA (Turnstile/hCaptcha), and a staff view to bulk-cancel spam.
**Status: Fixed on `Ares` (T-09).** At most 3 upcoming online bookings per phone number. Numbers are matched on their last 10 digits, so local and +880 forms count together; staff phone bookings are exempt. Enforced under a per-phone advisory lock, so concurrent requests can't exceed it. Staff can **cancel every upcoming booking for a number** from the Bookings tab, and it's audited. **Optional Cloudflare Turnstile:** set `TURNSTILE_SECRET_KEY` on the server and `REACT_APP_TURNSTILE_SITE_KEY` at client build time. The report-only CSP already allows `challenges.cloudflare.com`. Verified with Cloudflare's test keys (the always-pass key books; the always-fail key and a missing token are rejected). Phone OTP isn't implemented.

### S-05: Overbooking race condition (Medium)

`findSlot()` reads bookings and `Booking.create()` inserts later, with no transaction. Probe Q10 shows two concurrent requests both succeed on a 1-unit service.
**Fix (T-04):** wrap the check and the insert in `prisma.$transaction` and take `pg_advisory_xact_lock(hashtext(serviceId || bookingDay))` first. Do the same for walk-in check-in. Details are in `05-improvements.md`.
**Status: Fixed on `Ares` (T-04).** `withExclusiveLock()` in `operations.ts` takes `pg_advisory_xact_lock(hashtextextended('playbox:booking:<service>:<day>', 0))` inside an interactive transaction for online and phone bookings, re-confirming a cancelled booking, walk-ins, and booking check-ins. A per-visit lock covers check-out and payment. Verified on real Postgres by `scripts/race-check.mjs`: before the fix, 20 concurrent requests booked a 1-unit room 2, 7, and 6 times; after it, exactly once on every run.

### S-06: Vulnerable dependencies (Medium)

From `npm audit --package-lock-only` (16 findings: 3 critical, 7 high, 4 moderate, 2 low):

| Package (locked) | Severity | Runtime? | Notes |
|---|---|---|---|
| nodemailer 6.10.1 | High | **Server** (email) | SMTP command injection, addressparser DoS, recipient-domain bypasses |
| react-router 6.30.6 | High | **Client** | Open redirect and ReDoS advisories; the app passes no user-controlled redirects, so low practical risk |
| zod 3.25.76 | High | Server | Memory exhaustion on oversized collections |
| morgan ≤1.12.0 | Moderate | Server logging | Log forging |
| vitest 1.6.1, tinypool 0.8.4 | Critical | Dev only | Not shipped to production |
| vite, esbuild, vite-node, nodemon, semver | High/Moderate | Dev only | Dev server issues |
| cookie / msw | Low | Dev/test | |

All of these come from the Wasp 0.20.2 SDK. **Fix (T-08):** upgrade Wasp to 0.26.x following the Wasp migration guides one minor version at a time, then re-run the audit. Don't run `npm audit fix --force`: it would break the Wasp-managed workspaces.

### S-07: No audit trail (Medium)

Cancelling bookings, marking bills paid, and changing prices or settings record no actor. In a cash business that makes theft or mistakes untraceable. **Fix (T-07):** add an `AuditLog` model (actor id and email, action, entity, entity id, JSON diff, timestamp), write it in each staff/admin action, and add an admin "Activity" tab.
**Status: Fixed on `Ares` (T-07).** `AuditLog` table; `src/server/audit.ts` writes inside the same transaction as the change wherever the change is locked. Covered: bookings (online, phone, cancel, re-confirm), check-in (booking or walk-in), snack charges, check-out with bill, payment, settings (field diff), services and menu (create, update, show or hide with diff), team actions (role, deactivate or reactivate, reset, create, own password change), staff and admin sign-ins (`onAfterLogin`), and account lockouts. Passwords are never logged. The admin **Activity** tab filters by category and pages back 50 entries at a time. There's no retention limit yet (see F-04 notes).

### S-08: Web security headers (Medium, fixed)

**Live evidence:** HTML had only `nosniff` and `Referrer-Policy`, and `/assets/*.js|css` had **neither**. Nginx stops inheriting `add_header` once a location declares its own, and the asset location set `Cache-Control`. That location also emitted two `Cache-Control` headers (`expires` plus `add_header`).
**Fix:** `deploy/security-headers.conf` is included at server level and in every location that adds headers. It adds `X-Frame-Options: DENY`, an enforced CSP (`frame-ancestors 'none'; object-src 'none'; base-uri 'self'; form-action 'self'`), `Permissions-Policy`, `COOP`, HSTS (1 year), and a full **report-only** CSP. `index.html` is now `no-cache`. The duplicate `expires` was removed. After deploying, watch the browser console for CSP violations, then promote the report-only policy to enforced.
**Update (T-23):** the full policy is now **enforced**: `default-src 'self'`; scripts and frames only from self and Cloudflare Turnstile; `font-src 'self'`; `img-src 'self' https: data:` (the hero image can be any HTTPS URL); `connect-src 'self'` plus Turnstile. There are no inline scripts in the build. Verified on the production containers: every e2e check passes with no CSP violation in the console.

### S-09: Role management (Medium)

Roles are set once at signup from `ADMIN_EMAILS`/`STAFF_EMAILS`. Removing an address doesn't demote it, nobody can be deactivated, and production defaults list `example.com` addresses. **Fix (T-03):** an admin "Team" tab with list, role change (blocking self-demotion of the last admin), deactivate (delete sessions plus a `disabled` flag checked in `requireStaff`), and password reset.
**Status: Fixed on `Ares` (T-03).** Team tab: list, role change, deactivate or reactivate, reset password, create member. Admins can't change their own role or status, and at least one active admin always remains. Deactivation ends sessions and is enforced at login (`onBeforeLogin`) and in `requireStaff`/`requireAdmin`.

### S-10: SMTP not configured (Low)

The workflow writes `SMTP_HOST=127.0.0.1`, `SMTP_PORT=25`, and placeholder credentials. Verification and reset emails can't be delivered, so new staff can't sign up and nobody can recover an account. Configure a transactional provider and change `fromField` in `main.wasp` from `hello@playbox.local` to a verified sender.

### S-11 to S-14: Input-validation and integrity fixes (Low, fixed)

| Probe | Before | After |
|---|---|---|
| Q01 | `startTime "12:60"` stored | strict `HH:MM` (00–23:00–59) |
| Q02/Q03 | past dates and year 2999 accepted | today through +90 days (cafe timezone) |
| Q04 | 10,000-char name or notes | name ≤ 80, notes ≤ 500, phone ≤ 32 |
| Q05 | phone `abcdef` | digits, spaces, `+-().` only, at least 6 digits |
| Q06 | `units=1.5` accepted | integer required |
| Q07 | currency `ZZZZ` saved, then `Intl.NumberFormat` throws on every page | ISO 4217 3-letter code that `Intl` accepts |
| Q08 | opening time `09:75` | strict `HH:MM` |
| Q09 | 5,000-char cafe phone | same phone rules |
| Q16 | paying twice overwrote `paidAt` | 409 "already recorded" |
| Q17 | anonymous `get-available-slots` upserted a service | read-only fallback to built-in defaults |

### S-15: CI supply chain (Low, fixed)

All six actions are pinned to full commit SHAs (tag kept as a comment). `scp-action` and `ssh-action` take `fingerprint: ${{ secrets.PLAYBOX_SSH_FINGERPRINT }}`. **Manual:** add that secret (the output of `ssh-keyscan -t ed25519 <host> | ssh-keygen -lf -`, SHA256 value). While it's empty, behaviour is unchanged (no verification).

### S-16 to S-20

- **S-16:** `server_tokens off` added to both nginx templates. Apply it to the host nginx manually.
- **S-17:** Move the IP, SSH user, and paths into GitHub repository variables (the workflow already reads `vars.*`) and remove the defaults from the workflow and README.
- **S-18:** Keep CSP strict (S-08), and never render user HTML.
- **S-19:** Self-host the fonts (e.g. `@fontsource/dm-sans`, `@fontsource/barlow-condensed`) and serve a local default hero image.
- **S-20:** `client_max_body_size 1m` in the template.
