# 05: Improvements and how to implement them

Code sketches target Wasp 0.20 and Prisma 5. Wasp APIs marked ⚠ should be checked against the Wasp docs for the installed version before use; they couldn't be compiled on Windows.

## 1. Correctness and integrity

### 1.1 Atomic booking with a lock (S-05, Q10)
```ts
import { prisma } from "wasp/server"; // ⚠ Wasp exports the Prisma client from wasp/server
await prisma.$transaction(async (tx) => {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${serviceId + ":" + date}))`;
  // re-run the capacity check with tx.booking.findMany(...), then tx.booking.create(...)
});
```
- Move `findSlot` so it receives an entities-like object (`tx.booking`, `tx.cafeService`), so the mocked smoke test keeps working.
- Use the same lock key for walk-in check-in.

### 1.2 Unpaid bills ledger (Q18, F-03)
In `getAdminOverview`, add two queries that ignore the 7-day window:
```ts
Visit.findMany({ where: { checkOutAt: null } })                          // on the floor
Visit.findMany({ where: { payment: "UNPAID", checkOutAt: { not: null } }, orderBy: { checkOutAt: "asc" } })
```
Return them as `activeVisits` and `unpaidVisits`, and stop deriving them from `visits.slice(0, 40)`. Add a total outstanding amount to the overview.

### 1.3 One capacity model (Q11–Q13, F-13)
Write a single function, `occupancy(serviceId, day, fromMinute, toMinute)`, that sums:
- bookings that are not cancelled, overlapping the window, and **not yet checked in**;
- active visits, each occupying from `checkInAt` to `max(checkInAt + durationMinutes, now)`, rounded up to 15 minutes.

Use it in `getAvailableSlots`, `findSlot`, and `checkInGuest` (walk-ins check `[now, now + duration]`). For venue-wide player capacity, sum `partySize` the same way and compare it to `settings.capacity`.

### 1.4 Check-in rules (Q15) and no-shows (F-10)
- Allow check-in only on the booking day, from 30 minutes before start (make this configurable).
- Add `NO_SHOW` to the `BookingStatus` enum (migration: `ALTER TYPE "BookingStatus" ADD VALUE 'NO_SHOW';`).
- Add a staff action to mark no-shows, and optionally auto-mark them when a job runs (⚠ Wasp `job` with pg-boss) N minutes after start.

### 1.5 Billing policy (Q14)
Add `graceMinutes` and `billingIncrementMinutes` to `CafeSettings`, and compute `ceil(max(0, minutes - grace) / increment) * increment / 60`. Show the running bill on the floor view.

## 2. Security hardening

### 2.1 App-level rate limiting (S-03, S-04)
⚠ Use `app.server.middlewareConfigFn` in `main.wasp`:
```wasp
server: { middlewareConfigFn: import { serverMiddlewareFn } from "@src/server/middleware" }
```
```ts
export const serverMiddlewareFn = (config) => { config.set("playbox.rateLimit", rateLimit); return config; };
```
- Use a small in-memory token bucket keyed by client IP. Trust `X-Real-IP` **only** when the socket address is loopback or private (the proxy). Otherwise use the socket address, so direct hits can't spoof it.
- Apply it to `/auth/email/login|signup|request-password-reset|reset-password` and `/operations/create-booking`.
- Add a per-email lockout: 5 failures leads to 15 minutes of backoff. Store it in the DB, because memory resets on deploy.

### 2.2 Booking anti-spam (S-04)
- Allow at most 3 upcoming ONLINE bookings per normalized phone number.
- Optional Cloudflare Turnstile token, verified server-side in `createBooking`.
- Add a staff bulk-cancel action filtered by phone.

### 2.3 Audit log (S-07, F-04)
```prisma
model AuditLog {
  id        String   @id @default(uuid())
  actorId   String?
  actorEmail String?
  action    String          // e.g. "booking.cancel", "visit.markPaid", "service.save"
  entity    String
  entityId  String?
  details   Json?
  createdAt DateTime @default(now())
  @@index([createdAt])
}
```
Write a helper `audit(context, action, entity, id, details)` and call it from every staff/admin action. Add `AuditLog` to each action's `entities` in `main.wasp`, then add an admin "Activity" tab.

### 2.4 Users, roles, passwords (S-02, S-09, F-01, F-02)
- ⚠ `wasp/server/auth` exposes `createProviderId`, `findAuthIdentity`, `updateAuthIdentityProviderData`, and `getProviderData`. Passing `{ hashedPassword: newPassword }` to `updateAuthIdentityProviderData` hashes the password.
- Admin actions: `listUsers`, `setUserRole` (refuse removing the last ADMIN), `deactivateUser` (adds `User.disabled`; check it in `requireStaff`/`requireAdmin`; delete the user's `Session` rows), and `adminResetPassword` (prints a one-time random password once).
- Self-service password change: verify the current password first (⚠ check the Wasp password-verify helper for the installed version).
- Optional: re-sync roles from `ADMIN_EMAILS` on login with an `onAfterLogin` hook (⚠ Wasp auth hooks).

### 2.5 Headers and third parties (S-08, S-19)
Once the deploy shows no report-only violations, switch `Content-Security-Policy-Report-Only` to enforced. Self-host the fonts and drop `img-src https:` in favour of an allowlist, or upload hero images.

### 2.6 Dependencies (S-06)
Upgrade Wasp 0.20 → 0.26 step by step using the official migration guides. Add Dependabot (`.github/dependabot.yml`) for `npm` and `github-actions`. Run `npm audit --omit=dev` in CI.

#### Wasp 0.20.2 → 0.26.1 migration plan (researched 2026-12-06 from the official guides)
Baseline on `Ares`: `npm audit` reports 13 findings (3 critical, 4 high, 4 moderate, 2 low), all from the Wasp 0.20.2 tree (nodemailer, zod, and react-router in the SDK; morgan in the server; vitest/vite/esbuild in dev). Upgrade one minor version at a time and commit after each green step: `wasp build`, `npm run test:api`, `qa-probes`, `race-check`, `team-check`, `ratelimit-check`, `e2e-browser`.

| Step | Required changes for this project |
|---|---|
| 0.20 → 0.21 | `package.json`: workspaces become `[".wasp/out/*", ".wasp/out/sdk/wasp"]`; remove the `"wasp": "file:…"` dependency; replace `react-router-dom` with `react-router@^7.12.0` and update imports (only `BookingPage.tsx` uses `useLocation`). Add a user-owned `vite.config.ts` with `wasp()` from `wasp/client/vite` as the first plugin. **`.wasp/build` is gone, so use `.wasp/out`:** update `package.json` `build:web`, `Dockerfile.web`, `docker-compose.yml`, and `.github/workflows/deploy.yml`. The client build runs from the repo root (`npx vite build` with `REACT_APP_API_URL`); output stays in `.wasp/out/web-app/build`. CI installs `@wasp.sh/wasp-cli@0.21`. |
| 0.21 → 0.22 | `app.head` is rendered as JSX: our favicon `<link … />` is already self-closing. Node ≥ 22.22.2. The generated server Dockerfile moves to Alpine 3.23. |
| 0.22 → 0.23 | TypeScript 5.8.2 → 5.9.3. Node ≥ 24.14.1 (CI already uses 24.x). **The SPA fallback file becomes `200.html`:** change `try_files … /index.html` and the `location = /index.html` block in `deploy/nginx.conf`. |
| 0.23 → 0.24 | **Convert `main.wasp` (DSL) to `main.wasp.ts` (Wasp Spec)** following https://wasp.sh/docs/0.24/guides/legacy/wasp-dsl. Imports become `import X from "./src/…" with { type: "ref" }`. Add devDependency `vitest@^4.0.16`. `wasp/client/api` is now `ky` (not used here), and **client operations have a 10 s timeout** (all ours are fast). |
| 0.24 → 0.25 | `react-router@^8.0.1`, `typescript@6.0.3`, `vite@^8.1.0`, `vitest@^4.1.9`. tsconfig: TS 6 no longer auto-includes `@types/*`, so add `"types": ["react", "node"]` and target or lib ES2025, as the guide's `tsconfig.wasp.json` and `tsconfig.src.json` show. |
| 0.25 → 0.26 | Node ≥ 24.22.1. tsconfig `include` gains `.wasp/out/types/app`. A custom server Dockerfile needs `COPY types .wasp/out/types`. **`PORT` has no default in production**: set `PORT=3001` in the compose and env files. **The health check moves from `/` to `/up`**: update the compose healthcheck and any uptime monitor. Remove `WASP_SERVER_URL`, `WASP_WEB_CLIENT_URL`, and `PORT` from local `.env.server`, and `REACT_APP_API_URL` from `.env.client` (keep them in deploy config). Email inputs on the auth forms become `type="text"`; `scripts/e2e-browser.mjs` already uses `input[name="email"]`. |

**Status (2026-12-06):** steps 0.20 → 0.21 → 0.22 are done and verified on `Ares`. **0.23 is blocked:**
- After upgrading (TypeScript 5.9.3, nginx switched to the new `200.html` SPA entry), the app builds and every suite passes, but **every visit to `/` throws a React hydration error** (#418). React recovers by client-rendering, so the page works, but the error is uncaught.
- A development build shows the client rendering the route component inside `#root` while the prerendered fallback `200.html` has an empty root. It happens even with a trivial `LandingPage`. `/book`, `/admin`, and every other route hydrate cleanly.
- The likely cause is Wasp 0.23's fallback-page handling for the root route (`Layout`/`useIsClient` with a `React.lazy` route under `startTransition(hydrateRoot)`), not our code.
- **Next session:** check whether 0.24 to 0.26 fix it, perhaps by trying 0.26 directly on a branch with the `main.wasp.ts` conversion, or by marking `/` as `prerender: true` (the landing page reads public settings at runtime, so check that it still hydrates). Otherwise report it upstream.
- 0.23 changes needed anyway: `typescript@5.9.3`; `deploy/nginx.conf` `index 200.html;`, `try_files … /200.html`, and the no-cache block on `location = /200.html` (Wasp 0.23 no longer emits `index.html`).

Not covered by any of the guides, so verify at each step: Prisma 5.19.1 compatibility, the `wasp/server/auth` helpers and the private `wasp/auth/password` `verifyPassword` used by `team.ts`, the `onBeforeLogin`/`onAfterLogin` hook signatures, and `middlewareConfigFn`.

### 2.7 Infrastructure (S-01, S-17)
- Set `"ip": "127.0.0.1"` in `/etc/docker/daemon.json`.
- Move hosts and users into GitHub `vars`.
- Nightly `pg_dump` to off-box storage with 14-day retention, plus a restore drill (F-19).
- Uptime monitoring and error tracking such as Sentry (F-20).

## 3. Product features (see 04-unimplemented-features.md)

| Feature | Implementation outline |
|---|---|
| Customer "My bookings" (F-05) | Add `Booking.userId String?` with a relation to User. `createBooking` sets it when `context.user` exists. New query `getMyBookings` and action `cancelMyBooking` (only own bookings, only `CONFIRMED`, only before start minus a cutoff). New `/account` page. |
| Confirmation (F-06) | ⚠ Use `emailSender.send` from `wasp/server/email` when the booking has an email address. Add an optional email field to the booking form. For SMS, a provider adapter behind an env flag. |
| Edit services and snacks (F-07) | The `saveCafeService`/`saveSnackItem` upserts already exist. Add an edit drawer in the admin UI with the item preloaded. Use soft delete (`archived Boolean`) because bookings and orders reference them (FK `Restrict`). |
| Void snack line, discounts (F-08) | `removeSnackCharge(orderId)` only while the visit is active. `Visit.discount Decimal?` with a reason, applied at check-out. All actions audited. |
| Payment method (F-09) | Add a `PaymentMethod` enum (`CASH`, `CARD`, `MOBILE`) and `Visit.paymentMethod`. Choose it in a small dialog when marking paid. Printable receipt view using `window.print()` with print CSS. |
| Booking views (F-11) | `getBookings({ from, to, q, status, cursor })` with cursor pagination, plus a date picker and search box in the Bookings tab. |
| Reports (F-12) | `getReport({ from, to })` uses SQL aggregations (`groupBy`) instead of loading every visit. CSV export via a Wasp API route (⚠ `api` declaration) returning `text/csv`. |
| Variable length (F-14) | Booking form chooses `durationMinutes` as a multiple of the service duration. `findSlot` already uses booking duration for overlaps. |
| Overnight hours (F-15) | Store hours as minutes and allow `close > 24*60`. Add a `ClosedDate` model for holidays. |

## 4. Engineering quality

- **Types:** use Wasp's generated operation types (⚠ `import type { GetAdminOverview } from "wasp/server/operations"`) instead of `any`. Validate inputs with `zod` schemas in one place.
- **Tests:** keep `scripts/qa-probes.mjs` as regression tests. Add Vitest unit tests for slot and billing math, an integration test against a Postgres service container in CI, and a Playwright E2E test for booking → check-in → snack → check-out → paid.
- **CI:** add `tsc --noEmit` (after `wasp compile`), `npm audit --omit=dev --audit-level=high`, and the probes. Run CI on pull requests, not only on pushes to `main`.
- **Front end:** split the 238-line `AdminDashboard.tsx` into tab components; un-minify the CSS; raise minimum font size to 12 px; use `useState` instead of `getElementById`.
- **Docs:** `.nvmrc` plus `engines` in `package.json`; delete the unused `LoginPage.tsx`; add a CONTRIBUTING note on running Wasp under Linux or WSL.
