# Duka Books

Bookkeeping and point of sale for Kenyan small businesses: from a neighbourhood duka to a multi-branch wholesaler.
Sell at the till, track stock and customer debts (deni), take M-Pesa, and get real double-entry accounts without
having to understand accounting.

**Live:** https://duka-books-mhv5.vercel.app · **Stack:** Next.js 16, React 19, TypeScript, Tailwind 4, Supabase, Vercel

---

## What it does

| Area | Features |
|---|---|
| **Selling** | Point of sale with barcode scanning (camera or USB/Bluetooth scanner), product variants (sizes, colours), split payments, held tickets, cash shifts, quotations, invoices, credit notes, recurring invoices, delivery notes, thermal receipts (58/80 mm) |
| **M-Pesa** | Payment requests to the customer's phone (STK push) with automatic confirmation; manual recording; M-Pesa and bank reconciliation |
| **Customer debts (Deni)** | Who owes what, debt ageing, statements, repayment plans with on-track/behind tracking, WhatsApp and SMS reminders, credit limits |
| **Lipa Pole Pole** | Lay-by: deposits held as a liability until goods are collected, refunds with a fee |
| **Stock** | Multiple locations and vans, transfers and write-offs, stocktake, expiry dates and batches, reorder suggestions, barcode label printing, recipes and production |
| **Buying** | Purchase orders, partial deliveries, supplier bills on credit, supplier returns |
| **Money** | Expenses, recurring expenses, petty cash, loans, fixed assets with depreciation, owner capital and drawings |
| **Payroll** | Kenyan PAYE, NSSF, SHIF and housing levy; payslips; salary advances recovered from the next payroll |
| **Reports** | Profit and loss, balance sheet, cash flow, trial balance, ledgers, tax summary, aged debts, budget vs actual, year-end close; PDF, CSV and Excel export |
| **Insights** | Plain-language notes on the home screen, analytics (best sellers, margins, busiest hours, slow stock), daily SMS summary |
| **Owner controls** | Server-written activity log, risk alerts (voids, cash shortages, sales below cost, back-dated entries), staff rules, roles: owner, cashier, accountant (read-only) |
| **Everywhere** | Works offline and syncs, live updates across devices, English / Kiswahili / Sheng, two-step sign-in, business types that show only the modules you need |

## How it works

- **One document per business.** A business's books are a single JSON *book* (products, transactions, contacts and
  so on) stored in the `duka_books` table, with a revision number for safe concurrent saves.
- **The ledger is derived, never stored.** `lib/duka/engine.ts` replays every transaction into double-entry journals
  (`replay(book)`), so stock, balances and reports are always consistent with the transactions. Voided transactions
  stay in the book but drop out of the ledger.
- **Every save goes through the server.** `app/api/business/route.ts` checks the user's role, plan limits and the
  revision, writes the activity log (`lib/duka/audit.ts`), and then saves. Cashiers never receive the books: the till
  gets a product list from the server, and each sale is validated and posted there.
- **Offline first.** A service worker (`public/sw.js`) lets the app open without internet. The books are cached in
  IndexedDB, changes made offline are merged with the server copy when the connection returns
  (`lib/duka/offline.ts`), and the staff till queues its sales.
- **Translation** happens when the page is rendered, from a dictionary per language (`lib/duka/sw.ts`,
  `lib/duka/sheng.ts`, `lib/duka/i18n.ts`). Untranslated text stays in English.

## Project layout

```text
app/
  page.tsx                  the whole app (client) mounts here
  admin/                    platform admin dashboard (platform_admins only)
  api/business/             main server API: books, saves, cashier sales, team, exports, M-Pesa, SMS
  api/mpesa/callback/       Safaricom STK push results
  api/cron/daily-summary/   8 pm SMS summary (Vercel cron)
  api/account/delete/       permanent account deletion
  api/billing/, api/webhooks/paystack/   subscriptions
components/duka/            screens: app shell, POS, sales, stock, purchasing, deni, money, reports, settings, …
lib/duka/                   engine, reports, offline, audit, insights, integrations, exports, translations
supabase/migrations/        database schema (apply in order)
tests/                      accounting tests (Vitest)
public/sw.js                service worker
```

## Running locally

Requirements: Node.js 22 or later and pnpm 10.

```bash
pnpm install
cp .env.example .env.local   # or create it; see the table below
pnpm dev                     # http://localhost:3000
```

The minimum to load the app is the Supabase URL and publishable key. Saving books needs `SUPABASE_SECRET_KEY`.

| Variable | Needed for |
|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | Everything |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Everything (public, protected by row-level security) |
| `NEXT_PUBLIC_APP_URL` | Invitation and email links, M-Pesa callback address |
| `SUPABASE_SECRET_KEY` | Server API: loading and saving books, team, exports |
| `PAYSTACK_SECRET_KEY`, `PAYSTACK_PUBLIC_KEY`, `PAYSTACK_WEBHOOK_URL` | Subscriptions and billing |
| `MPESA_ENV`, `MPESA_CONSUMER_KEY`, `MPESA_CONSUMER_SECRET`, `MPESA_SHORTCODE`, `MPESA_PASSKEY` | M-Pesa payment requests (`MPESA_ENV=sandbox` or `production`) |
| `AT_USERNAME`, `AT_API_KEY`, `AT_SENDER_ID` (optional) | SMS via Africa's Talking (`AT_USERNAME=sandbox` for testing) |
| `CRON_SECRET` | Protects the daily SMS summary job |

Never commit real keys. In production they live in Vercel → Settings → Environment Variables, marked Sensitive.

## Commands

```bash
pnpm dev          # development server
pnpm build        # production build
pnpm test         # accounting tests
pnpm exec tsc --noEmit   # type check
```

## Tests

`tests/accounting.test.ts` checks that every kind of entry keeps the books balanced (debits equal credits),
checks the exact money for key flows (sales, debts, Lipa Pole Pole, loans, purchases and returns, stocktake, petty
cash, depreciation and disposal, payroll advances, year-end), checks the offline merge and activity log, and runs
300 random transactions to make sure nothing ever unbalances the books. GitHub Actions runs the tests and the type
check on every push (`.github/workflows/test.yml`).

## Database

Migrations live in `supabase/migrations/` and are applied in filename order. With the Supabase CLI linked to the
project:

```bash
npx supabase db push --linked
```

Row-level security is on for every table. Browsers can only read what the owner policies allow; the books, M-Pesa
requests, SMS log and billing tables are written by the server with the secret key.

To give someone access to `/admin`, run in the Supabase SQL editor:

```sql
insert into public.platform_admins (user_id)
select id from auth.users where email = 'admin@example.com';
```

## Deployment

Pushing to `main` deploys production on Vercel. `vercel.json` schedules the daily SMS summary at 17:00 UTC
(8 pm in Kenya). Database changes are applied separately with `supabase db push`.

## Status and roadmap

Built and live: everything in the table above, with M-Pesa and SMS running against sandbox keys.

Next:

- **Kenya go-live:** live M-Pesa till/paybill, automatic matching of payments made straight to the till (C2B),
  paying suppliers and staff (B2C), eTIMS integration with KRA
- **Duka AI:** an assistant that answers questions about the business from the books (needs an Anthropic API key)
- Restaurant and service modes, serial numbers and warranties, discount and expense approvals, month-by-month budgets,
  imports from other bookkeeping systems
- Native-speaker review of the Kiswahili and Sheng wording

M-Pesa payment records and CU numbers are bookkeeping records: Duka Books does not file taxes or eTIMS returns yet.
Tax rates are editable settings and should be confirmed before filing.
