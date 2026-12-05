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
| `nginx -t` on the deploy config | ⏳ not run (needs the VPS or a local nginx container) |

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
