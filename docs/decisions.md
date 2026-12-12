# Decisions

Each entry: what was decided, why, and whether it still needs the owner's confirmation.

## M0

**D1. Replay in date order, then by sequence number.** The brief requires it (backdated entries must recalculate weighted average cost). The prototype replayed in entry order. On the prototype's sample data the two give identical figures, because each item's movements are already in date order. Golden fixtures are generated after a stable date sort so both sides replay the same order. _Settled by the brief._

**D2. Money in integer cents; each journal entry balances by construction.** Where one side of an entry is split across accounts (sales across category income accounts, cost of goods across category cost accounts), each part is rounded to the cent and the other side is the sum of the rounded parts. The prototype rounded each line separately, which could leave an entry a cent out, and its balance sheet and cash flow differences drifted by about 1e-10. Average unit cost is kept unrounded (fractional cents) so stock valuation matches the prototype. Effect on reports: the cost and profit columns of the sales, customer and salesman summaries now add up the posted cents, so they agree with the general ledger. They can differ from the prototype by up to KSh 0.05 over a month. _No change to how any transaction type posts._

**D3. Prototype bug fixed: stock ledger text for credit-note returns.** The prototype printed "Transfer from undefined". The port prints "Returned by (customer)". Wording only. Listed in `KNOWN_FIXES` in the golden test.

**D4. The journal is a projection of the transaction log.** `transactions` is the immutable record (append-only, voided never deleted). `journal_lines` is written only by the server's authoritative replay (`packages/ledger`) and is rebuilt for an organisation when a backdated entry changes average costs. A database constraint makes every entry's lines balance. Reports can read `journal_lines` for speed (load target: one year of data in under 2 s). _Confirmed by the owner, 2026-12-12._

**D5. Document numbers: one per-organisation sequence with the prototype's prefixes (S0001, P0002...).** Assigned by a database trigger when an entry reaches the server, with no gaps. A client re-sending an entry it already synced (same UUID) is skipped and uses no number. Entries made offline will use a separate series per device (for example S-T2-0001), so receipts print with a final number and two devices never clash. _Per-device series confirmed by the owner, 2026-12-12; built in M2 with offline sync._

**D6. Webhooks and callbacks: Next.js Route Handlers** (not Supabase Edge Functions). They share `packages/ledger` and the validation code with the rest of the app, deploy in one place, and run on both Docker and Vercel. Every callback will be stored raw before processing, and processing will be idempotent. _Brief: pick one and use it everywhere._

**D7. TypeScript 5.9 across the monorepo.** TypeScript 7 is out, but typescript-eslint does not support it yet and the Next.js template pins 5.x. Revisit when typescript-eslint supports TS 7.

**D8. Next.js 16.5 with Cache Components.** `proxy.ts` (formerly middleware) refreshes the Supabase session. Pages that read the session must render behind `<Suspense>`. `output: 'standalone'` for the Docker image; Vercel ignores it.

**D9. Database tests run on PGlite**, an in-process Postgres with a small shim for Supabase's roles and `auth.uid()`. They need no Docker and run in about 2 s. CI also starts the real Supabase stack, applies the migrations and lints the SQL functions.

**D10. Supabase key names follow the current Supabase scheme**: publishable key (`sb_publishable_…`) in the browser, secret key (`sb_secret_…`) on the server only.

**D11. Dates are calendar dates; timestamps are shown in the organisation's time zone** (default Africa/Nairobi). Report date maths uses UTC calendar arithmetic, so results do not depend on the server's time zone.

**D12. Statutory rates are not seeded yet.** The table, lookup function, overlap guard, admin-only writes and audit are in place. Seed values will be added with official sources when payroll and tax are ported (M2/M5), as the brief requires. The prototype's values are recorded below for checking. They are not used anywhere.

**D13. Hosting: Vercel.** Chosen by the owner, 2026-12-12. Root directory `apps/web`. The Docker setup stays in the repo as a fallback.

**D14. SMS for phone OTP and messages: Africa's Talking**, connected to Supabase Auth through its Send SMS hook. Chosen because it has a free sandbox for development and testing. No provider sends real SMS for free: live messages are pay-as-you-go, and going live needs the owner's approval (brief section 8.2). Owner asked for the option with a free tier, 2026-12-12.

## M1

**D15. Languages in the URL.** English has no prefix (/home), Swahili is under /sw (/sw/home). next-intl reads the locale with next/root-params, which works with Cache Components. Swahili copy is a first draft: it needs review by a native speaker before launch.

**D16. Invites are links, shared by WhatsApp or SMS by the inviter.** No email is needed to invite someone. A link is single-use, lasts 7 days, works only for the email or phone it was made for, and only its hash is stored. Ownership cannot be given by invite; an owner changes a member's role to owner instead.

**D17. Sign-in: email and password, or phone and SMS code.** Phone sign-in creates the account on first use. Email links use a token hash (custom templates in supabase/templates), so they work on a different device from the one that signed up.

**D18. SMS codes go through Supabase's Send SMS hook to our endpoint (/api/hooks/send-sms), which sends them with Africa's Talking.** The hook is signed (Standard Webhooks) and checked. Sandbox by default.

**D19. Signed-in pages call connection() before reading the session**, so they never run inside a prerender or runtime prefetch. The local test server binds to localhost: with a 127.0.0.1 bind, Next 16.5 loops on next-intl's internal rewrite.

### Prototype statutory values (unverified, for checking in M2/M5)

| Item                    | Prototype value                                                                            |
| ----------------------- | ------------------------------------------------------------------------------------------ |
| PAYE personal relief    | KSh 2,400 a month                                                                          |
| PAYE bands (monthly)    | 24,000 at 10%; next 8,333 at 25%; next 467,667 at 30%; next 300,000 at 32.5%; above at 35% |
| NSSF                    | 6% employee and 6% employer; lower limit 9,000, upper limit 108,000                        |
| SHIF                    | 2.75% of gross, minimum KSh 300                                                            |
| Affordable Housing Levy | 1.5% employee and 1.5% employer                                                            |
| VAT                     | 16% standard, 8% reduced                                                                   |
| Turnover tax            | Default 1% in the prototype settings (likely out of date: see Q6)                          |
