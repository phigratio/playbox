# 07: Changes applied on branch `Ares`

## Server: `src/server/operations.ts`
- New helpers: `parseClock` (strict 24-hour `HH:MM`), `isValidPhone` (≤ 32 chars, `+ - ( ) .` and spaces, at least 6 digits), `isSupportedCurrency` (3 letters and accepted by `Intl`), `isWithinBookingWindow` (today through +90 days in cafe time). Limits: name 80, phone 32, notes 500.
- `findSlot`: rejects dates outside the booking window and invalid `startTime`.
- `createBookingRecord`: validates name length, phone format, and notes length.
- `getAvailableSlots`: integer `units`; returns no slots outside the window; **no longer writes** to the DB (`getService(..., persistStarter = false)`).
- `checkInGuest`: name length and optional phone format for walk-ins.
- `markVisitPaid`: 409 if already paid.
- `updateCafeSettings`: strict times, ISO currency (uppercased), and phone validation.

## Client
- `AdminDashboard.tsx`: notices carry an explicit `success`/`error` tone instead of matching words (errors were shown green). Errors use `role="alert"`. Inputs have `maxLength` matching the server, phone fields use `type="tel"`, and the currency field takes exactly 3 letters.
- `BookingPage.tsx`: clears the previous reference on each submit; `maxLength` on name and phone.

## Deployment
- `deploy/security-headers.conf` (new): XFO DENY, enforced anti-framing CSP, report-only full CSP, HSTS, Permissions-Policy, COOP, nosniff, Referrer-Policy.
- `deploy/nginx.conf`: includes the header snippet in every location (fixes the `add_header` inheritance bug); `server_tokens off`; `index.html` set to `no-cache`; duplicate `expires` removed.
- `Dockerfile.web`: copies the header snippet.
- `deploy/https-vhost.conf` (template, applied by hand on the VPS): `limit_req` zones for `/auth/*` and `/operations/create-booking`, `/auth/me` exempt, `server_tokens off`, body limit 1 MB.
- `.github/workflows/deploy.yml`: actions pinned to commit SHAs; optional `PLAYBOX_SSH_FINGERPRINT` host-key pinning; `PLAYBOX_SEED_USERS` turned off after the first seed; warning while `INITIAL_CREDENTIALS.txt` exists; **deploy fails if a container publishes a non-loopback port**.

## Tooling
- `scripts/qa-probes.mjs` (new): 20 regression probes (see `03-qa-report.md`).
- `.gitignore`: `.venv/`.
- `reports/`: these reports.

## Verification performed

| Check | Result |
|---|---|
| `scripts/api-smoke.mjs` (Wasp stubbed) | ✅ passes |
| `scripts/qa-probes.mjs` | ✅ 11 defects fixed; 7 known open (Q10–Q15, Q18); controls Q19–Q20 ok |
| `tsc --strict` on changed TS/TSX (Wasp stubbed) | ✅ no errors |
| Port-exposure grep against sample `docker port` output | ✅ flags `0.0.0.0` and `[::]`; passes `127.0.0.1` and no ports |
| `wasp build` + `npm run build:web` + server `bundle` (Ubuntu, Node 24.23, Wasp 0.20.2) | ✅ passes (T-01) |
| `wasp db migrate-dev` on a fresh Postgres | ✅ both migrations apply; schema in sync |
| `scripts/e2e-browser.mjs` (real stack, headless Chrome, all roles and tabs) | ✅ 22/22 (T-01) |
| Production containers built and run locally (`docker compose up --build` with throwaway secrets): `nginx -t`, headers, SPA fallback, seed, only loopback ports published, every suite incl. e2e 29/29 | ✅ (2026-12-06, see "Local production-stack verification") |

## Behaviour changes to note in review
- Online and phone bookings more than 90 days ahead are now rejected (`MAX_BOOKING_DAYS_AHEAD` in `operations.ts`).
- Phone numbers containing letters are rejected. Existing stored data isn't migrated or changed.
- After the first deploy, CI no longer re-asserts demo account roles on each deploy.

## T-01: Ubuntu verification (2026-12-06)
- **Build:** `wasp build`, the Vite web build, and the server Rollup bundle all pass. The only warning is Vite's 597 kB single-chunk notice (see `05-improvements.md`).
- **Database:** `wasp start db`, then `wasp db migrate-dev` (both migrations apply, no drift), then `wasp db seed`.
- **`scripts/qa-probes.mjs`:** sets dummy env defaults before importing. On Windows the script ran against a stub, but once `.wasp/out` exists the real SDK validates env vars on import and crashed. The result is unchanged: 7 known DEFECT lines (Q10–Q15, Q18).
- **`public/favicon.svg`** plus a `head` link in `main.wasp`. `wasp start` crashed with `"public": can't watch what isn't there!` because the repo had no `public/` directory, and every page also logged a `/favicon.ico` 404.
- **`src/client/Main.css`:** on phones (≤ 650 px), each console tab was as wide as the screen, so staff saw only one tab and nothing hinted that the others existed (U21). Added `width:auto` to the mobile tab rule. This bug predates `Ares`.
- **`scripts/e2e-browser.mjs`** (new): a headless-Chrome pass over the landing and booking pages and every console tab as Admin, Staff, and Customer. It covers the phone booking, the invalid-phone error notice, walk-in, snack, check-out, paid, add or hide a service, save settings, add a snack, and role gating. Run `npm install --no-save playwright-core` first. It reads the seed accounts from `.env.server`.
- No regressions from the `Ares` changes were found.

