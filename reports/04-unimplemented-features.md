# 04: Unimplemented or partial features

Compared against what the README advertises and what a gaming-cafe booking and POS app needs. **Priority:** P1 (needed for safe real-world use) · P2 (important) · P3 (nice to have).

| # | Feature | Current state | Priority |
|---|---|---|---|
| F-01 | **Password change and admin password reset** | **Done (T-03):** `/account` password change; admin reset with a one-time password; forced change after a temporary password | P1 |
| F-02 | **Team / user management** (list users, change role, deactivate) | **Done (T-03):** Team tab: list, role, deactivate, reset, create member without email | P1 |
| F-03 | **Unpaid bills ledger** (all outstanding bills, not just the last 7 days) | **Done (T-05):** floor and unpaid ledger have no date window; overview shows the outstanding total | P1 |
| F-04 | **Audit log / activity feed** | **Done (T-07):** Activity tab. Not done: retention or pruning policy, CSV export, per-record history on bookings | P1 |
| F-05 | **Customer accounts that do something** | **Done (T-20):** online bookings made while signed in are linked to the account; `/account` → My bookings; self-cancel until 60 min before the start (audited). Not done: self-reschedule | P2 |
| F-06 | **Booking confirmation** (email or SMS) and lookup by reference | **Mostly done (T-21):** public `/my-booking` lookup and cancel by reference + phone (rate-limited); staff search by reference (T-13); confirmation email for signed-in customers (best-effort; **needs SMTP, S-10**). Not done: SMS (needs a provider) | P2 |
| F-07 | **Edit and delete services and snacks** (name, price, capacity, duration) | **Done (T-18):** Edit on every service and menu row; hiding is the archive (hidden items sort last). Edits don't change existing bookings, which keep their own price and length | P2 |
| F-08 | **Void or remove snack lines; discounts; void or refund bills** | **Mostly done (T-19):** void snack lines on open tabs; discounts on unpaid bills (reason required; staff capped at 25%, admins uncapped; audited). Not done: voiding or refunding an already-paid bill | P2 |
| F-09 | **Payment method and amount tendered** (cash, card, bKash/Nagad), receipts, printing | **Mostly done (T-19):** payment method recorded (cash, card, bKash, Nagad, other); printable receipt page; recently paid list. Not done: amount tendered or change | P2 |
| F-10 | **No-show handling** (`NO_SHOW` status, auto-release after a grace period) | **Mostly done (T-11):** `NO_SHOW` status; staff mark it after the start time; overdue confirmed bookings from the past week stay listed and highlighted. Not done: automatic release after a grace period (needs a Wasp job). The `WALK_IN` enum value is still unused | P2 |
| F-11 | **Booking management views**: past bookings, date picker, search by name or phone, pagination | **Done (T-13)**; staff can also search by the customer's booking reference (part of F-06) | P2 |
| F-12 | **Reports**: date range, CSV export, daily cash-up | **Done (T-22):** admin Reports tab: today, yesterday, 7 days, this month, or a custom range up to a year; net, collected, discount, and unpaid totals; cash-up by payment method; by service; by day; bill list; CSV export (formula-safe) and print | P2 |
| F-13 | **Capacity coordination** between walk-ins, bookings, and venue player capacity | **Done (T-10, T-14)**: one model for service units and venue-wide players across bookings, walk-ins, and guests on the floor | P2 |
| F-14 | **Variable booking length** (e.g. 2 hours of PS5) | **Partly done (T-24):** online and phone bookings can be 1–3 back-to-back sessions, checked against capacity for the whole span. Not done: overnight opening hours (closing after midnight); the capacity model is keyed by cafe day | P3 |
| F-15 | **Overnight hours, holidays, special closures** | **Done (T-24):** admin closed dates with a note (Cafe setup); the booking page says "closed (Eid holiday)"; the admin is warned about existing bookings on that day; audited | P3 |
| F-16 | **Session timer and overtime alerts** on the floor view | **Done (T-15, T-27):** elapsed time and running bill on each guest, refreshed every 30 s; guests past their service's session length are highlighted ("Over by 23 min") and counted in the panel header | P3 |
| F-17 | **Localization** (Bangla) and locale-aware number formats | `en-BD` hard-coded | P3 |
| F-18 | **Automated tests**: integration against Postgres and browser E2E | Mocked smoke test only | P1 (engineering) |
| F-19 | **Backups** of the Postgres volume, plus a restore runbook | **Done (T-17):** `deploy/backup.sh` (verified dump, 14-day rotation, off-box copy hook) and `deploy/restore.sh`, drill rehearsed; **the owner must install the cron job and choose off-box storage** (`deploy/OPERATIONS.md`) | P1 (ops) |
| F-20 | **Health and monitoring** (uptime, error tracking) | **Partly done (T-17):** `GET /health` checks the database; Docker healthcheck and nginx template use it. Still needed from the owner: an external uptime monitor. Error tracking (Sentry) is optional and not installed | P2 (ops) |

Implementation notes for each item are in `05-improvements.md`, and the order of work is in `06-todo.md`.
