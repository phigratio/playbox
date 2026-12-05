# Playbox

A Wasp operations and booking app for a gaming cafe. It keeps public customer booking, service capacity, visits, snack tabs, checkout, admin configuration, and weekly sales reporting in one small app.

## Features

- Customer booking by date, time, service, player count, and service units.
- Phone bookings and walk-in check-in from the staff console, with separate Admin, Staff, and Customer roles.
- Admin-configurable services such as Pool, PS5, PC gaming, or custom offers. Each service has its own rate, hourly/fixed billing, duration, and parallel capacity.
- Timed visits with service-specific automatic bills and snack charges.
- Admin-managed opening hours, slot increments, player limit, timezone, public landing copy/image, cafe contact details, service catalog, and snack menu.
- Weekly revenue, average bill, snack sales, service sales, and service peak-hour reports.
- Email signup allowlists: addresses in `ADMIN_EMAILS` receive `ADMIN`, `STAFF_EMAILS` receive `STAFF`, and other signups receive `CUSTOMER`.

## Local Development

Install Wasp 0.20 and Node.js 22.12 or newer. Copy `.env.server.example` to `.env.server`, set SMTP details and role allowlists, and copy `.env.client.example` to `.env.client`.

```sh
wasp start db
wasp db migrate-dev
wasp start
```

Run `npm run test:api` for service availability, capacity, authorization, booking, and bill-calculation smoke checks. Run `npm run build` for the Wasp and React production builds.

Run `npm run seed` after migrating to insert the default cafe configuration, services, snacks, sample future bookings, completed visits, and bills. To create demo logins, set `PLAYBOX_SEED_USERS=true` and unique passwords for the three `PLAYBOX_SEED_*_PASSWORD` variables. The seed uses Wasp's password hashing and marks these demo accounts verified. Never commit populated environment files or demo passwords.

## Production Deployment

The included Compose stack is isolated from other apps and uses a private PostgreSQL container. Web and API bind to localhost on ports `8098` and `8099`; the shared host Nginx vhost proxies them under one origin.

1. Copy `.env.production.example` to `.env.production` and set unique database/JWT secrets, valid SMTP credentials, the owner's `ADMIN_EMAILS`, and the public URLs.
2. Build the client with the matching API origin: `REACT_APP_API_URL="$PLAYBOX_API_URL" npm run build`.
3. Start the stack with `docker compose --env-file .env.production up -d --build`.

`.github/workflows/deploy.yml` runs the build and API checks on pushes to `main`, then deploys and seeds the VPS. Add the GitHub Actions secret `PLAYBOX_SSH_PRIVATE_KEY`; `PLAYBOX_SSH_PASSPHRASE` is optional for an encrypted key. The first deployment generates unique demo passwords and stores them in `~/projects/muqtu/playbox/INITIAL_CREDENTIALS.txt` with mode `600`; this file is excluded from Git and Docker builds.

The initial Prisma migration runs when the API container starts. Do not expose the admin login over plain HTTP for real customer data or passwords; configure an HTTPS domain/reverse proxy and set both public origins to that HTTPS host first. Update the email sender in `main.wasp` to an address verified by the SMTP provider before enabling staff signup.

### HTTPS on astareo-vps-1

The current temporary host is `playbox.72.62.247.199.nip.io`, which resolves to the VPS. The deployment installs `deploy/https-vhost.conf` into the shared Nginx configuration. Nginx and Certbot require root, so a VPS admin must run `sudo nginx -t && sudo certbot --nginx --redirect -d playbox.72.62.247.199.nip.io --agree-tos --email <your-email> --non-interactive` once. After the certificate is issued, configure the GitHub secret `PLAYBOX_SSH_PRIVATE_KEY` and trigger the workflow; it rebuilds with HTTPS origins and binds the app containers to localhost. For a branded production URL, replace the nip.io hostname with a DNS name you control and point its A record at `72.62.247.199`.
