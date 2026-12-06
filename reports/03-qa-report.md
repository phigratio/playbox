# 03: QA report

## Method

1. **Full code review** of every tracked file (about 2.3k lines).
2. **Executable probes:** `scripts/qa-probes.mjs` runs 20 scenarios against the real `src/server/operations.ts`, using an in-memory entity layer that mimics the Prisma calls. Each line prints `DEFECT` if the defect is present and `ok` if it isn't.
3. **Existing smoke test** `scripts/api-smoke.mjs`: passes before and after the changes.
4. **Type-check** of the changed files with `tsc --strict` (Wasp modules stubbed): passes.
5. **Live read-only checks** on production: headers, role access for Admin/Staff/Customer/anonymous, port exposure.

**Not done (needs Ubuntu and Wasp):** `wasp build`, running against a real Postgres, browser and UI testing, mobile layout checks. Do these first on Ubuntu.

## Probe results

| ID | Scenario | Before | After `Ares` | Severity | Plan |
|---|---|---|---|---|---|
| Q01 | `startTime "12:60"` accepted | DEFECT | ok | Low | Fixed |
| Q02 | Booking for a past date | DEFECT | ok | Low | Fixed |
| Q03 | Booking for year 2999 | DEFECT | ok | Low | Fixed |
| Q04 | 10k-char name/notes | DEFECT | ok | Low | Fixed |
| Q05 | Phone `abcdef` | DEFECT | ok | Low | Fixed |
| Q06 | `units=1.5` | DEFECT | ok | Low | Fixed |
| Q07 | Currency `ZZZZ` crashes UI | DEFECT | ok | Low | Fixed |
| Q08 | Opening time `09:75` | DEFECT | ok | Low | Fixed |
| Q09 | 5k-char cafe phone | DEFECT | ok | Low | Fixed |
| Q10 | Concurrent bookings overbook a 1-unit service | DEFECT | ok | **Medium** | **Fixed** (T-04; real-DB check in `scripts/race-check.mjs`) |
| Q11 | Walk-in seated on a unit reserved for the next slot | DEFECT | ok | **Medium** | **Fixed** (T-10) |
| Q12 | Online availability ignores guests already on the floor | DEFECT | ok | **Medium** | **Fixed** (T-10) |
| Q13 | "Player capacity" only caps a single group, not the venue | DEFECT | ok | Low | **Fixed** (T-14) |
| Q14 | 61-minute hourly session billed as 2 hours (no grace period) | DEFECT | ok | Policy | **Configurable** (T-15). The default is unchanged (2 h); the owner picks a grace period or increment in Cafe setup |
| Q15 | A booking for another day can be checked in today | DEFECT | ok | Low | **Fixed** (T-11) |
| Q16 | Paying twice overwrites `paidAt` | DEFECT | ok | Low | Fixed |
| Q17 | Anonymous query writes to DB | DEFECT | ok | Low | Fixed |
| Q18 | **Unpaid bills older than 7 days vanish from the console** | DEFECT | ok | **High (revenue)** | **Fixed** (T-05) |
| Q19 | Customer blocked from staff console (control) | ok | ok | | |
| Q20 | Staff blocked from admin settings (control) | ok | ok | | |
| Q24 | One phone number could hold unlimited upcoming online bookings | DEFECT | ok | Medium | **Fixed** (T-09) |
| Q25 | No way for staff to cancel all of a spammer's bookings at once | DEFECT | ok | Low | **Fixed** (T-09) |
| Q26 | A booking could never be marked as a no-show (units stayed held) | DEFECT | ok | Low | **Fixed** (T-11) |
| Q27 | Control: the default billing rule is unchanged (61 min → 2 h) and 30-minute increments bill 90 min | ok | ok | | (T-15) |
| Q28 | Wrong-typed public input was coerced (an object as the name became "[object Object]"; string party sizes accepted) | DEFECT | ok | Low | **Fixed** (T-16) |
| Q29 | Snack lines couldn't be removed from a tab | DEFECT | ok | Low | **Fixed** (T-19): void on open tabs only |
| Q30 | No discounts | DEFECT | ok | Low | **Fixed** (T-19): reason required, staff cap 25%, locked after payment |
| Q31 | Payment method not recorded | DEFECT | ok | Low | **Fixed** (T-19) |
| Q32 | Customers couldn't see or cancel their bookings (control: can't cancel someone else's) | DEFECT | ok | Low | **Fixed** (T-20) |
| Q33 | The booking reference shown to guests couldn't be used for anything | DEFECT | ok | Low | **Fixed** (T-21): lookup and cancel by reference + phone |
| Q34 | Reports/cash-up: totals by method and range, admin only | DEFECT | ok | Low | **Added** (T-22) |
| Q35 | Closed dates and multi-session bookings (a closed day is unbookable; 2 sessions = 120 min; more than 3 sessions or past closing is refused) | DEFECT | ok | Low | **Added** (T-24) |
| Q21 | Re-confirming a cancelled booking skips the capacity check, so a full slot is overbooked | DEFECT | ok | Medium | **Fixed** (T-04) |
| Q22 | **Checking out a guest who came from a booking fails with a 500** (`Booking` missing from `checkOutGuest` entities in `main.wasp`) | DEFECT | ok | **High** | **Fixed** (T-04) |

## Functional and UI findings (code review)

