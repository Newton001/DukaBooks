import { buildChart } from './accounts';
import { replay } from './engine';
import { runReport } from './reports';
import type { Book, IsoDate, ReplayResult } from './types';

export interface InvariantReport {
  /** every journal entry balances (cents) */
  unbalancedEntries: string[];
  /** trial balance debits minus credits (cents) */
  trialBalanceDiff: number;
  /** balance sheet: assets - liabilities - equity (cents) */
  balanceSheetDiff: number;
  /** cash flow: opening + net - closing (cents) */
  cashFlowDiff: number;
  /** inventory account balance minus sum(qty x average cost), in cents (rounding allowed) */
  stockVsInventoryDiff: number;
  /** all journal amounts are non-negative whole cents */
  nonIntegerAmounts: number;
}

/** Checks the non-negotiable ledger invariants for a book over a period. */
export function checkInvariants(
  book: Book,
  from: IsoDate,
  to: IsoDate,
  R?: ReplayResult,
): InvariantReport {
  const ch = buildChart(book);
  const r = R ?? replay(book, { chart: ch });
  const unbalancedEntries: string[] = [];
  let nonInt = 0;
  for (const e of r.J) {
    let d = 0;
    let c = 0;
    for (const l of e.lines) {
      if (!Number.isInteger(l.dr) || !Number.isInteger(l.cr) || l.dr < 0 || l.cr < 0) nonInt++;
      d += l.dr;
      c += l.cr;
    }
    if (d !== c) unbalancedEntries.push(e.no);
  }
  const tb = runReport(book, 'tb', { from, to }, r);
  const bs = runReport(book, 'bs', { from, to }, r);
  const cf = runReport(book, 'cf', { from, to }, r);
  let inv = 0;
  let stockVal = 0;
  for (const e of r.J) for (const l of e.lines) if (l.acc === '1200') inv += l.dr - l.cr;
  for (const i of book.items) stockVal += (r.qty[i.id] ?? 0) * (r.avg[i.id] ?? 0);
  return {
    unbalancedEntries,
    trialBalanceDiff: tb.diff ?? 0,
    balanceSheetDiff: bs.diff ?? 0,
    cashFlowDiff: cf.cfdiff ?? 0,
    stockVsInventoryDiff: inv - stockVal,
    nonIntegerAmounts: nonInt,
  };
}
