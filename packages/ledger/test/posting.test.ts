import { describe, expect, it } from 'vitest';
import { LedgerError, post, replay, runReport, voidTx, type Book } from '../src';

const book = (): Book => ({
  shop: 'T',
  items: [{ id: 'x', name: 'Sugar', unit: 'kg', sell: 17500, reorder: 0, packs: [] }],
  whs: [{ id: 'w', name: 'Shop' }],
  tx: [],
  coa: [],
  payaccs: [],
  cats: [],
  settings: {},
  seq: 0,
});

describe('posting', () => {
  it('numbers documents per type prefix with one org-wide sequence', () => {
    const b = book();
    const a = post(
      b,
      { type: 'capital', pay: 'cash', amount: 100000 },
      { id: 'u1', date: '2026-11-01', ts: 1 },
    );
    const s = post(
      b,
      { type: 'sale', wh: 'w', pay: 'cash', lines: [{ item: 'x', qty: 1, price: 17500 }] },
      { id: 'u2', date: '2026-11-01', ts: 2 },
    );
    expect([a.no, s.no]).toEqual(['C0001', 'S0002']);
  });

  it('is idempotent by client UUID', () => {
    const b = book();
    const body = { type: 'capital', pay: 'cash', amount: 5000 } as const;
    const a = post(b, body, { id: 'same', date: '2026-11-01', ts: 1 });
    const again = post(b, body, { id: 'same', date: '2026-11-01', ts: 2 });
    expect(again).toBe(a);
    expect(b.tx).toHaveLength(1);
    expect(b.seq).toBe(1);
  });

  it('refuses entries and voids inside a locked period', () => {
    const b = book();
    const t = post(
      b,
      { type: 'capital', pay: 'cash', amount: 5000 },
      { id: 'u1', date: '2026-10-15', ts: 1 },
    );
    b.settings.lock = '2026-10-31';
    expect(() =>
      post(b, { type: 'capital', pay: 'cash', amount: 1 }, { id: 'u2', date: '2026-10-31', ts: 2 }),
    ).toThrow(LedgerError);
    expect(() => voidTx(b, t.id, 3)).toThrow(/closed period/);
    expect(() =>
      post(b, { type: 'capital', pay: 'cash', amount: 1 }, { id: 'u3', date: '2026-11-01', ts: 4 }),
    ).not.toThrow();
  });

  it('refuses unbalanced or fractional-cent journals', () => {
    const b = book();
    const o = { id: 'j', date: '2026-11-01', ts: 1 };
    expect(() =>
      post(
        b,
        {
          type: 'journal',
          lines: [
            { acc: '1000', dr: 100, cr: 0 },
            { acc: '3000', dr: 0, cr: 99 },
          ],
        },
        o,
      ),
    ).toThrow(/equal/);
    expect(() =>
      post(
        b,
        {
          type: 'journal',
          lines: [
            { acc: '1000', dr: 100.5, cr: 0 },
            { acc: '3000', dr: 0, cr: 100.5 },
          ],
        },
        o,
      ),
    ).toThrow(/whole cents/);
  });

  it('voids instead of deleting, and voided entries leave the books', () => {
    const b = book();
    post(
      b,
      { type: 'capital', pay: 'cash', amount: 5000 },
      { id: 'u1', date: '2026-11-01', ts: 1 },
    );
    const e = post(
      b,
      { type: 'expense', cat: 'rent', amount: 2000, pay: 'cash' },
      { id: 'u2', date: '2026-11-02', ts: 2 },
    );
    voidTx(b, e.id, 3);
    expect(b.tx).toHaveLength(2);
    expect(() => voidTx(b, e.id, 4)).toThrow(/already/);
    expect(replay(b).J).toHaveLength(1);
    const audit = runReport(b, 'audit', { from: '1970-01-01', to: '2099-01-01', timeZone: 'UTC' });
    expect(audit.rows.filter((r) => r.c[1] === 'Voided')).toHaveLength(1);
  });

  it('uses weighted average cost, recalculated when a purchase is backdated', () => {
    const b = book();
    post(
      b,
      { type: 'purchase', wh: 'w', pay: 'cash', lines: [{ item: 'x', qty: 10, cost: 10000 }] },
      { id: 'p1', date: '2026-11-01', ts: 1 },
    );
    post(
      b,
      { type: 'sale', wh: 'w', pay: 'cash', lines: [{ item: 'x', qty: 10, price: 15000 }] },
      { id: 's1', date: '2026-11-10', ts: 2 },
    );
    expect(replay(b).der.s1!.cogs).toBe(100000);
    // entered later, dated before the sale: the sale's cost must change
    post(
      b,
      { type: 'purchase', wh: 'w', pay: 'cash', lines: [{ item: 'x', qty: 10, cost: 20000 }] },
      { id: 'p2', date: '2026-11-05', ts: 3 },
    );
    const R = replay(b);
    expect(R.avg.x).toBe(15000);
    expect(R.der.s1!.cogs).toBe(150000);
    expect(R.qty.x).toBe(10);
  });
});
