/**
 * Property tests (brief section 7): random valid transaction streams always give
 *  - balanced journal entries in whole cents,
 *  - a trial balance where debits equal credits,
 *  - a balance-sheet difference of 0 and a cash-flow difference of 0 (any period),
 *  - stock value equal to the inventory account within rounding.
 * Streams are entered in shuffled order (backdating) and must replay correctly in date order.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { addDays, checkInvariants, post, replay, type Book, type TxBody } from '../src';

const ITEMS = ['a', 'b', 'c', 'd'];
const WHS = ['shop', 'store', 'van'];
const PAYS = ['cash', 'mpesa', 'bank', 'pa1', 'credit'];
const CUSTS = ['Kamau', 'Njeri', 'Mutua'];
const SUPS = ['Wholesaler A', 'Wholesaler B'];

const op = fc.record({
  kind: fc.integer({ min: 0, max: 17 }),
  i: fc.nat(),
  j: fc.nat(),
  q: fc.integer({ min: 1, max: 40 }),
  amt: fc.integer({ min: 1, max: 5_000_000 }), // cents
  frac: fc.integer({ min: 0, max: 99 }),
});

type Op = typeof op extends fc.Arbitrary<infer T> ? T : never;

function emptyBook(): Book {
  return {
    shop: 'Test',
    items: ITEMS.map((id, n) => ({
      id,
      name: 'Item ' + id,
      unit: 'pc',
      sell: 10000 + n * 1000,
      reorder: 0,
      packs: [],
      ...(n === 3 ? { cat: 'k1' } : {}),
    })),
    whs: WHS.map((id) => ({ id, name: id, ...(id === 'van' ? { van: true } : {}) })),
    tx: [],
    coa: [
      { code: '4100', name: 'Sales: drinks', type: 'inc' },
      { code: '5200', name: 'Cost: drinks', type: 'cos' },
      { code: '1500', name: 'Equipment', type: 'fa' },
      { code: '2500', name: 'Loan', type: 'll' },
      { code: '6200', name: 'Depreciation', type: 'exp', dep: true },
    ],
    payaccs: [{ id: 'pa1', name: 'Till', code: '1021' }],
    cats: [{ id: 'k1', name: 'Drinks', inc: '4100', cos: '5200' }],
    settings: { tax: 'vat' },
    seq: 0,
  };
}

/** Turns random ops into a valid stream: never sells or moves stock that is not there. */
function build(ops: Op[]): { bodies: { body: TxBody; date: string }[] } {
  const have: Record<string, Record<string, number>> = {};
  for (const i of ITEMS) have[i] = Object.fromEntries(WHS.map((w) => [w, 0]));
  const deb: Record<string, number> = {};
  const cred: Record<string, number> = {};
  const bodies: { body: TxBody; date: string }[] = [];
  let day = 0;
  const pick = <T>(a: T[], n: number) => a[n % a.length]!;
  const price = (o: Op) => 100 + (o.amt % 50_000) + o.frac; // cents, often not round
  for (const o of ops) {
    const date = addDays('2026-01-01', day++);
    const it = pick(ITEMS, o.i);
    const wh = pick(WHS, o.j);
    const wh2 = pick(WHS, o.j + 1);
    const pay = pick(PAYS, o.i + o.j);
    const cash = pick(PAYS.slice(0, 4), o.i);
    const cu = pick(CUSTS, o.j);
    const su = pick(SUPS, o.i);
    let b: TxBody | null = null;
    switch (o.kind) {
      case 0:
        b = { type: 'capital', pay: cash, amount: o.amt };
        break;
      case 1:
      case 2:
        b = {
          type: 'purchase',
          wh,
          supplier: su,
          pay,
          lines: [{ item: it, qty: o.q, cost: price(o) }],
        };
        have[it]![wh]! += o.q;
        if (pay === 'credit') cred[su] = (cred[su] ?? 0) + o.q * price(o);
        break;
      case 3:
        b = { type: 'opening', wh, lines: [{ item: it, qty: o.q + 0.5, cost: price(o) }] };
        have[it]![wh]! += o.q + 0.5;
        break;
      case 4:
      case 5:
      case 6: {
        const q = Math.min(o.q, have[it]![wh]!);
        if (q <= 0) break;
        const other = pick(ITEMS, o.i + 1);
        const q2 = Math.min(1, have[other]![wh]!);
        const lines = [{ item: it, qty: q, price: price(o) * 1.37 }];
        if (other !== it && q2 > 0) lines.push({ item: other, qty: q2, price: 333 });
        for (const l of lines) have[l.item]![wh]! -= l.qty;
        b = {
          type: 'sale',
          wh,
          pay,
          customer: pay === 'credit' ? cu : 'Walk-in',
          lines: lines.map((l) => ({ ...l, price: Math.round(l.price) })),
        };
        if (pay === 'credit') deb[cu] = (deb[cu] ?? 0) + 1;
        break;
      }
      case 7: {
        if (!deb[cu]) break;
        b = { type: 'receipt', customer: cu, amount: 1 + (o.amt % 5000), wht: o.frac, pay: cash };
        break;
      }
      case 8:
        if (!cred[su]) break;
        b = { type: 'supplierpay', supplier: su, amount: 1 + (o.amt % 5000), pay: cash };
        break;
      case 9:
        b = {
          type: 'expense',
          cat: pick(['rent', 'power', 'transport', 'other'] as const, o.i),
          amount: (o.amt % 100_000) + 1,
          pay: cash,
          tag: 'x',
        };
        break;
      case 10: {
        const q = Math.min(o.q, have[it]![wh]!);
        if (q <= 0 || wh === wh2) break;
        b = { type: 'transfer', from: wh, to: wh2, lines: [{ item: it, qty: q }] };
        have[it]![wh]! -= q;
        have[it]![wh2]! += q;
        break;
      }
      case 11: {
        const q = Math.min(o.q / 4, have[it]![wh]!);
        if (q <= 0) break;
        b = { type: 'adjust', item: it, wh, qty: q, reason: 'broken' };
        have[it]![wh]! -= q;
        break;
      }
      case 12: {
        const q = Math.min(o.q, have[it]![wh]!);
        if (q <= 0) break;
        b = {
          type: 'creditnote',
          wh,
          pay: pick(['cash', 'credit'], o.j),
          customer: cu,
          lines: [{ item: it, qty: Math.min(q, 2), price: price(o) }],
        };
        have[it]![wh]! += Math.min(q, 2);
        break;
      }
      case 13: {
        const inVan = have[it]!.van!;
        if (inVan <= 0) break;
        const counted = Math.max(0, inVan - (o.q % 3));
        b = { type: 'vanclose', van: 'van', to: 'store', lines: [{ item: it, counted }] };
        have[it]!.van = 0;
        have[it]!.store! += counted;
        break;
      }
      case 14: {
        const mat = pick(ITEMS, o.i + 2);
        const q = Math.min(o.q / 2, have[mat]![wh]!);
        if (q <= 0 || mat === it) break;
        b = {
          type: 'produce',
          wh,
          out: it,
          outQty: o.q,
          mats: [{ item: mat, qty: q }],
          labour: o.frac * 10,
          overhead: 7,
        };
        have[mat]![wh]! -= q;
        have[it]![wh]! += o.q;
        break;
      }
      case 15: {
        const a = o.amt;
        b = {
          type: 'journal',
          memo: 'loan for equipment',
          lines: [
            { acc: '1500', dr: a, cr: 0 },
            { acc: '2500', dr: 0, cr: a },
          ],
        };
        break;
      }
      case 16: {
        const g = 1_800_000 + (o.amt % 100_000);
        const line = {
          name: 'Staff',
          gross: g,
          nssf: 108000,
          shif: Math.round(g * 0.0275),
          hl: Math.round(g * 0.015),
          paye: 50000 + o.frac,
          net: 0,
          ernssf: 108000,
          erhl: Math.round(g * 0.015),
        };
        line.net = g - line.nssf - line.shif - line.hl - line.paye;
        b = { type: 'payroll', month: date.slice(0, 7), lines: [line] };
        break;
      }
      case 17:
        b = { type: 'cashdiff', amount: (o.frac - 50) * 10, note: 'till' };
        break;
    }
    if (b) bodies.push({ body: b, date });
  }
  return { bodies };
}