| ID | Finding | Severity | Status |
|---|---|---|---|
| U01 | Admin errors such as "fully booked" showed as **green success**. Error detection matched the words "could not", "valid", or "access" | Medium | **Fixed** (typed notice tone) |
| U02 | After a successful booking, a later failed attempt still showed the old "Ref XXXX" in green | Low | **Fixed** |
| U03 | Phone booking, walk-in, add-service, and add-snack forms aren't cleared after success, so a double submit creates duplicates | Medium | **Fixed** (T-12): forms clear after success; buttons are disabled while saving |
| U04 | A signed-in **customer** opening `/admin` sees "Staff sign-in required" plus "Go to sign in", with no sign-out | Low | **Fixed** (T-12): signed-in non-staff see who they are, plus Sign out, Back to Playbox, and My account |
| U05 | The landing page always says "daily" even when `openDays` excludes days | Low | **Fixed** (T-12): shows "daily", a run such as "Sat–Thu", or a list |
| U06 | Hard caps: booking page shows at most 12 players and 8 units; admin forms show at most 20 units, whatever the configured capacity | Low | Open |
| U07 | Initial dates use `Asia/Dhaka` before settings load, which is wrong if the cafe changes timezone | Low | Open |
| U08 | Availability errors (e.g. party larger than capacity) show as "No open slots" instead of the reason | Low | Open |
| U09 | Adding a snack reads the `<select>` through `document.getElementById` instead of React state | Low | Open |
| U10 | Many 8–9 px font sizes in the admin UI hurt legibility and accessibility (WCAG 1.4.4) | Medium | **Fixed** (T-25): no text below 11 px; muted, eyebrow, index, and band text now meet AA (≥ 4.5:1); text coral darkened; focus outlines on every focusable element |
| U11 | Bookings list is capped at 50 upcoming, with no past bookings, date filter, or search | Medium | **Fixed** (T-13): Bookings tab has a date range (quick ranges include past days), search by name, phone, or reference, a status filter, and 25-per-page paging |
| U12 | The weekly revenue window starts at UTC midnight, not cafe-local midnight, and filters by check-in while charting by check-out | Low | Open |
| U13 | `src/client/LoginPage.tsx` is unused (dead code) | Info | **Fixed** (T-26): deleted |
| U14 | The `settings` object in `scripts/api-smoke.mjs` has a duplicate `currency` key | Info | **Fixed** (T-04) |
| U15 | All operations use `any`; no lint; no type-check in CI (Vite doesn't type-check) | Medium | **Partly fixed** (T-16): CI runs on PRs; the probes and a critical-level audit gate the build; the build type-checks `src/` (Wasp SDK `tsc`); public operations are typed and zod-validated. Staff and admin operations still take `any` behind manual validation; no linter yet |
| U16 | Every CSS file is a single minified line in the source tree, which is unmaintainable | Low | **Fixed** (T-25): CSS formatted with Prettier; `AdminDashboard.tsx` split (447 → 369 lines) into `admin/format.ts`, `admin/BookingTable.tsx`, `admin/ActivityPanel.tsx`, and `ReportsPanel.tsx` (T-22). Floor, Team, and Setup could still be extracted |
| U17 | Node version mismatch: CI 24.22.1 vs README 22.12 | Low | **Fixed** (T-26): `.nvmrc` 24, `engines` >= 22.22.2 (Wasp 0.22 minimum), README updated; CI stays on 24.22.1 |
| U18 | Opening hours past midnight can't be configured (`openingTime < closingTime` enforced) | Low | Open (feature) |
| U19 | Walk-in capacity counts active visits only; booking check-in doesn't check capacity at all | Medium | **Fixed** (T-10): one occupancy model. Booking check-in swaps the booking's reservation for its visit, so its capacity is unchanged |
| U20 | Check-out has no confirmation; one mis-tap bills the guest and ends the session with no undo | Medium | **Fixed** (T-12): check-out asks for confirmation |
| U21 | On phones, each console tab was as wide as the screen, so only one tab showed (staff couldn't find "Floor & bills") | Medium | **Fixed** (T-01) |
| U22 | Overview "Bookings today" card says "N still to check in" but N counts every upcoming booking, not today's | Low | **Fixed** (T-12): counts only today's confirmed, not-yet-arrived bookings |
| U24 | `qa-probes.mjs` gave every operation every entity, so a missing `entities:` declaration in `main.wasp` (Q22) was invisible. It now scopes entities per operation from `main.wasp` | Medium | **Fixed** (T-04) |
| U26 | `updateBookingStatus` didn't declare `CafeSettings`/`CafeService`, so re-confirming a cancelled booking would have crashed in production. Q21 passed only because a crash also counts as "refused". Q21 now also requires a valid re-confirm to succeed | Medium | **Fixed** (T-10) |
| U27 | Q11 and Q12 depended on the time of day: they only exercised the bug near opening hours | Low | **Fixed** (T-10): both open the cafe all day and use the next whole-hour slot |
| U25 | Bookings table: the service name and "1 units · 60 min" run together ("PC gaming1 units") because the `<small>` isn't block-level in that cell | Low | **Fixed** (T-11) |
| U23 | No favicon (404 on every page), and `wasp start` failed because there was no `public/` directory | Low | **Fixed** (T-01) |

## Live checks (2026-12-06)

| Check | Result |
|---|---|
| HTTPS on domain, HTTP→HTTPS redirect | ✅ |
| Admin login, then overview | ✅ 200, full analytics |
| Staff login, then overview | ✅ 200, revenue fields `null` |
| Customer login, then overview | ✅ 403 |
| Anonymous overview | ✅ 401 |
| Unknown user vs wrong password | ✅ both 401 |
| CORS preflight from a foreign origin | ✅ no `Access-Control-Allow-Origin` |
| Web security headers | ❌ see S-08 (fixed in repo) |
| Ports 8098/8099 from the internet | ❌ **open over plain HTTP** (S-01) |
| Port 5432 | ✅ closed |
