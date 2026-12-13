# Duka Books

Cloud bookkeeping, stock and POS for Kenyan shops (dukas) and SMEs. M-Pesa first, KRA eTIMS ready, works offline, built for low-end Android phones.

Status: **M0 (foundation)**. See [CHANGELOG.md](CHANGELOG.md) and [docs/decisions.md](docs/decisions.md).

## Repository layout

| Path                    | What it is                                                                                                                    |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `apps/web`              | Next.js 16 app (App Router, Cache Components, Tailwind 4). Standalone output for self-hosting.                                |
| `packages/ledger`       | The double-entry posting and replay engine and all reports. Pure TypeScript: runs in the browser (offline) and on the server. |
| `packages/integrations` | Contracts for Daraja, eTIMS, messaging, payment links and OCR. Implementations arrive in M3 to M7.                            |
| `packages/ui`           | Brand tokens.                                                                                                                 |
| `supabase`              | Migrations (schema, RLS, triggers), Supabase CLI config, and database tests.                                                  |
| `reference/prototype`   | The original single-file prototype. The functional spec, and the source of the golden test fixtures.                          |

## Requirements

- Node.js 22 or later (developed on 26 LTS), pnpm 12 (`npm i -g pnpm`)
- For running Supabase locally: Docker and the Supabase CLI (`pnpm dlx supabase`). Not needed for the tests.

## Setup

```sh
pnpm install
cp .env.example apps/web/.env.local   # fill in Supabase values when you have them
pnpm dev                               # http://localhost:3000
```

The app runs without Supabase credentials: the home page and the sample duka (`/demo`) need none. Anything that signs in needs them.

## Tests

```sh
pnpm test          # ledger golden + property tests, and database tests (RLS, triggers) on PGlite
pnpm lint
pnpm typecheck
pnpm --filter @duka/web build && pnpm --filter @duka/web e2e   # Playwright, desktop and 360 px Android
```

- **Golden tests** (`packages/ledger/test/golden.test.ts`) check the port against fixtures produced by running the prototype's own code (`pnpm --filter @duka/ledger golden` regenerates them).
- **Property tests** generate random valid transaction streams, entered in random order, and check that every entry balances, the trial balance, balance sheet and cash flow differences are 0, and stock value matches the inventory account.
- **Database tests** (`supabase/tests`) run every migration on an in-process Postgres and attack it: cross-tenant reads and writes, editing or deleting entries, posting into a closed period, unbalanced journals, role permissions.

## How the app works

- **On the device:** `/home` is the books workspace. Each business's entries and master records live in the browser (IndexedDB), the ledger replays them there, and every screen and report works offline. The service worker keeps the app shell. Module screens are `/home#pos`, `/home#stock`, `/home#reports/pl` and so on.
- **Sync:** `POST /api/sync` pushes what the device queued and pulls what changed. The server re-checks each entry (stock, credit limit, KRA CU number, period lock) and returns refusals the app shows. Offline sales use the device's number series (`S-T2-0001`).
- **Text:** English and Swahili in `apps/web/messages/{en,sw}.json` and `{en,sw}.books.json` (the books screens, under the `b` namespace).

## Environment variables

See [.env.example](.env.example). Secrets only ever come from the environment or the host's secret store.

| Variable                               | Where           | Notes                                                           |
| -------------------------------------- | --------------- | --------------------------------------------------------------- |
| `NEXT_PUBLIC_SUPABASE_URL`             | build + runtime | Required in production                                          |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | build + runtime | Required in production. Safe in the browser; RLS protects data  |
| `SUPABASE_SECRET_KEY`                  | runtime, server | Required in production. Bypasses RLS: webhooks and jobs only    |
| `NEXT_PUBLIC_APP_URL`                  | build + runtime | Required in production                                          |
| `APP_ENV`                              | runtime         | `production` makes the server refuse to start without the above |
| `SEND_SMS_HOOK_SECRET`                 | runtime, server | Supabase Send SMS hook secret (`v1,whsec_...`)                  |
| `AT_USERNAME`, `AT_API_KEY`            | runtime, server | Africa's Talking. Username `sandbox` for the sandbox            |
| `AT_ENV`                               | runtime, server | `sandbox` (default). `production` sends real SMS: ask first     |
| `AT_SENDER_ID`                         | runtime, server | Optional registered sender ID                                   |

## Database

```sh
pnpm dlx supabase start          # local stack (Docker), applies supabase/migrations
pnpm dlx supabase db push        # apply migrations to the linked project (ask first: see brief section 8)
```

## Deploy

The app is hosted on **Vercel** (project `duka-books-mhv5`, team Helvian): every push to a branch gets a preview, `main` goes to production. Hosted Supabase setup (Auth URLs, email templates, SMS hook) is in [docs/supabase-setup.md](docs/supabase-setup.md). More in [docs/deploy.md](docs/deploy.md).

- **Vercel**: root directory `apps/web`; environment variables as in the table above.
- **Self-hosted**: `Dockerfile` builds the standalone server; run it behind a reverse proxy with TLS. Health check: `GET /api/health`.

## Ground rules (from the brief)

- The double-entry ledger is the single source of truth. Entries are voided, never deleted.
- Money is integer cents. Stock is weighted average, replayed in date order.
- Tax and statutory rates live in `statutory_rates` (effective-dated, with source and verification date). Never hard-coded.
- The period lock is enforced in the database.
- The product is not KRA-certified and must never say it is.