describe('ledger invariants (property-based)', () => {
  it('hold for random valid streams entered in random order', () => {
    fc.assert(
      fc.property(fc.array(op, { minLength: 1, maxLength: 80 }), fc.integer(), (ops, seed) => {
        const { bodies } = build(ops);
        // enter in a shuffled order: later-dated entries may be recorded first (backdating)
        const order = bodies.map((_, i) => i);
        let s = seed >>> 0;
        for (let i = order.length - 1; i > 0; i--) {
          s = (s * 1103515245 + 12345) >>> 0;
          const j = s % (i + 1);
          [order[i], order[j]] = [order[j]!, order[i]!];
        }
        const book = emptyBook();
        order.forEach((k, n) =>
          post(book, bodies[k]!.body, { id: 'tx' + k, date: bodies[k]!.date, ts: n }),
        );
        const last = bodies.length ? bodies[bodies.length - 1]!.date : '2026-01-01';
        const R = replay(book);
        const stockPostings = R.J.reduce(
          (a, e) => a + e.lines.filter((l) => l.acc === '1200').length,
          0,
        );
        for (const [from, to] of [
          ['2026-01-01', last],
          [addDays('2026-01-01', Math.floor(bodies.length / 3)), last],
        ] as const) {
          const inv = checkInvariants(book, from, to, R);
          expect(inv.unbalancedEntries).toEqual([]);
          expect(inv.nonIntegerAmounts).toBe(0);
          expect(inv.trialBalanceDiff).toBe(0);
          expect(inv.balanceSheetDiff).toBe(0);
          expect(inv.cashFlowDiff).toBe(0);
          expect(Math.abs(inv.stockVsInventoryDiff)).toBeLessThanOrEqual(
            0.5 * stockPostings + 1e-6,
          );
        }
      }),
      { numRuns: 300 },
    );
  });

  it('replay does not depend on entry order, only on dates', () => {
    fc.assert(
      fc.property(fc.array(op, { minLength: 1, maxLength: 40 }), (ops) => {
        const { bodies } = build(ops);
        const a = emptyBook();
        const b = emptyBook();
        bodies.forEach((x, k) => post(a, x.body, { id: 'tx' + k, date: x.date, ts: k }));
        [...bodies.keys()]
          .reverse()
          .forEach((k) => post(b, bodies[k]!.body, { id: 'tx' + k, date: bodies[k]!.date, ts: k }));
        const ra = replay(a);
        const rb = replay(b);
        const totals = (r: typeof ra) =>
          r.J.map((e) => e.lines.map((l) => `${l.acc}:${l.dr}:${l.cr}`).join(','));
        expect(totals(rb)).toEqual(totals(ra));
        expect(rb.qty).toEqual(ra.qty);
      }),
      { numRuns: 150 },
    );
  });
});
