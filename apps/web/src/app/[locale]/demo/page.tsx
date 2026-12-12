import type { Metadata } from 'next';
import { Link } from '@/i18n/navigation';
import { checkInvariants, replay, runReport, sampleBook, c2 } from '@duka/ledger';
import { ReportTable } from '@/components/report-table';

export const metadata: Metadata = { title: 'Sample duka' };

/** The sample is fixed to the prototype's reference date so the figures never change. */
const AS_OF = '2026-11-27';
const FROM = '2026-11-01';

async function load() {
  'use cache';
  const book = sampleBook(AS_OF);
  const R = replay(book);
  const o = { from: FROM, to: AS_OF, timeZone: 'Africa/Nairobi' };
  return {
    shop: book.shop,
    count: book.tx.length,
    pl: runReport(book, 'pl', o, R),
    bs: runReport(book, 'bs', o, R),
    tb: runReport(book, 'tb', o, R),
    cf: runReport(book, 'cf', o, R),
    checks: checkInvariants(book, FROM, AS_OF, R),
  };
}

export default async function DemoPage() {
  const d = await load();
  const checks = [
    ['Trial balance difference', d.checks.trialBalanceDiff],
    ['Balance sheet difference', d.checks.balanceSheetDiff],
    ['Cash flow difference', d.checks.cashFlowDiff],
    ['Unbalanced entries', d.checks.unbalancedEntries.length * 100],
  ] as const;
  return (
    <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-4 px-4 py-6">
      <nav>
        <Link href="/" className="text-sm text-accent underline-offset-2 hover:underline">
          ← Duka Books
        </Link>
      </nav>
      <header>
        <h1 className="font-display text-2xl font-bold">{d.shop}</h1>
        <p className="text-sm text-muted">
          {d.count} entries, {FROM} to {AS_OF}. Every figure below comes from the double-entry
          ledger.
        </p>
      </header>
      <section aria-labelledby="checks" className="rounded-xl border border-line bg-soft p-4">
        <h2 id="checks" className="font-semibold">
          Ledger checks
        </h2>
        <ul className="mt-2 grid gap-1 text-sm sm:grid-cols-2">
          {checks.map(([k, v]) => (
            <li key={k} className="flex justify-between gap-4" data-check={k}>
              <span>{k}</span>
              <b className={v === 0 ? 'text-good' : 'text-bad'}>{v === 0 ? '0 ✓' : c2(v)}</b>
            </li>
          ))}
        </ul>
      </section>
      <ReportTable title="Profit and loss" report={d.pl} />
      <ReportTable title="Balance sheet" report={d.bs} />
      <ReportTable title="Cash flow statement" report={d.cf} />
      <ReportTable title="Trial balance" report={d.tb} />
    </main>
  );
}
