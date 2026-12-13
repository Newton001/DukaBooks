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

**D12. Statutory rates are seeded only from official pages (updated in M2, see D26).** The table, lookup function, overlap guard, admin-only writes and audit are in place. Seed values will be added with official sources when payroll and tax are ported (M2/M5), as the brief requires. The prototype's values are recorded below for checking. They are not used anywhere.

**D13. Hosting: Vercel.** Chosen by the owner, 2026-12-12. Root directory `apps/web`. The Docker setup stays in the repo as a fallback.

**D14. SMS for phone OTP and messages: Africa's Talking**, connected to Supabase Auth through its Send SMS hook. Chosen because it has a free sandbox for development and testing. No provider sends real SMS for free: live messages are pay-as-you-go, and going live needs the owner's approval (brief section 8.2). Owner asked for the option with a free tier, 2026-12-12.

## M1

**D15. Languages in the URL.** English has no prefix (/home), Swahili is under /sw (/sw/home). next-intl reads the locale with next/root-params, which works with Cache Components. Swahili copy is a first draft: it needs review by a native speaker before launch.

**D16. Invites are links, shared by WhatsApp or SMS by the inviter.** No email is needed to invite someone. A link is single-use, lasts 7 days, works only for the email or phone it was made for, and only its hash is stored. Ownership cannot be given by invite; an owner changes a member's role to owner instead.

**D17. Sign-in: email and password, or phone and SMS code.** Phone sign-in creates the account on first use. Email links use a token hash (custom templates in supabase/templates), so they work on a different device from the one that signed up.

**D18. SMS codes go through Supabase's Send SMS hook to our endpoint (/api/hooks/send-sms), which sends them with Africa's Talking.** The hook is signed (Standard Webhooks) and checked. Sandbox by default.

**D19. Signed-in pages call connection() before reading the session**, so they never run inside a prerender or runtime prefetch. The local test server binds to localhost: with a 127.0.0.1 bind, Next 16.5 loops on next-intl's internal rewrite.

## M2

**D20. Master data is stored as versioned records, one table for all kinds** (`records`: products, locations, accounts, payment accounts, categories, contacts, employees, recipes, notes, quotations, shifts, salesmen, price lists). Each row is validated by the shared schemas (`packages/ledger/src/schemas.ts`) when it is written and again when it is read, so one bad row can never break the replay. Writes go only through `put_record`, which checks the permission for that kind. Typed tables can be split out later without changing the sync protocol. _Brief: master data uses version numbers with last-write-wins._

**D21. Last write wins, and the writer is told.** Each edit carries the version it started from. When that is no longer the stored version, the edit still applies and the app shows a notice ("your change to X replaced a change someone else made"). Repeated edits made offline are merged into one before sending. _Brief._

**D22. One sync endpoint, one change cursor.** `POST /api/sync` pushes the device's queue (records first, then entries in order, then voids) and pulls everything changed since the device's cursor (`rev`, one sequence for entries and records). It acts as the signed-in user, so RLS, the permission matrix, the period lock and numbering apply. Every pushed entry is parsed with the schemas and re-checked with the ledger's rules (stock on hand at the location, credit limit, unique KRA CU number, payroll month, known items, locations and pay methods) before it is inserted. Refused entries come back with a reason, stay out of the books on the device, and can be retried or discarded. _Brief: the server re-validates stock, credit limits and period lock._

**D23. Offline numbers (confirms D5).** Every device gets a code per business (T1, T2...). A sale made while offline that needs a receipt number now is numbered from that device's series (S-T2-0001) and keeps it; the database accepts such a number only in the sending device's own series. Every entry still takes the next gap-free sequence number. Entries that do not need a number at once get the server's number when they sync. Known edge: if a request reaches the server but the reply is lost, the device later shows the server's number for that entry.

**D24. The books run on the device.** `/home` loads the session on the server and then everything happens in the browser: IndexedDB (Dexie) holds each business's entries and records, and the ledger replays them locally, so every screen and report works offline. The service worker (Serwist) keeps the pages and scripts from the last online visit. Module screens are routed by the URL hash, so moving between them never needs the network.

**D25. Journal projection written by the server (D4).** After a sync that adds or voids entries, the server replays the business and rewrites `journal_lines` with the secret key. Without the key (not yet set on Vercel) the projection is skipped; device reports do not depend on it. It is a full rewrite for now; making it incremental is M8 load-test work.

**D26. Statutory rates seeded on 2026-12-13 from KRA and SHA pages:** PAYE bands (from 1 July 2023), personal relief, SHIF 2.75% (minimum KSh 300), Affordable Housing Levy 1.5% + 1.5%, VAT 16%, turnover tax 1.5% (KSh 1 million to 25 million). SHIF and the Housing Levy are deductible before PAYE (KRA list of allowable deductions). Where a page gives no start date, the row applies from 1 December 2026. Not seeded: **NSSF** (the Act fixes 6% + 6% and a Year 4 lower limit of KSh 9,000, but the upper limit is "3 times National Average Earnings" and the amount could not be confirmed on an official page), and a **reduced VAT rate** (KRA lists none). Payroll says which rates are missing instead of calculating. _Needs the owner's confirmation for NSSF._

**D27. Unit prices and costs may be fractions of a cent** (a pack of 3 for KSh 100 is 3,333.33 cents each), as in the prototype; every journal entry is still whole cents (D2). Zero amounts are accepted on money entries because prototype backups contain them; the screens still ask for amounts above 0.

**D28. Receipts:** 58 mm and 80 mm layouts in plain text, printed through the browser or sent as ESC/POS to a Bluetooth printer (Web Bluetooth: Chrome on Android and desktop). Report column and row text from the ledger is still English; screen text is English and Swahili.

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
