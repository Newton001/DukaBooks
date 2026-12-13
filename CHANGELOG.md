# Changelog

## M2: Parity with the prototype, multi-user, online and offline (in progress)

### Added

- The books run on each device and sync: entries and master data live in the browser (IndexedDB), work with no signal, and sync through `/api/sync`. Offline sales are numbered from the device's own series (S-T2-0001). The server re-checks every entry (stock, credit limit, KRA CU number, period lock) and refused entries are shown with the reason, to retry or discard. Edits to the same record from two devices: the last one wins and the app says so.
- Offline app shell (Serwist service worker).
- Every prototype module, in English and Swahili: Home dashboard and Start here; POS with shifts per till, held tickets, change, pack sizes, price lists and salesmen; Sales with invoices, quotations, credit notes, empties and payments received (with withholding tax); Purchases and supplier payments; Expenses with tags; Stock with products, packs, prices, categories, returnable containers, opening stock, transfers, write-offs, vans (load, close, shortages), locations and import from .xlsx or .csv; Contacts with credit limits, terms, price lists, the intercompany flag and opening balances (one by one or pasted); Employees; Payroll with pay-outs and payslips; Manufacturing (recipes and production); Notes; Money (debtors, creditors, owner money, all entries with void); Accounting (chart of accounts, journals, payment accounts, salesmen, price lists, product categories); all 25 reports with PDF and Excel export carrying the business name, KRA PIN and logo; Business settings (details and logo, module switches, selling defaults, tax, controls, backup download and restore, including prototype backups).
- Thermal receipts at 58 mm and 80 mm, by browser print or a Bluetooth ESC/POS printer.
- Database: versioned master records, device number series, a change cursor, the server-written journal projection, six new permissions, and statutory rates confirmed on KRA and SHA pages (with source and date). 13 new database tests.
- Tests: ledger schema, business-check and payroll tests (payroll reproduces the prototype to the cent); sync engine tests (offline numbering, reconnect, refusals, conflicts); file tests (Excel, CSV, PDF, receipts, backups); Playwright journeys for sign up → products → cash and M-Pesa sales → P&L, and an offline sale that syncs on reconnect.

### Changed

- `/home` is now the books workspace. Payroll needs the NSSF rates to be confirmed before it can calculate (see docs/decisions.md D26).

## M1: Accounts, organisations, security (2026-12-12)

### Added

- Sign-up and sign-in with email and password, or a Kenyan phone number and SMS code (Africa's Talking through the Supabase Send SMS hook, sandbox). Password reset. Email links work on any device.
- English and Swahili, with a language switch on every screen.
- Onboarding: create a business (name, KRA PIN, tax regime). Home shows the Start here checklist.
- People: members and roles, change role, remove (the last owner is protected), invite by single-use link for an email or phone shared on WhatsApp, and a table of what each role can do.
- Audit log page: who did what, when, from which device. Close or reopen a period (enforced by the database).
- Several businesses per person, with a switcher.
- Database: profiles, invitations (hashed tokens), member listing and the caller's permissions. 9 new database tests.
- Playwright journeys against a local Supabase in CI, on desktop and 360 px: sign-up with email confirmation, onboarding, invite and join by phone, a cashier's limited view, closing a period, the audit log, Swahili.
- Hosting: Vercel previews per branch; migrations applied to the hosted Supabase project.

### Fixed

- A build without Supabase environment variables no longer fails while prerendering signed-in pages.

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
