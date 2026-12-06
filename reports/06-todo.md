# 06: Ordered to-do list

The order is risk first: production exposure, then revenue and integrity, then security depth, then features, then polish. IDs are referenced from the other reports.

## Now (owner and ops, no code)
- [ ] **T-00a** Redeploy production so ports 8098/8099 bind to localhost only, and confirm from outside that both are closed (S-01).
- [ ] **T-00b** Rotate all three demo passwords, then delete `INITIAL_CREDENTIALS.txt` on the VPS (S-02). T-03 is done: after deploying `Ares`, follow the steps under S-02.
- [ ] **T-00c** Apply the nginx rate-limit and `server_tokens off` changes to the live vhost by hand (S-03, S-16).
- [ ] **T-00d** Add the `PLAYBOX_SSH_FINGERPRINT` GitHub secret (S-15).
- [ ] **T-00e** Configure real SMTP and a verified sender in `main.wasp` (S-10).

## Next (code, in this order)
- [x] **T-01** On Ubuntu: `wasp build`, `npm run test:api`, `scripts/qa-probes.mjs`, and a manual browser pass over every tab as Admin, Staff, and Customer. Fix anything the `Ares` changes broke.
- [ ] **T-02** Merge `Ares` into `main` through a reviewed PR, then deploy (this ships the S-08/S-11–S-15 fixes and the S-01 CI guard).
- [x] **T-03** Users and passwords: password change, admin password reset, team tab, role change, deactivate (S-02, S-09, F-01, F-02).
- [x] **T-04** Atomic booking with a transaction and advisory lock (S-05, Q10).
- [x] **T-05** Unpaid bills ledger independent of the 7-day window (Q18, F-03).
- [x] **T-06** App-level login and booking rate limiting plus per-account lockout (S-03, S-04).
- [x] **T-07** Audit log model, writes from every staff/admin action, Activity tab (S-07, F-04).
- [ ] **T-08** Upgrade Wasp 0.20.2 → 0.26.x, re-run the audit, add Dependabot (S-06). *Progress 2026-12-06: Wasp 0.22.0 done and verified (audit 13 → 5) and Dependabot added. 0.23+ is blocked by a root-route hydration error; see `05-improvements.md` §2.6.* *Originally deferred to after T-12:* it rewrites `main.wasp` into the new spec format and changes the Docker, nginx, and CI layout, which can't be verified against the VPS from here. The step-by-step plan is in `05-improvements.md` §2.6.
- [x] **T-09** Booking anti-spam: per-phone cap, optional Turnstile (S-04).
- [x] **T-10** One capacity model covering walk-ins, bookings, and active visits (Q11, Q12, U19, F-13).
- [x] **T-11** Check-in only on the booking day; `NO_SHOW` status (Q15, F-10).
- [x] **T-12** UI fixes: reset forms after success, customer sign-out on `/admin`, accurate open-days text, confirm before check-out, "still to check in" count, booking table service cell spacing (U03–U05, U20, U22, U25).
- [x] **T-13** Booking views: date range, search, pagination, past bookings (U11, F-11).
- [x] **T-14** Venue-wide player capacity (Q13).
- [x] **T-15** Billing policy settings (grace period and increment), after confirming with the owner (Q14). *Built with defaults equal to today's rule (no grace, whole hours); **the owner still needs to choose the policy** in Cafe setup → Billing.*
- [x] **T-16** Typed operations with zod validation; add `tsc` and the audit to CI; run CI on PRs (U15). *Partly done: CI, audit, probes, and typed and zod-validated public operations. Staff and admin operations still use `any` behind manual validation; adding a linter is still open.*
- [x] **T-17** Postgres backups and restore runbook; uptime and error monitoring (F-19, F-20). *Scripts, `/health`, and the runbook are done. **Owner:** install the backup cron with off-box copy, add the `/health` location to the live vhost, and set up an uptime monitor (`deploy/OPERATIONS.md`).*

## Later (features and polish)
- [x] **T-18** Edit and archive services and snacks in the UI (F-07).
- [x] **T-19** Void snack lines, discounts, payment method, receipts (F-08, F-09).
- [x] **T-20** Customer accounts: link bookings, "My bookings", self-cancel (F-05).
- [x] **T-21** Booking confirmation by email or SMS; lookup by reference (F-06).
- [x] **T-22** Reports: date range, CSV export, daily cash-up (F-12).
- [x] **T-23** Enforce the full CSP; self-host fonts and the hero image (S-08, S-19).
- [x] **T-24** Variable booking length, overnight hours, holidays (F-14, F-15). *Variable length (1–3 sessions) and closed dates are done. Overnight hours aren't: the capacity model is keyed by cafe day, so midnight crossing needs a separate change.*
- [x] **T-25** Accessibility pass (font sizes, contrast, focus order), split `AdminDashboard.tsx`, un-minify CSS (U10, U16).
- [x] **T-26** Remove infrastructure details from the repo (S-17); Node version alignment (U17); remove dead code (U13, U14). ***Owner:** before the next deploy, add the repository variables `PLAYBOX_VPS_HOST`, `PLAYBOX_VPS_USER`, `PLAYBOX_APP_DIR`, `PLAYBOX_WEB_URL`, and `PLAYBOX_API_URL`, using the values the old workflow hard-coded (see `.github/workflows/deploy.yml` on `main`).*
- [ ] **T-27** Bangla localization (F-17); session timer and overtime alerts (F-16). *Session timer and overtime alerts done (2026-12-06). Bangla localization is still open: it needs an i18n library and translated strings, ideally reviewed by a native speaker.*
