import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  checkTx,
  fromPrototype,
  payCalc,
  payRows,
  payrollRates,
  post,
  recordSchemas,
  replay,
  txBodySchema,
  type Book,
  type Contact,
  type PayrollRates,
  type TxBody,
} from '../src';

const fixture = (f: string) =>
  JSON.parse(readFileSync(join(__dirname, 'fixtures', f + '.json'), 'utf8')) as {
    state: Record<string, unknown>;
  };

/** The prototype's own rates (Nov 2026), in cents, for comparing with its payroll figures. */
const PROTO: PayrollRates = {
  relief: 240000,
  bands: [
    [2400000, 10],
    [833300, 25],
    [46766700, 30],
    [30000000, 32.5],
    [null, 35],
  ],
  nssf: { employee: 6, employer: 6, lel: 900000, uel: 10800000 },
  shif: { rate: 2.75, min: 30000 },
  housing: { employee: 1.5, employer: 1.5 },
  deductible: { nssf: true, shif: true, housing: true },
};

describe('schemas accept every real entry and record', () => {
  for (const f of ['sample', 'extended']) {
    it(`${f}: all transaction bodies parse`, () => {
      const book = fromPrototype(fixture(f).state);
      const bad = book.tx.filter((t) => {
        const {
          id: _i,
          no: _n,
          seq: _s,
          ts: _t,
          date: _d,
          void: _v,
          voidTs: _vt,
          ...body
        } = t as never as Record<string, unknown>;
        void [_i, _n, _s, _t, _d, _v, _vt];
        const clean = Object.fromEntries(
          Object.entries(body).filter(([, v]) => v !== '' && v != null),
        );
        return !txBodySchema.safeParse(clean).success;
      });
      expect(bad.map((t) => t.no)).toEqual([]);
    });
    it(`${f}: products and locations parse`, () => {
      const book = fromPrototype(fixture(f).state);
      for (const it of book.items)
        expect(recordSchemas.item.safeParse({ ...it, code: it.code ?? '' }).success, it.name).toBe(
          true,
        );
      for (const w of book.whs)
        expect(recordSchemas.warehouse.safeParse(w).success, w.name).toBe(true);
    });
  }

  it('rejects malformed bodies', () => {
    expect(txBodySchema.safeParse({ type: 'sale', wh: 'w', pay: 'cash', lines: [] }).success).toBe(
      false,
    );
    expect(txBodySchema.safeParse({ type: 'capital', pay: 'cash', amount: 10.5 }).success).toBe(
      false,
    );
    expect(
      txBodySchema.safeParse({ type: 'expense', cat: 'bribes', amount: 100, pay: 'cash' }).success,
    ).toBe(false);
    expect(txBodySchema.safeParse({ type: 'nope' }).success).toBe(false);
  });
});

describe('payroll', () => {
  it('reproduces the prototype payroll run to the cent', () => {
    const st = fixture('extended').state as {
      tx: { type: string; lines: Record<string, number>[] }[];
      emps: { id: string; name: string; gross: number; allow: number; active: boolean }[];
    };
    const run = st.tx.find((t) => t.type === 'payroll')!;
    for (const l of run.lines) {
      const c = payCalc(Math.round(l.gross! * 100), PROTO);
      for (const k of [
        'nssf',
        'shif',
        'hl',
        'taxable',
        'tax',
        'paye',
        'net',
        'ernssf',
        'erhl',
      ] as const)
        expect(c[k], k).toBe(Math.round(l[k]! * 100));
    }
  });

  it('applies the upper earnings limit, the SHIF minimum and personal relief', () => {
    const hi = payCalc(30000000, PROTO); // KSh 300,000
    expect(hi.nssf).toBe(648000); // 6% of 108,000
    const lo = payCalc(500000, PROTO); // KSh 5,000
    expect(lo.shif).toBe(30000); // minimum KSh 300
    expect(lo.paye).toBe(0);
  });

  it('lists the rates still missing instead of guessing', () => {
    const r = payrollRates({
      PAYE_BANDS: { bands: PROTO.bands },
      PAYE_RELIEF: { monthly: 240000 },
    });
    expect(r.rates).toBeNull();
    expect(r.missing).toEqual(['NSSF', 'SHIF', 'HOUSING_LEVY']);
  });

  it('pays active staff with pay above 0 only', () => {
    const rows = payRows(
      [
        { id: 'a', name: 'A', gross: 2000000, allow: 0, active: true },
        { id: 'b', name: 'B', gross: 2000000, allow: 0, active: false },
        { id: 'c', name: 'C', gross: 0, allow: 0, active: true },
      ],
      PROTO,
    );
    expect(rows.map((r) => r.emp)).toEqual(['a']);
  });
});

