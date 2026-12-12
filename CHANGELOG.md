# Changelog

## M0: Foundation (2026-12-12)

### Added

- Monorepo: pnpm workspaces and Turborepo, TypeScript strict, ESLint, Prettier, GitHub Actions CI (lint, typecheck, tests, Playwright, migrations on the Supabase stack, dependency audit).
- `packages/ledger`: TypeScript port of the prototype's posting and replay engine (all 19 transaction types) and all 25 reports, with money in integer cents, date-order replay, document numbering, period lock, voiding, invariant checks, a prototype backup importer and the sample duka generator.
- Golden tests: the port reproduces the prototype's journal entry for entry, to the cent, and every report over three date ranges on two data sets (the prototype's sample duka, and an extended set using every transaction type, VAT, custom accounts, categories, payment accounts, vans, payroll and a voided entry).
- Property tests: 450 random transaction streams per run, entered in random order.
- `supabase/migrations`: organisations, memberships, roles and a permission matrix, append-only transactions with gap-free per-org numbering and idempotent re-send, database-enforced period lock, journal projection with a balance check, effective-dated statutory rates, audit log. RLS on every table.
- Database tests on PGlite (23 tests), including cross-tenant attacks.
- `apps/web`: Next.js 16 app with the brand theme (light and dark), env validation, Supabase clients (server, browser, admin) and session refresh, a health endpoint, and a sample duka page showing the ledger's reports and checks.
- Self-hosting `Dockerfile` (standalone output) and Vercel notes.

### Changed from the prototype

- Replay is in date order (the prototype replayed in entry order). No figure changes on the sample data.
- Journal amounts are whole cents and every entry balances exactly. Sales, customer and salesman summaries now total the posted cost of goods, so they agree with the ledger (they could differ from the prototype by up to KSh 0.05).
- The stock ledger shows credit-note returns as "Returned by (customer)" instead of "Transfer from undefined".