## T-04: atomic booking and floor actions (2026-12-06)
- **`operations.ts` `withExclusiveLock(context, key, work)`:** when the operation's entities are the real Prisma client (Wasp passes `prisma.<model>` directly), `work` runs in `prisma.$transaction` after `pg_advisory_xact_lock(hashtextextended(key, 0))`, with transaction-bound entity delegates. In unit tests with stubbed entities it falls back to an in-process mutex.
- **Lock keys:** `playbox:booking:<serviceId>:<YYYY-MM-DD>` covers online and phone bookings, re-confirming a cancelled booking, walk-ins (today), and booking check-ins (today). `playbox:visit:<id>` covers check-out and mark-paid. Each locked section re-reads its rows, so a double click or two staff devices can't create two visits, two bills, or two payments.
- **`updateBookingStatus`:** re-confirming a `CANCELLED` booking now runs the same locked capacity check (Q21).
- **`main.wasp`:** `checkOutGuest` now declares `Booking`. Without it, **every check-out of a booked guest returned a 500** after the bill was written, leaving the booking stuck in `CHECKED_IN` (Q22). This was also on `main` and in production.
- **`scripts/qa-probes.mjs`:** gives each operation only its declared entities (U24). New probes Q21 and Q22.
- **`scripts/api-smoke.mjs`:** the walk-in fixture now stubs `CafeSettings`; removed the duplicate `currency` key (U14).
- **`scripts/race-check.mjs`** (new): concurrent requests against the running server and real Postgres (bookings, walk-ins, double check-in, double check-out, double payment).
- **`scripts/e2e-browser.mjs`:** the staff walk-in step now checks out and settles its own visit, so the pass can be re-run.
- **Verified:** probes (Q10, Q21, Q22 ok; remaining DEFECTs Q11–Q15, Q18), `test:api`, `race-check` (5/5 PASS), e2e 22/22 twice in a row.

## T-05: unpaid bills ledger (2026-12-06)
- **`getAdminOverview`:** two extra queries with no date window: active visits (`checkOutAt: null`, oldest first) and unpaid checked-out bills (oldest first). It returns `activeVisits`, `unpaidVisits`, and `outstanding { count, total, oldestCheckOutAt }`. The 7-day `visits` list now only feeds the analytics. A shared `presentVisit()` converts Decimal fields to numbers.
- **`AdminDashboard.tsx`:** "On the floor" and "Unpaid bills" use the new lists. Each bill shows its check-out time, with a date if it isn't from today. The unpaid panel header shows the count and total. The overview shows an amber banner when anything is outstanding ("BDT 1,060 outstanding across 3 unpaid bills, oldest from 26 Nov…"), with a link to Floor & bills.
- **Verified:** a 10-day-old unpaid bill inserted directly into Postgres appears for Admin and Staff, both through the API and in the UI. Q18 now passes. e2e 22/22.

## T-03: team, roles, and passwords (2026-12-06)
- **Schema** (`migrations/20261206210000_add_user_access_controls`): `User.disabled`, `User.disabledAt`, `User.mustChangePassword`. Also backfills `User.email` from the email auth identity for accounts created by signup, which never stored it.
- **`src/server/access.ts`** (new): `requireUser`, `requireStaff`, and `requireAdmin` reject deactivated accounts. `operations.ts` uses them.
- **`src/server/authHooks.ts`** (new) via `onBeforeLogin` in `main.wasp`: deactivated accounts get a 403 after password verification.
- **`src/server/team.ts`** (new): `listTeam`, `setUserRole`, `setUserDisabled`, `resetUserPassword`, `createTeamMember`, and `changeOwnPassword`.
  - Admins can't act on their own role or status, and at least one active admin always remains.
  - Deactivating, resetting, or changing a password deletes all of that user's sessions.
  - Resetting and creating return a 20-character one-time password, shown once. The user then has `mustChangePassword` set until they change it.
  - New passwords need 12–128 characters with a letter and a number. The current password is verified with Wasp's argon2 `verifyPassword`, which Wasp 0.20 marks as private API, so re-check it in T-08.
- **`userSignupFields.ts`:** signup now stores `email` on `User`.
- **UI:** an admin **Team** tab (list, role select, Reset password, Deactivate/Reactivate with confirmations, Add a team member with a one-time password box); a **My account** link in the console; **`/account`** (`AccountPage.tsx`) for every signed-in role, to change the password; a console banner while on a temporary password.
- **Tests:** `scripts/team-check.mjs` (new, 20 API checks on the real stack); `scripts/e2e-browser.mjs` adds Team create → member signs in with the one-time password → forced change → re-login (27/27). `scripts/ts-resolve.mjs` (new) lets the Node test scripts import TS files that use extensionless imports.
- **Fix:** the T-05 overview banner failed Wasp's SDK type-check (`data` possibly undefined). Vite doesn't type-check, so the browser pass didn't catch it. From now on `wasp build` runs before every commit.

