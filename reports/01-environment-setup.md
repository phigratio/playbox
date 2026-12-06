# 01: Environment setup

## Findings

| Item | State on the Windows host |
|---|---|
| Project stack | Wasp 0.20 (React 19, Vite 7, Express, Prisma 5.19.1, PostgreSQL 16). **No Python code.** |
| Node | v22.12.0 (meets README minimum 22.12; CI uses 24.22.1) |
| Wasp CLI | **Not installable on Windows.** npm package `@wasp.sh/wasp-cli` declares `os: linux, darwin` |
| WSL | Ubuntu-22.04 present, no Node or Wasp. Install via a piped remote script was blocked by a permission rule |
| Docker Desktop | Installed (29.0.1) but daemon not running, so no local Postgres |
| `npm install` | Can't succeed until Wasp generates `.wasp/out/sdk/wasp` (the `wasp` dependency is `file:.wasp/out/sdk/wasp`) |

## What was set up

- Branch `Ares` created from `main` (`479afbe`).
- Python virtual environment at `.venv/` (Python 3.11.9), as requested. Added `.venv/` to `.gitignore`. Nothing in the project uses it.
- A verification harness, kept outside the repo in the session scratchpad:
  - a Node loader hook that stubs `wasp/server` (`HttpError`) and `wasp/auth/providers/types`, so `operations.ts` runs without a Wasp build;
  - TypeScript 5.8.2, React 19 types, lucide-react, react-router-dom 6, and Prisma 5.19.1, for type-checking and schema validation.

## Recommended setup (Ubuntu 22.04)

See the command block in `00-HANDOFF.md`. Summary:

1. Install Node 22 (nvm), `npm i -g @wasp.sh/wasp-cli@0.20.2`, and Docker.
2. Copy `.env.server.example` to `.env.server` and `.env.client.example` to `.env.client`.
3. Run `wasp start db`, then `wasp db migrate-dev`, `npm run seed`, and `wasp start`.
4. Run `npm run build` and `npm run test:api`, then `node --experimental-strip-types scripts/qa-probes.mjs`.

## Environment hygiene notes

- `.env.server.example` puts real-looking addresses in `ADMIN_EMAILS` and `STAFF_EMAILS`. Anyone who signs up with an address on that list gets the role automatically, so keep the local list to addresses you control.
- Never put the production demo passwords into local `.env.*` files. Generate local-only ones, for example `openssl rand -hex 20`.
- CI uses Node 24.22.1 while the README says 22.12+. Pick one and pin it in `package.json` `engines` and `.nvmrc` (see `05-improvements.md`).

## Ubuntu 22.04 setup as done (2026-12-06, T-01)

- **Node 24.23.0**, installed from the official `nodejs.org` tarball (SHA-256 checked against `SHASUMS256.txt`) into `~/.local/node`, with no nvm and no `curl | bash`. Add `~/.local/node/bin` to `PATH`.
- **Wasp CLI 0.20.2**: `npm i -g @wasp.sh/wasp-cli@0.20.2`. **Docker 29** was already installed, and the user can run it without sudo.
- Local `.env.server` points SMTP at a dummy, sets `SKIP_EMAIL_VERIFICATION_IN_DEV=true`, and seeds three `@local.test` accounts with random local passwords from `openssl rand`.
- `wasp start db` publishes the dev Postgres on **`0.0.0.0:5432`** with Wasp's well-known dev password. That's Wasp's default and fine on a trusted LAN, but on untrusted networks firewall port 5432, or run your own Postgres on `127.0.0.1` and set `DATABASE_URL`.
- Since Wasp 0.21 (T-08), dev and production both use `.wasp/out`, and `package-lock.json` lists the `.wasp/out/*` workspaces. Commit it whenever dependencies change. On 0.20, `wasp start` used to rewrite it with dev-only workspaces.
- The browser pass uses `npm install --no-save playwright-core` with the system Google Chrome (`CHROME_PATH`), so no Playwright browser download is needed.
