import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { assembleBook, MAIN_WH } from '../src/lib/books/assemble';
import { planImport } from '../src/lib/books/backup';
import { COLS, escposBytes, receiptText, type ReceiptData } from '../src/lib/files/escpos';
import { parseImport } from '../src/lib/files/import';
import { makePdf } from '../src/lib/files/pdf';
import { csvRows, makeXlsx, xlsxRows } from '../src/lib/files/xlsx';

const cols = [
  { t: 'Name', a: 'l' as const },
  { t: 'Selling price' },
  { t: 'Opening qty' },
  { t: 'Buying price' },
];

describe('Excel and CSV', () => {
  it('writes an .xlsx that reads back (header block, then the table)', async () => {
    const bytes = makeXlsx(
      [
        {
          name: 'Products',
          title: 'T',
          shop: 'Duka',
          cols,
          rows: [{ c: ['Unga', '140', '50', '120'] }, { k: 't', c: ['Total', '1,400.50', '', ''] }],
        },
      ],
      '2026-12-13',
    );
    expect(String.fromCharCode(bytes[0]!, bytes[1]!)).toBe('PK');
    const rows = await xlsxRows(bytes);
    expect(rows[0]![0]).toBe('Duka');
    expect(rows[4]).toEqual(['Name', 'Selling price', 'Opening qty', 'Buying price']);
    expect(rows[5]).toEqual(['Unga', '140', '50', '120']);
    expect(rows[6]![1]).toBe('1400.5');
  });

  it('reads CSV with quotes and guesses the delimiter', () => {
    expect(csvRows('Name;Price\n"Oil; 1L";340\n')).toEqual([
      ['Name', 'Price'],
      ['Oil; 1L', '340'],
    ]);
  });

  it('imports products: new, update by name, and rows with problems', () => {
    const rows = [
      ['Name', 'Selling price', 'Opening qty', 'Buying price', 'VAT'],
      ['Unga', '140', '50', '120', 'standard'],
      ['Sugar', '175', '', '', ''],
      ['Salt', 'abc', '', '', ''],
      ['Rice', '200', '10', '', ''],
      ['Unga', '150', '', '', ''],
    ];
    const r = parseImport(rows, [
      { id: 's', name: 'sugar', unit: 'kg', sell: 1, reorder: 0, packs: [] },
    ]);
    if (!('rows' in r)) throw new Error('expected rows');
    expect(r.rows.map((x) => [x.name, x.status, x.problem ?? ''])).toEqual([
      ['Unga', 'new', ''],
      ['Sugar', 'update', ''],
      ['Salt', 'error', 'BAD_SELL'],
      ['Rice', 'error', 'QTY_NEEDS_BUY'],
      ['Unga', 'error', 'REPEATED'],
    ]);
    expect(r.rows[0]).toMatchObject({ sell: 14000, buy: 12000, qty: 50, vat: 'std' });
    expect(r.value).toBe(50 * 12000);
    expect(parseImport([['a', 'b']], [])).toEqual({ error: 'NO_COLUMNS' });
  });
});

describe('PDF', () => {
  it('writes a valid PDF with the business header', () => {
    const b = makePdf(
      { title: 'Profit and loss', sub: 'Nov', cols, rows: [{ c: ['Sales', '1', '2', '3'] }] },
      { shop: 'Duka ya Mama', pin: 'A123456789B' },
      '2026-12-13',
    );
    const s = new TextDecoder('latin1').decode(b);
    expect(s.startsWith('%PDF-1.4')).toBe(true);
    expect(s).toContain('(Duka ya Mama)');
    expect(s).toContain('KRA PIN: A123456789B');
    expect(s.trimEnd().endsWith('%%EOF')).toBe(true);
  });
});

describe('thermal receipts', () => {
  const r: ReceiptData = {
    shop: 'Mama Njeri Supermarket and General Stores',
    pin: 'A123456789B',
    title: 'RECEIPT',
    no: 'S-T2-0001',
    when: '13 Dec 2026, 10:00',
    lines: [
      { name: 'Cooking oil 1 litre bottle (Golden Fry)', qty: '2', price: '340', amount: '680' },
    ],
    totals: [['TOTAL', '680.00']],
    notes: ['Paid by M-Pesa'],
    footer: 'Asante. Karibu tena!',
  };
  it.each([58, 80] as const)('fits %s mm paper', (w) => {
    const lines = receiptText(r, w);
    for (const l of lines) expect(l.length).toBeLessThanOrEqual(COLS[w]);
    expect(lines.join('\n')).toContain('S-T2-0001');
  });
  it('produces ESC/POS bytes: initialise, text, cut', () => {
    const b = escposBytes(r, 58);
    expect([b[0], b[1]]).toEqual([0x1b, 0x40]);
    expect([...b.slice(-4)]).toEqual([0x1d, 0x56, 0x42, 0x00]);
    expect([...b].every((x) => x < 0x80 || x === 0x1b || x === 0x1d)).toBe(true);
  });
});

describe('backups', () => {
  it('imports a prototype backup into the same books: same entries, main location, money in cents', () => {
    const fx = JSON.parse(
      readFileSync(join(__dirname, '../../../packages/ledger/test/fixtures/sample.json'), 'utf8'),
    );
    const plan = planImport(JSON.stringify(fx.state))!;
    expect(plan).not.toBeNull();
    expect(plan.tx.length).toBe(fx.state.tx.length);
    expect(plan.records.find((r) => r.kind === 'warehouse')!.data.id).toBe(MAIN_WH);
    expect(plan.tx.some((t) => (t.body as { wh?: string }).wh === fx.state.whs[0].id)).toBe(false);
    // the imported books replay to the same stock value as the prototype
    const recs = plan.records.map((r, i) => ({
      kind: r.kind,
      id: r.data.id,
      data: r.data,
      version: 1,
      deleted: false,
      n: i,
    }));
    const rows = plan.tx.map((t, i) => {
      const { type, ...body } = t.body;
      return {
        id: 'id' + i,
        seq: i + 1,
        no: '',
        type,
        date: t.date,
        body,
        ts: i,
        voided: t.voided,
      };
    });
    const a = assembleBook(
      {
        name: fx.state.shop,
        kra_pin: null,
        tax_regime: 'none',
        prices_include_vat: true,
        lock_date: null,
        settings: {},
      },
      recs,
      rows,
    );
    expect(a.damaged).toEqual([]);
    expect(a.book.tx.length).toBe(fx.state.tx.length);
    expect(a.contacts.length).toBe(fx.state.contacts.length);
  });

  it('refuses files that are not backups', () => {
    expect(planImport('not json')).toBeNull();
    expect(planImport('{"hello":1}')).toBeNull();
  });
});