## T-06: app-level rate limiting and account lockout (2026-12-06)
- **`src/server/middleware.ts`** (new), registered through `app.server.middlewareConfigFn` in `main.wasp`. It runs once per request on `/auth/*` and `/operations/*`, after JSON body parsing.
  - **Per-IP token buckets (POST):** `/auth/email/login` 10/min; `signup`, `request-password-reset`, `reset-password`, and `/operations/change-own-password` 5 per 10 min; `verify-email` and `/operations/create-booking` 10 per 10 min. Over the limit returns `429` with `Retry-After` and a readable message.
  - **Client IP:** `X-Real-IP` is honoured only when the TCP peer is loopback or private (nginx through the Docker bridge). Direct clients are keyed by their socket address and can't spoof it.
  - **Account lockout:** after 5 `401`s for an email within 15 minutes, that email gets `429` for 15 minutes, even with the right password. A successful sign-in clears the count, and `400`/`403` don't count. Stored in the new `LoginThrottle` table (`migrations/20261206220000_add_login_throttle`). An admin password reset also clears it.
  - Fails open (logs and continues) if the throttle table can't be reached.
- **Tests:** `scripts/ratelimit-check.mjs` (new): IP limit, per-account lockout across IPs, count reset on success, booking limit. `scripts/api-smoke.mjs` unit-checks the IP trust rules and the token bucket. `scripts/test-client-ip.mjs` (new) gives test requests distinct client IPs. `e2e-browser.mjs` injects one per browser context, on API requests only.
- **Verified:** ratelimit-check all pass; the login form shows the lockout message; race-check, team-check, smoke, probes, and e2e 27/27 (twice) still pass.

## T-07: audit log and Activity tab (2026-12-06)
- **Schema:** `AuditLog` (`migrations/20261206230000_add_audit_log`): actor id, email, and role; dotted `action`; `entity` and `entityId`; a one-line `summary`; JSON `details`; indexes on time, entity, and action.
- **`src/server/audit.ts`** (new): `audit(context, entry, entities)` writes through the transaction-bound delegate inside `withExclusiveLock`, so a rolled-back booking or check-in leaves no row. When an operation forgot to declare `AuditLog` it falls back to the global client, and it skips entirely with test stubs. `changedFields()` produces from/to diffs.
- **`src/server/db.ts`** (new): `withExclusiveLock` and `usesRealDb`, moved out of `operations.ts`.
- **Logged:** `booking.create.online|phone`, `booking.cancel|confirm`, `visit.checkin.booking|walkin`, `visit.snack`, `visit.checkout` (bill breakdown), `visit.paid` (amount), `settings.update` (changed fields only; unchanged saves write nothing), `service.create|update`, `snack.create|update`, `user.role|disable|enable|passwordReset|create|passwordChange`, `auth.login` (staff and admin, via `onAfterLogin`), and `auth.lockout` (with client IP, from the rate-limit middleware). Passwords are never recorded.
- **UI:** admin **Activity** tab: newest first, colour-coded by area, a category filter, and "Show older". Switching tabs now clears stale notices and the one-time password box.
- **Tests:** probe Q23 (a staff and admin flow must produce the expected audit actions, each with an actor). e2e step checks this run's actions appear with the admin as actor and that the filter works (28/28). In the real DB, all 18 action types were recorded with actors after the suites ran.

## T-08 (partial): Dependabot (2026-12-06)
- **`.github/dependabot.yml`:** weekly grouped updates for GitHub Actions, and root npm dependencies except the ones pinned by Wasp (react, react-dom, react-router(-dom), vite, typescript, prisma), which move with the Wasp upgrade. It only runs once the file reaches the default branch.
- The Wasp upgrade itself is deferred. The plan is in `05-improvements.md` §2.6.

