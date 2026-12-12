/**
 * Golden tests: the TypeScript port must reproduce the prototype's ledger and every report on the
 * prototype's sample data (and on an extended data set covering every transaction type).
 * Fixtures come from scripts/golden.mjs, which runs the original prototype code.
 *
 * Text cells must match exactly. Number cells must match to the cent, except where the prototype sums
 * unrounded float amounts and the port sums whole-cent amounts (see ROUNDING_TOLERANCE).
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { fromPrototype, replay, runReport, type ReportId } from '../src';

/**
 * The prototype keeps fractional cents (e.g. cost of goods at weighted average) and rounds only when it
 * prints. The port stores every posted amount as whole cents, as the brief requires, so a total over
 * many lines can differ from the prototype's by a few cents. Allowed difference per cell, in KSh.
 */
const ROUNDING_TOLERANCE = Number(process.env.GOLDEN_TOL ?? 0.05);

/**
 * Prototype bugs the port fixes on purpose. Each one changes report wording only, never a figure.
 * Listed in docs/decisions.md.
 */
const KNOWN_FIXES: { expected: RegExp; got: RegExp; why: string }[] = [
  {
    expected: /^Transfer from undefined$/,
    got: /^Returned by .+$/,
    why: 'Stock ledger labelled credit-note returns as "Transfer from undefined".',
  },
];

interface Fixture {
  meta: { timeZone: string };
  state: unknown;
  replay: {
    J: {
      date: string;
      no: string;
      memo: string;
      lines: { acc: string; dr: number; cr: number }[];
    }[];
    stock: Record<string, Record<string, number>>;
    avg: Record<string, number>;
    qty: Record<string, number>;
    deb: Record<string, number>;
    cred: Record<string, number>;
  };
  reports: {
    id: ReportId;
    from: string;
    to: string;
    params: Record<string, string>;
    result: {
      cols: unknown;
      rows: { k?: string; c: string[] }[];
      sub: string;
      diff?: number;
      cfdiff?: number;
    };
  }[];
}

const load = (n: string): Fixture =>
  JSON.parse(readFileSync(join(__dirname, 'fixtures', n + '.json'), 'utf8')) as Fixture;

const asNum = (s: string): number | null => {
  const m = /^(-?[\d,]+(?:\.\d+)?)(%| Dr| Cr| days| times)?$/.exec(s.trim());
  if (!m) return null;
  const v = parseFloat(m[1]!.replace(/,/g, ''));
  return m[2] === ' Cr' ? -v : v;
};

function cellDiffs(exp: string[], got: string[]) {
  const out: string[] = [];
  const n = Math.max(exp.length, got.length);
  for (let i = 0; i < n; i++) {
    const a = exp[i] ?? '';
    const b = got[i] ?? '';
    if (a === b) continue;
    if (KNOWN_FIXES.some((k) => k.expected.test(a) && k.got.test(b))) continue;
    const x = asNum(a);
    const y = asNum(b);
    if (x != null && y != null && Math.abs(x - y) <= ROUNDING_TOLERANCE + 1e-9) continue;
    out.push(`[${i}] expected "${a}" got "${b}"`);
  }
  return out;
}

for (const name of ['sample', 'extended']) {
  describe(`golden: ${name}`, () => {
    const fx = load(name);
    const book = fromPrototype(fx.state);
    const R = replay(book);

    it('replays to the same journal, entry by entry, to the cent', () => {
      expect(R.J.length).toBe(fx.replay.J.length);
      const byNo = new Map(R.J.map((e) => [e.no, e]));
      for (const e of fx.replay.J) {
        const g = byNo.get(e.no);
        expect(g, e.no).toBeDefined();
        expect(g!.date).toBe(e.date);
        expect(g!.memo).toBe(e.memo);
        expect(
          g!.lines.map((l) => [l.acc, l.dr, l.cr]),
          e.no,
        ).toEqual(e.lines.map((l) => [l.acc, Math.round(l.dr * 100), Math.round(l.cr * 100)]));
      }
    });

    it('gives the same stock, quantities and average costs', () => {
      for (const id of Object.keys(fx.replay.qty)) {
        expect(R.qty[id]).toBeCloseTo(fx.replay.qty[id]!, 9);
        expect(R.avg[id]! / 100).toBeCloseTo(fx.replay.avg[id]!, 9);
        for (const w of Object.keys(fx.replay.stock[id]!))
          expect(R.stock[id]![w]).toBeCloseTo(fx.replay.stock[id]![w]!, 9);
      }
    });

    it('gives the same debtor and creditor balances', () => {
      for (const [k, v] of Object.entries(fx.replay.deb)) expect(R.deb[k]! / 100).toBeCloseTo(v, 2);
      for (const [k, v] of Object.entries(fx.replay.cred))
        expect(R.cred[k]! / 100).toBeCloseTo(v, 2);
    });

    for (const r of fx.reports) {
      const label = `${r.id} ${r.from}..${r.to}${Object.keys(r.params).length ? ' ' + JSON.stringify(r.params) : ''}`;
      it(`report ${label}`, () => {
        const got = runReport(
          book,
          r.id,
          {
            from: r.from,
            to: r.to,
            ...r.params,
            timeZone: fx.meta.timeZone,
            statutoryAsOf: '27 Nov 2026',
          },
          R,
        );
        expect(got.cols).toEqual(r.result.cols);
        expect(got.sub).toBe(r.result.sub);
        const problems: string[] = [];
        const n = Math.max(got.rows.length, r.result.rows.length);
        for (let i = 0; i < n; i++) {
          const e = r.result.rows[i];
          const g = got.rows[i];
          if (!e || !g) {
            problems.push(`row ${i}: expected ${JSON.stringify(e)} got ${JSON.stringify(g)}`);
            continue;
          }
          if ((e.k ?? '') !== (g.k ?? '')) problems.push(`row ${i}: kind ${e.k} vs ${g.k}`);
          for (const d of cellDiffs(e.c, g.c)) problems.push(`row ${i} ${d}`);
        }
        expect(problems.slice(0, 15)).toEqual([]);
        if (r.result.diff != null) expect(got.diff).toBe(0);
        if (r.result.cfdiff != null) expect(got.cfdiff).toBe(0);
      });
    }
  });
}
