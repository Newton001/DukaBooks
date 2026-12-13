/**
 * Product import from .xlsx or .csv, as in the prototype: columns are found by their header names,
 * existing products are matched by code or name (prices updated, stock left alone), new products
 * get their opening quantity as opening stock. Money is converted to cents here.
 */
import { toCents, type Item, type Pack, type VatClass } from '@duka/ledger';

const KEYS: Record<string, string> = {
  code: 'code sku itemcode productcode barcode',
  name: 'name item itemname product productname description itemdescription',
  unit: 'unit uom unitofmeasure smallestunit',
  buy: 'buy buyingprice buyprice cost costprice purchaseprice costperunit buyingpriceperunit purchase',
  sell: 'sell sellingprice sellprice price retailprice sellingpriceperunit retail',
  qty: 'qty quantity openingqty openingstock openingquantity stock stockonhand onhand',
  reorder: 'reorder reorderat reorderlevel minimum minstock',
  vat: 'vat vatclass tax taxclass',
  packname: 'packname pack',
  packqty: 'packsize packqty packquantity',
  packprice: 'packprice packsellingprice',
};

function key(h: unknown): string | null {
  const k = String(h)
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
  if (!k) return null;
  for (const f in KEYS) if ((' ' + KEYS[f] + ' ').includes(' ' + k + ' ')) return f;
  return null;
}

/** null when empty, NaN when not a number */
export function impNum(v: unknown): number | null {
  const s = String(v ?? '').replace(/ksh|kes|[\s,]/gi, '');
  if (s === '') return null;
  return /^-?(\d+\.?\d*|\.\d+)(e-?\d+)?$/i.test(s) ? parseFloat(s) : NaN;
}

function impVat(v: unknown): VatClass | null {
  const s = String(v ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
  if (!s) return '';
  if (['std', 'standard', 'standardrated', '16', 'a'].includes(s)) return 'std';
  if (['red', 'reduced', 'reducedrate', '8', 'b'].includes(s)) return 'red';
  if (['zero', 'zerorated', '0', 'z'].includes(s)) return 'zero';
  if (['exempt', 'ex', 'e'].includes(s)) return 'exempt';
  return null;
}

export type ImportProblem =
  | 'NO_NAME'
  | 'BAD_SELL'
  | 'BAD_BUY'
  | 'BAD_QTY'
  | 'BAD_REORDER'
  | 'BAD_VAT'
  | 'QTY_NEEDS_BUY'
  | 'REPEATED'
  | 'STOCK_IGNORED';

export interface ImportRow {
  line: number;
  name: string;
  status: 'new' | 'update' | 'error';
  problem?: ImportProblem;
  code?: string;
  unit?: string;
  sell?: number;
  buy?: number;
  qty?: number;
  reorder?: number | null;
  vat?: VatClass;
  pack?: Pack | null;
  existing?: string | null;
}

export type ImportResult =
  | { error: 'NO_COLUMNS' | 'NO_ROWS' }
  | { rows: ImportRow[]; nNew: number; nUpd: number; nErr: number; value: number };

export function parseImport(rows: string[][], items: readonly Item[]): ImportResult {
  let hi = -1;
  let map: Record<string, number> = {};
  for (let i = 0; i < Math.min(rows.length, 20) && hi < 0; i++) {
    const m: Record<string, number> = {};
    (rows[i] ?? []).forEach((c, j) => {
      const k = key(c);
      if (k && m[k] == null) m[k] = j;
    });
    if (m.name != null && m.sell != null) {
      hi = i;
      map = m;
    }
  }
  if (hi < 0) return { error: 'NO_COLUMNS' };
  const out: ImportRow[] = [];
  const seen = new Set<string>();
  const res = { rows: out, nNew: 0, nUpd: 0, nErr: 0, value: 0 };
  const find = (code: string, name: string) =>
    items.find((it) =>
      code
        ? (it.code ?? '').toLowerCase() === code.toLowerCase()
        : it.name.toLowerCase() === name.toLowerCase(),
    ) ??
    (code
      ? items.find((it) => it.name.toLowerCase() === name.toLowerCase() && !it.code)
      : undefined);

  for (let r = hi + 1; r < rows.length; r++) {
    const row = rows[r] ?? [];
    const g = (k: string) => (map[k] == null ? '' : String(row[map[k]!] ?? '').trim());
    if (!row.some((c) => String(c ?? '').trim() !== '')) continue;
    const name = g('name'),
      code = g('code'),
      line = r + 1;
    if (!name && g('sell') === '' && g('buy') === '' && g('qty') === '') continue;
    const bad = (problem: ImportProblem) => {
      out.push({ line, name: name || '', status: 'error', problem });
      res.nErr++;
    };
    if (!name) {
      bad('NO_NAME');
      continue;
    }
    const sell = impNum(g('sell')),
      buy = impNum(g('buy')),
      qty = impNum(g('qty')),
      reo = impNum(g('reorder')),
      pq = impNum(g('packqty')),
      pp = impNum(g('packprice')),
      vat = impVat(g('vat'));
    if (sell == null || isNaN(sell) || sell < 0) {
      bad('BAD_SELL');
      continue;
    }
    if (Number.isNaN(buy) || (buy != null && buy < 0)) {
      bad('BAD_BUY');
      continue;
    }
    if (Number.isNaN(qty) || (qty != null && qty < 0)) {
      bad('BAD_QTY');
      continue;
    }
    if (Number.isNaN(reo) || (reo != null && reo < 0)) {
      bad('BAD_REORDER');
      continue;
    }
    if (vat === null) {
      bad('BAD_VAT');
      continue;
    }
    if ((qty ?? 0) > 0 && !((buy ?? 0) > 0)) {
      bad('QTY_NEEDS_BUY');
      continue;
    }
    const kn = 'n:' + name.toLowerCase(),
      kc = code ? 'c:' + code.toLowerCase() : null;
    if (seen.has(kn) || (kc && seen.has(kc))) {
      bad('REPEATED');
      continue;
    }
    seen.add(kn);
    if (kc) seen.add(kc);
    const pack =
      g('packname') && (pq ?? 0) > 0
        ? { name: g('packname').slice(0, 30), qty: pq!, price: (pp ?? 0) > 0 ? toCents(pp!) : 0 }
        : null;
    const ex = find(code, name);
    const e: ImportRow = {
      line,
      name,
      code,
      unit: g('unit') || 'pc',
      sell: toCents(sell),
      buy: toCents(buy ?? 0),
      qty: qty ?? 0,
      reorder: reo,
      vat,
      pack,
      existing: ex?.id ?? null,
      status: ex ? 'update' : 'new',
    };
    if (ex) {
      res.nUpd++;
      if ((qty ?? 0) > 0) e.problem = 'STOCK_IGNORED';
    } else {
      res.nNew++;
      res.value += (e.qty ?? 0) * (e.buy ?? 0);
    }
    out.push(e);
  }
  if (!out.length) return { error: 'NO_ROWS' };
  return res;
}