## T-09: booking anti-spam (2026-12-06)
- **Schema:** `Booking.phoneKey` (last 10 digits) with a `(phoneKey, bookingDay)` index. `migrations/20261207000000_add_booking_phone_key` backfills existing rows with the same rule.
- **Per-phone cap:** `createBooking` (ONLINE) refuses a 4th upcoming confirmed online booking for the same number with a 429 and "Call the cafe to book more". Staff phone bookings aren't capped. The count runs under an extra `playbox:phone:<key>` advisory lock. `withExclusiveLock` now accepts several keys and takes them in sorted order, so two callers can't deadlock.
- **`cancelBookingsByPhone`** (staff): cancels all upcoming, not-yet-checked-in confirmed bookings for a number in any format, audited as `booking.cancel.bulk`. UI: a "Spam clean-up" form under the phone-booking form, with a confirmation.
- **Optional Turnstile:** `src/client/Turnstile.tsx` (explicit render, single-use token reset after each submit; the submit button waits for a token) and `verifyTurnstile()` on the server (5 s timeout; 503 if Cloudflare can't be reached). Off unless both env vars are set. Both are documented in `.env.*.example`. `deploy/security-headers.conf` (report-only CSP) allows `challenges.cloudflare.com` for script and frame.
- **Tests:** probes Q24 and Q25; `scripts/spam-check.mjs` (new): cap with mixed phone formats, staff exemption, bulk cancel, anonymous refusal, 6 concurrent bookings giving exactly 3. Turnstile checked by hand with Cloudflare test keys (pass, fail, and missing token). race-check and e2e use random phone numbers so repeated runs don't hit the cap. All suites green (e2e 28/28).

## T-10: one capacity model (2026-12-06)
- **`operations.ts`: `loadOccupants()` + `freeUnits()`.** Everything that holds a service unit on a cafe day, as 15-minute-grid intervals:
  - confirmed bookings not yet checked in. Checked-in bookings count through their visit; completed and cancelled ones don't count.
  - **today only:** guests on the floor, from check-in until the later of check-in plus the service duration and now. An overrunning session keeps its unit, and the end rounds up.
- **Used by `getAvailableSlots`, `findSlot`** (online and phone bookings, re-confirmation) **and walk-in check-in.** A walk-in needs a free unit for a whole session from now, so it can't take a unit booked to start in the next hour (Q11). The refusal says whether the floor is full or a booking is coming up ("Only 0 units free for a full session: the rest are booked soon…"). Online availability now hides slots held by guests on the floor (Q12).
- **`main.wasp`:** `getAvailableSlots`, `createBooking`, `createPhoneBooking`, and `updateBookingStatus` declare `Visit`. `updateBookingStatus` also declares `CafeSettings` and `CafeService`; without them, re-confirming crashed (U26).
- **Probes:** Q11 and Q12 rewritten to be clock-independent (U27); both now pass, and fail against the old code. Q21 also asserts that a valid re-confirm succeeds.
- **`scripts/capacity-check.mjs`** (new): on the real stack it temporarily opens the cafe 00:00–23:45 and checks five things: a walk-in refused when a booking starts within the session; seated after the booking is cancelled; slots during the walk-in hidden and a direct booking refused; re-confirm refused while occupied; everything frees up after check-out. Settings are restored afterwards.
- All suites green: smoke, probes, race, spam, team, rate-limit, capacity, e2e 28/28.

## T-11: check-in window and no-shows (2026-12-06)
- **Schema** (`migrations/20261207010000_checkin_window_no_show`): `BookingStatus.NO_SHOW`; `CafeSettings.checkInEarlyMinutes` (default 30, 0–240, editable in Cafe setup).
- **Booking check-in** happens only on the booking day, from `checkInEarlyMinutes` before the start until the end of the day (Q15). The errors explain why: "This booking is for 2026-12-07. Check it in on the day." / "Check-in … opens at 17:30 (30 minutes before 18:00)." / for an old booking, mark it as a no-show and seat the guest as a walk-in.
- **`updateBookingStatus` → `NO_SHOW`:** only from `CONFIRMED`, only after the start time. Audited as `booking.noShow`. A no-show no longer holds capacity, and it can be re-confirmed through the same capacity check as a cancelled booking (future times only).
- **Console:** the bookings list also shows still-confirmed bookings from the past 7 days, highlighted as "overdue". Each row shows **Check in** only inside the window ("From 17:30" before it), **No-show** once started (with confirmation), and **Cancel** for bookings that aren't overdue. A `no show` status badge is added. The service cell's "1 unit · 60 min" now sits on its own line (U25).
- **Tests:** probe Q26 (no-show allowed after start, refused before); Q22 uses a booking at the current hour; `capacity-check.mjs` adds checks for the early-window refusal, no-show before start, a wider window allowing check-in, and a tomorrow booking refused today; `race-check.mjs` temporarily widens hours and the window for its double check-in race. All suites green; e2e 28/28.

## T-12: console UI fixes (2026-12-06)
- **U03:** `run()` returns success, and `submit()` takes a reset callback. The phone-booking form (keeps date and service), walk-in, add-service, and add-snack forms clear after a successful save. While a save is in flight, every form button and Check out are disabled, so a double click can't create duplicates. Buttons get a `:disabled` style.
- **U04:** a signed-in customer (or any non-staff session) on `/admin` sees their email, **Sign out and switch account**, **Back to Playbox**, and **My account**. Anonymous visitors still get **Go to sign in**.
- **U05:** `LandingPage.tsx` `openDaysLabel()` renders "daily", a wrapping run ("Sat–Thu", "Mon–Fri"), a list ("Fri, Sat"), or "currently closed".
- **U20:** check-out asks "Check out NAME and bill the session now?".
- **U22:** the overview "still to check in" count only counts today's confirmed bookings that haven't arrived.
- **Tests:** e2e accepts `confirm()` dialogs and checks that the walk-in form clears, that check-out asks for confirmation, and that a customer can sign out from `/admin` (29/29).

## Local production-stack verification (2026-12-06)
`REACT_APP_API_URL=http://localhost:8099 npm run build`, then `docker compose -p playbox-prodtest --env-file <throwaway env> up -d --build`, then the same seed command CI runs. Results:
- `playbox-api` healthy; seed OK; `nginx -t` OK. Only `127.0.0.1:8098` and `127.0.0.1:8099` are published, so the CI port guard passes. HTML is served with `Cache-Control: no-cache` and assets with `immutable`. Security headers are on every response, including assets. SPA routes (`/admin`) fall back to `index.html`.
- **Against the production containers:** race-check 5/5, team-check, spam-check, capacity-check, ratelimit-check, and e2e-browser 29/29 all pass.
- **`Dockerfile.web`:** `chmod -R a+rX` on the web root. A build made under a restrictive umask produced files nginx couldn't read (403 on `/`). CI uses the default umask, but the image shouldn't depend on it.
- **`scripts/ratelimit-check.mjs`:** test accounts are now created by the seeded admin. Public signup needs email verification in production builds, so signup-based accounts couldn't sign in there.

## T-08 step 1: Wasp 0.20.2 → 0.21.1 (2026-12-06)
- **`main.wasp`:** `version: "^0.21.0"`. **`package.json`:** workspaces `[".wasp/out/*", ".wasp/out/sdk/wasp"]`; the `wasp` file dependency is removed; `react-router-dom@6` is replaced by `react-router@^7.12.0` (imports updated in `App.tsx` and `BookingPage.tsx`); `build:web` is now `vite build` from the repo root. **`vite.config.ts`** (new, project-owned): `wasp()` plugin first, `server.open: false`.
- **The `.wasp/build` directory is gone; everything is in `.wasp/out`:** `docker-compose.yml` api build context is `./.wasp/out` (Wasp's generated `Dockerfile` and `.dockerignore` live there); `Dockerfile.web` copies `.wasp/out/web-app/build`; the root `.dockerignore` lets only `.wasp/out/web-app/build` into the web image context; CI installs `@wasp.sh/wasp-cli@0.21.1`, packages `.wasp/out` (excluding node_modules, 688 KB), and the VPS step clears both old directories before extracting.
- **Verified:** `npm run build`; smoke and probes. The production stack was built from a CI-style tarball extracted into a clean directory: api healthy, seed OK, `nginx -t` OK, SPA fallback OK. race, team, rate-limit, spam, and capacity checks and e2e 29/29 all pass against those containers. `wasp start` dev also works.
- **`npm audit`:** 13 → **6** findings (1 moderate, 5 high). The critical dev-only vitest/tinypool and the react-router advisories are gone. Remaining: nodemailer, zod (Wasp SDK), morgan (server), and semver via nodemon (dev). The next Wasp steps target these.

## T-08 step 2: Wasp 0.21.1 → 0.22.0 (2026-12-06)
- `version: "^0.22.0"`; CI installs `@wasp.sh/wasp-cli@0.22.0`. The favicon `<link … />` in `app.head` was already self-closing. There are no env-validation schemas affected by Zod 4. The generated server image moves to `node:22.22.2-alpine3.23`.
- **Verified** with the production-path script (CI-style tarball → clean compose stack → seed → every suite): all pass, e2e 29/29. `npm audit`: 6 → **5**.

## T-08 attempt: Wasp 0.23.0 (2026-12-06, reverted)
- Built and passed every API suite, but React hydration error #418 on every visit to `/` in the production build. Root cause and next steps are in `05-improvements.md` §2.6. Reverted to 0.22.0; nothing from 0.23 is committed.
- Kept: probe **Q11** now uses a 90-minute session. Between HH:00 and HH:14, a 60-minute walk-in window ends exactly at the next whole hour and never overlapped the booking, so the probe gave a false DEFECT.

## T-13: booking views (2026-12-06)
- **`listBookings`** (staff query): `from` and `to` (defaults to today, at most a 1-year range); `status` (all, confirmed, checked in, completed, cancelled, no-show); `search` matches the name (case-insensitive), the phone (by `phoneKey` digits, at least 3), or the 8-character booking reference the customer sees; 25 per page with `total`. Ordered by day, time, then creation.
- **Bookings tab:** quick ranges (Today, Next 14 days, Past 7 days, Everything near = −30 to +90 days), From and To dates, a status select, debounced search, a total count, and Previous/Next paging. The overview keeps its own lightweight list.
- **Tests:** `scripts/bookings-check.mjs` (new): disjoint pages, status filter, reference search, invalid range, over-long range, bad status, anonymous and customer access refused. e2e adds a phone booking, finds it by the last 6 phone digits, checks the CANCELLED filter hides it, and switches ranges (30/30).

## T-14: venue-wide player capacity (2026-12-06)
- **`loadDayOccupants()`** replaces the per-service loader. It loads every confirmed, not-yet-arrived booking of the day across all services, plus (today) every guest on the floor, with units, players (party size), and service. Visit durations come from the service list. `freeUnits()` filters by service; `freePlayers()` sums party sizes across the venue against `CafeSettings.capacity`.
- **Enforced in** `findSlot` (online and phone bookings, re-confirmation), `getAvailableSlots` (a slot is listed only if both units and players fit), and walk-ins (for the whole session from now). The messages name the player limit.
- **Locking:** the booking lock is now one per cafe day (`playbox:day:<date>`) instead of per service and day, because player capacity spans services. Online bookings still add the per-phone lock, and keys are taken in sorted order.
- **Tests:** Q13 passes. `capacity-check.mjs` checks that, with a 4-player limit, a group of 3 on PC gaming hides and refuses a group of 2 on PS5 at the same time (one player still fits) and refuses an overlapping walk-in group of 2. The smoke fixture's floor visit now carries `serviceId`/`partySize`. All suites green; e2e 30/30.

## T-15: billing policy (2026-12-06)
- **Schema** (`migrations/20261207020000_billing_policy`): `CafeSettings.billingGraceMinutes` (0–30, default 0) and `billingIncrementMinutes` (15/30/60, default 60); `Visit.billedMinutes` (backfilled from `billedHours × 60`).
- **`billableMinutes(elapsed, grace, increment)`:** the first *grace* minutes of an overrun are free, the rest rounds up to whole increments, and the minimum is one increment. **The defaults reproduce the original rule exactly** (every started hour is billed), so nothing changes until the owner picks a policy. Check-out reads the settings (`checkOutGuest` now declares `CafeSettings`) and stores `billedMinutes`. The hourly subtotal is `rate × units × billedMinutes/60`. The audit records elapsed and billed minutes.
- **UI:** Cafe setup → Billing (grace period and step) with a live example ("a 1 hr 7 min session is billed as …"). Floor rows show a **running estimate** that refreshes every 30 s ("1 hr 8 min so far · est. BDT 700 (2 hr billed)"). Bills show "1 hr 30 min" style durations.
- **Tests:** Q14 is now "a grace period is possible" and passes. Control Q27 checks the default is unchanged and that 30-minute increments work. On the real stack, a 68-minute session with a 10-minute grace bills 60 minutes, invalid values return 400, and the change is audited. e2e 30/30.

## T-16: CI gates and typed public operations (2026-12-06)
- **CI** (`.github/workflows/deploy.yml`):
  - Runs on **pull requests into main**, with a per-PR concurrency group that cancels superseded runs; production deploys stay serialized.
  - Packaging, upload, and deploy are skipped for PRs.
  - New steps: **QA probes** (`qa-probes.mjs` now exits 1 on any DEFECT or ERROR) and **`npm audit --audit-level=critical`** (blocking; the full report is printed without blocking).
  - `npm run build` already type-checks `src/` through Wasp's SDK `tsc` (that's how the T-05 banner error was caught).
- **`src/server/schemas.ts`** (new, zod 4, now an explicit dependency): `slotQuerySchema` and `bookingInputSchema` run before the business rules in `getAvailableSlots` and `createBooking`. Wrong types (object, array, or string where a number is expected) get a 400 instead of being coerced. The existing messages for semantic errors are unchanged. Both operations are typed with Wasp's generated `GetAvailableSlots<…>` / `CreateBooking<…>`.
- **Probe Q28** (type confusion) fails against the old code and passes now. All 28 probes pass, so the CI probe gate passes.
- e2e: the invalid-phone step picks any free slot (accumulated test data had filled tomorrow's later PS5 slots). 30/30.
- **Ops note:** running `wasp build` while `wasp start` is up kills the dev server and can orphan its Vite and nodemon children, which hold ports 3000/3001. Stop the dev server first.

## T-17: backups, restore, health (2026-12-06)
- **`deploy/backup.sh`:** custom-format `pg_dump` from `playbox-db`, written as `.partial` and checked with `pg_restore --list` before being renamed. Rotation is `RETENTION_DAYS` (14). There's an optional `BACKUP_COPY_CMD` off-box hook (rclone, scp, or S3 examples). Cron line in the script header.
- **`deploy/restore.sh <dump> --yes`:** refuses without `--yes` or an unreadable dump. It stops the API, drops and recreates the DB, restores with `--exit-on-error`, and always restarts the API.
- **Drill on the local production stack:** 17 bookings → backup → 18 → restore → 17. API healthy and sign-ins work afterwards. Rotation deleted a 20-day-old dump and kept a 5-day-old one; the off-box hook ran.
- **`GET /health`** (`src/server/health.ts`, Wasp `api` typed with `HealthCheck`): runs `SELECT 1` and returns `{"status":"ok","db":"ok"}`, or **503** when Postgres is unreachable (tested by stopping the DB, while `/` still returned 200). The compose healthcheck now uses it; `deploy/https-vhost.conf` proxies it (manual step on the VPS).
- **`deploy/OPERATIONS.md`** (new): backup install, restore, drill, health and uptime monitor setup, logs, the Activity tab, and routine checks.
- **CI:** a new step bundles the server (`cd .wasp/out/server && npm run bundle`). The first `/health` version passed `npm run build` but failed the server's own `tsc` inside Docker (Wasp API handlers take `(req, res, context)`). Before this step, CI would only have found that on the VPS mid-deploy.
- Production-path verification: all suites pass, e2e 30/30.

## T-18: edit services and menu items (2026-12-06)
- **Services & rates** and **Cafe setup → Snack menu** rows have an **Edit** button. It loads the item into the existing form, which switches to "Edit NAME" / **Save changes** with **Cancel editing**, and saves through the existing upsert with `id`, keeping visibility. Price, duration, capacity, and category are editable. Existing bookings keep the price and length they were made with (they snapshot `serviceRate` and `durationMinutes`). Changes are audited with field diffs (T-07).
- "Archive" is the existing Visible/Hidden toggle. Hidden services and menu items now sort below visible ones.
- **e2e:** edits the run's test service price (no duplicate row, form leaves edit mode). Booking steps now use a random day 20–80 days out, so repeated runs don't fill tomorrow's slots. 31/31, twice in a row.

## T-19: void, discounts, payment method, receipts (2026-12-06)
- **Schema** (`migrations/20261207030000_bill_adjustments`): `Visit.discountAmount`, `discountReason`, `paymentMethod` (enum CASH, CARD, BKASH, NAGAD, OTHER).
- **`removeSnackCharge`** (staff): removes a snack line from an **open** tab (closed tabs are refused with a pointer to discounts), under the visit lock, audited as `visit.snack.void`.
- **`applyDiscount`** (staff): sets or clears a discount on a checked-out, **unpaid** bill. A reason is required. Staff can discount at most 25% of the gross (`STAFF_MAX_DISCOUNT_SHARE`); admins are uncapped. It can't exceed the bill and is refused after payment. `billTotal` becomes net, so revenue reports are net of discounts. Audited with gross, amount, reason, and the previous discount.
- **`markVisitPaid`** takes `method` (default CASH for older clients); invalid methods return 400. Audited with the method.
- **`getReceipt`** (staff) and the **`/receipt/:visitId`** page: cafe header, reference, times, service line with billed duration, snack lines, discount line, total, "Paid by bKash · time", and print styles (the Print button is hidden on paper).
- **Floor & bills:** × on each snack chip (with confirmation); each unpaid bill has Receipt, Discount (inline amount and reason form), a payment-method select, and Paid; a "Recently paid" list with receipt links.
- **Tests:** probes Q29–Q31. e2e runs walk-in → 2 snacks → void 1 → check out → discount 20 → bKash → receipt shows the discount line, "Paid by bKash", and the service (32/32).

## T-20: customer accounts (2026-12-06)
- **Schema** (`migrations/20261207040000_booking_user`): `Booking.userId` (FK to `User`, `ON DELETE SET NULL`) with a `(userId, bookingDay)` index.
- `createBooking` links the booking to the signed-in, active user (online bookings only; staff phone bookings aren't linked).
- **`getMyBookings`** (any signed-in user): the user's last 50 bookings with reference, status, `upcoming`, and `canCancel`. **`cancelMyBooking`**: only the owner (other people's bookings get the same 404 as a missing one, so ids can't be probed), only `CONFIRMED`, and only until `SELF_CANCEL_CUTOFF_MINUTES` (60) before the start. Audited as `booking.cancel.self`; the slot frees up immediately.
- **UI:** `/account` → **My bookings** (status badge, Cancel with confirmation, cutoff note with the cafe phone). The booking page tells signed-in customers the booking will appear there.
- **Tests:** probe Q32 (linking, own cancel works, another customer's cancel is refused). e2e: customer books → finds it by reference under My bookings → cancels → sees "cancelled" (33/33).

## T-21: booking lookup and confirmation (2026-12-06)
- **`lookupBooking` / `cancelBookingByReference`** (public): need the 8-character reference (a leading "Ref" and any case are accepted) **and** the phone number in any format (matched by `phoneKey`). The response is the same 404 for a wrong reference or a wrong phone. Cancelling follows the same 60-minute cutoff as My bookings and is audited (`booking.cancel.self`, no actor).
- **Rate limits** (`middleware.ts`): lookups 10 and cancels 5 per 10 minutes per IP. With 2³² references *and* a phone match required, guessing is impractical.
- **`/my-booking`** page (`BookingLookupPage.tsx`): a reference and phone form, then the booking card with **Cancel this booking**, or "too close to the start, call …". The booking confirmation on `/book` now has a **Manage or cancel** link that pre-fills the reference.
- **Confirmation email:** after a signed-in customer's online booking commits, `emailSender.send` runs in the background with service, time, reference, and how to cancel. Failures are only logged (seen locally, where SMTP isn't running, with the booking unaffected). It needs real SMTP in production (S-10).
- **Tests:** probe Q33. e2e: a guest books → Manage or cancel → enters phone → cancels; a wrong phone shows "not found" (34/34).

## T-22: reports, cash-up, CSV (2026-12-06)
- **`getReport({ from, to })`** (admin): bills whose **check-out falls in the range in cafe time**. Rows are fetched with a ±1-day UTC margin and then filtered by local date, which is correct across the Asia/Dhaka offset. The range is capped at 1 year and 10,000 bills. Returns totals (gross, discounts, net, services, snacks, collected, unpaid), **by payment method** (the cash-up, counting what was marked paid), by service, by day, and the bill rows.
- **Reports tab** (`ReportsPanel.tsx`, a separate component and a first step on U16): quick ranges (Today, Yesterday, Last 7 days, This month) and custom dates; a single day is titled "Cash-up for …" with a "Count the drawer" table. Metric cards; by-service and by-day tables; up to 200 bills on screen. **CSV** has every bill, UTF-8 with BOM for Excel, every cell quoted, and leading `= + - @` neutralised against spreadsheet formula injection. Print styles hide the console chrome.
- **Tests:** probe Q34 (net 600, collected 500, discounts 20, unpaid 100, gross 620, cash and bKash split, out-of-range bill excluded, staff refused). e2e: Reports shows the run's bKash bill; the CSV download has the header, the run's bill, and `"BKASH"` (35/35).

## T-23: enforced CSP, self-hosted fonts and hero (2026-12-06)
- **Fonts:** `@fontsource/barlow-condensed` (500–800) and `@fontsource/dm-sans` (400–700) are imported in `App.tsx` and bundled by Vite (20 woff2 files, with unicode-range subsets loaded on demand). The Google Fonts `@import` is gone; the build references no Google domain.
- **Hero image:** `public/hero.jpg` (the same Unsplash photo, 1200×800, 112 KB; the Unsplash licence permits this). The default setting and seed use `/hero.jpg`. `migrations/20261207050000_local_hero_image` switches existing rows **only if** they still hold the old Unsplash default. Settings accept an HTTPS URL or a site path (`/…`, not `//…`); the admin field became text with a pattern.
- **CSP enforced** (`deploy/security-headers.conf`): see S-08. The snippet is now an nginx **template** rendered at container start (`NGINX_ENVSUBST_OUTPUT_DIR=/etc/nginx/snippets`), so `PLAYBOX_CSP_CONNECT` (compose; empty by default, documented in `.env.production.example`) can add an API origin for split-origin setups such as the local test stack.
- **e2e:** `waitForFunction` (evaluates code in the page, blocked by `script-src` without `'unsafe-eval'`) is replaced by Node-side locator polling. The suite runs under the enforced CSP and fails on any violation.
- **Verified:** production-path script, all suites, e2e 35/35, headers show the enforced policy, `/hero.jpg` served as `image/jpeg`, fonts render.

## T-26: infrastructure details, Node version, dead code (2026-12-06)
- **S-17:** `.github/workflows/deploy.yml` no longer hard-codes the VPS IP, SSH user, domain, or deploy path. They come from repository variables `PLAYBOX_VPS_HOST`, `PLAYBOX_VPS_USER`, `PLAYBOX_APP_DIR`, `PLAYBOX_WEB_URL`, and `PLAYBOX_API_URL`. The build (non-PR) and deploy jobs fail early with a clear message listing any missing variable. PR builds use the placeholder origin `https://playbox.invalid`. The job is renamed "Deploy to VPS".
- `deploy/https-vhost.conf` uses `server_name __PLAYBOX_DOMAIN__;`. CI fills it in from `PLAYBOX_WEB_URL` when installing the template for the first time. The rendered file passes `nginx -t` in an `nginx:1.27-alpine` container, rate-limit zones and `/health` block included.
- `.env.production.example` and `README.md` use `playbox.example.com`. The README documents the variables and secrets and points at `deploy/OPERATIONS.md`.
- **Note:** the old values remain in git history, on `main`, and as evidence in these reports. If the repository is public, consider that information already exposed.
- **U17:** `.nvmrc` (24), `package.json` `engines.node >=22.22.2` (Wasp 0.22's minimum), and README instructions for Wasp 0.22.0 and Node 24.
- **U13:** removed the unused `src/client/LoginPage.tsx` (U14 was fixed in T-04).

## T-25: accessibility and maintainability (2026-12-06)
- **CSS** formatted with Prettier 3.3.3 (separate formatting-only commit). `Main.css` went from 31 minified lines to about 1,600 readable ones.
- **Font sizes:** all 45 declarations of 8, 9, or 10 px raised to 11 px. Admin and mobile layouts checked by screenshot; e2e 35/35.
- **Contrast** (WCAG AA, measured): `--muted` #69767a → #5c696d (4.34 → 5.25 on paper); eyebrow #667477 → #5c696d; menu index #869193 → #5f6b6e (2.99 → 5.08); text on the blue band #c3d0ff → #dbe3ff (4.38 → 5.22); the coral word in the booking heading uses `--coral-text` #b8512f (2.69 → 4.56). The logo "+" keeps the brand coral as decoration.
- **Focus:** the visible focus outline now also covers `textarea`, `summary`, and `[tabindex]`.
- **Split:** `src/client/admin/format.ts` (shared formatters), `admin/BookingTable.tsx` (with check-in and no-show timing), `admin/ActivityPanel.tsx` (owns its query and filter state). `AdminDashboard.tsx` is down from 447 to 369 lines.

## T-27 (partial): overtime alerts (2026-12-06)
- **Floor & bills:** a guest who has played past their service's session length gets an amber row and an "Over by N min" badge next to the running bill. The panel header counts them ("1 active · 1 over time"). It's computed client-side from check-in time and the service duration, refreshed every 30 s with the running-bill clock. Billing is unchanged; overtime is charged under the billing policy (T-15).
- Checked with a seeded visit checked in 83 minutes earlier on a 60-minute service (screenshot: "Over by 23 min").
- **Not done:** Bangla localization (F-17).

## T-24 (partial): closed dates and multi-session bookings (2026-12-06)
- **Schema** (`migrations/20261207060000_closed_days`): `ClosedDay(date PK, note)`.
- **`findSlot` / `getAvailableSlots`:** a closed date refuses bookings ("Playbox is closed on that day (Eid holiday)") and returns no slots with `closed` set. `sessions` (1–3) books back-to-back sessions: the length is the service duration × sessions, and **units and venue players are checked for the whole span** and against closing time. `durationMinutes` on the booking stores the real length. Re-confirming a booking re-checks it with its own stored length.
- **`listClosedDays` / `addClosedDay` / `removeClosedDay`** (admin for changes): adding a date reports how many confirmed bookings already exist that day (shown as a warning; they aren't auto-cancelled). Audited as `settings.closedDay.add|remove`.
- **UI:** the booking page and the phone-booking form have a **Length** select ("2 sessions · 120 min"); the booking page shows the closed message. Cafe setup → **Closed dates** panel (list, Re-open, add date and note).
- **Fix:** `usesRealDb()` treated an `undefined` stub entity with no delegate mapping as the real Prisma client (`undefined === prisma[undefined]`). It now requires a known, defined delegate. That was harmless with real Wasp entities but sent a test stub to a real transaction.
- **Tests:** probe Q35. e2e: close a date 85 days out, the booking page shows "closed", re-open it (36/36, twice). race, capacity, spam, and booking-list checks still pass.
- **Not done:** overnight hours (closing after midnight).