describe('business checks (server re-validation)', () => {
  const base = (): Book => ({
    shop: 'T',
    items: [{ id: 'x', name: 'Sugar', unit: 'kg', sell: 17500, reorder: 0, packs: [] }],
    whs: [
      { id: 'w', name: 'Shop' },
      { id: 'v', name: 'Van', van: true },
    ],
    tx: [],
    coa: [],
    payaccs: [],
    cats: [],
    settings: {},
    seq: 0,
  });
  const withStock = () => {
    const b = base();
    post(
      b,
      { type: 'opening', wh: 'w', lines: [{ item: 'x', qty: 10, cost: 15000 }] },
      { id: 'o', date: '2026-11-01', ts: 1 },
    );
    return b;
  };
  const kamau: Contact = { id: 'c1', name: 'Kamau', role: 'customer', limit: 30000, terms: 14 };
  const sale = (qty: number, pay = 'cash', customer?: string, cu?: string): TxBody => ({
    type: 'sale',
    wh: 'w',
    pay,
    ...(customer ? { customer } : {}),
    ...(cu ? { cu } : {}),
    lines: [{ item: 'x', qty, price: 17500 }],
  });

  it('refuses selling more than is on hand at the location', () => {
    const b = withStock();
    expect(checkTx({ book: b, contacts: [] }, '2026-11-02', sale(10))).toBeNull();
    expect(checkTx({ book: b, contacts: [] }, '2026-11-02', sale(11))).toMatchObject({
      code: 'NO_STOCK',
      params: { item: 'Sugar', have: 10, wh: 'Shop' },
    });
    expect(
      checkTx({ book: b, contacts: [] }, '2026-11-02', {
        type: 'transfer',
        from: 'v',
        to: 'w',
        item: 'x',
        qty: 1,
      }),
    ).toMatchObject({ code: 'NO_STOCK' });
  });

  it('enforces credit limits and refuses credit to walk-ins', () => {
    const b = withStock();
    expect(checkTx({ book: b, contacts: [kamau] }, '2026-11-02', sale(1, 'credit'))).toMatchObject({
      code: 'WALKIN_CREDIT',
    });
    expect(
      checkTx({ book: b, contacts: [kamau] }, '2026-11-02', sale(1, 'credit', 'Kamau')),
    ).toBeNull();
    expect(
      checkTx({ book: b, contacts: [kamau] }, '2026-11-02', sale(2, 'credit', 'Kamau')),
    ).toMatchObject({ code: 'CREDIT_LIMIT' });
  });

  it('refuses a KRA CU number used on another sale, entries in a closed period and unknown pay methods', () => {
    const b = withStock();
    post(b, sale(1, 'cash', undefined, 'KRA123'), { id: 's1', date: '2026-11-02', ts: 2 });
    const ctx = { book: b, contacts: [], R: replay(b) };
    expect(checkTx(ctx, '2026-11-03', sale(1, 'cash', undefined, 'kra123'))).toMatchObject({
      code: 'CU_TAKEN',
      params: { no: 'S0002' },
    });
    expect(checkTx(ctx, '2026-11-03', sale(1, 'paypal'))).toMatchObject({ code: 'UNKNOWN_PAY' });
    b.settings.lock = '2026-11-30';
    expect(checkTx({ book: b, contacts: [] }, '2026-11-03', sale(1))).toMatchObject({
      code: 'PERIOD_LOCKED',
    });
  });

  it('refuses a second payroll for the same month and unbalanced journals', () => {
    const b = base();
    const line = {
      name: 'A',
      gross: 100,
      nssf: 0,
      shif: 0,
      hl: 0,
      paye: 0,
      net: 100,
      ernssf: 0,
      erhl: 0,
    };
    post(
      b,
      { type: 'payroll', month: '2026-11', lines: [line] },
      { id: 'p', date: '2026-11-30', ts: 1 },
    );
    expect(
      checkTx({ book: b, contacts: [] }, '2026-12-01', {
        type: 'payroll',
        month: '2026-11',
        lines: [line],
      }),
    ).toMatchObject({ code: 'PAYROLL_POSTED' });
    expect(
      checkTx({ book: b, contacts: [] }, '2026-12-01', {
        type: 'journal',
        lines: [
          { acc: '1000', dr: 100, cr: 0 },
          { acc: '3000', dr: 0, cr: 90 },
        ],
      }),
    ).toMatchObject({ code: 'UNBALANCED' });
  });
});
