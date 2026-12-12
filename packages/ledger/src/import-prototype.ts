import { toCents } from './format';
import type { Book, Item, PayrollLine, Tx } from './types';

/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * Converts a prototype backup (localStorage state, money in decimal shillings) into a Book
 * (money in integer cents). Used for golden tests and for importing a shop's prototype data.
 */
export function fromPrototype(s: any): Book {
  const c = (x: unknown) => toCents(Number(x) || 0);
  const items: Item[] = (s.items ?? []).map((i: any) => ({
    ...i,
    sell: c(i.sell),
    ...(i.buy != null ? { buy: c(i.buy) } : {}),
    reorder: Number(i.reorder) || 0,
    packs: (i.packs ?? []).map((p: any) => ({ ...p, price: c(p.price) })),
    ...(i.prices
      ? { prices: Object.fromEntries(Object.entries(i.prices).map(([k, v]) => [k, c(v)])) }
      : {}),
  }));
  const pl = (l: any): PayrollLine => {
    const o: any = { ...l };
    for (const k of [
      'gross',
      'nssf',
      'shif',
      'hl',
      'taxable',
      'tax',
      'paye',
      'net',
      'ernssf',
      'erhl',
    ])
      if (o[k] != null) o[k] = c(o[k]);
    return o;
  };
  let maxSeq = 0;
  const tx: Tx[] = (s.tx ?? []).map((t: any, idx: number) => {
    const o: any = { ...t };
    const n = parseInt(String(t.no ?? '').replace(/\D/g, ''), 10);
    o.seq = Number.isFinite(n) ? n : idx + 1;
    maxSeq = Math.max(maxSeq, o.seq);
    for (const k of ['amount', 'wht', 'labour', 'overhead']) if (o[k] != null) o[k] = c(o[k]);
    if (Array.isArray(t.lines)) {
      o.lines = t.lines.map((l: any) => {
        if (t.type === 'payroll') return pl(l);
        const x: any = { ...l };
        if (x.price != null) x.price = c(x.price);
        if (x.cost != null) x.cost = c(x.cost);
        if (t.type === 'journal') {
          x.dr = c(x.dr);
          x.cr = c(x.cr);
        }
        return x;
      });
    }
    return o as Tx;
  });
  const st = s.settings ?? {};
  return {
    shop: s.shop ?? 'My Duka',
    items,
    whs: s.whs ?? [],
    tx,
    coa: s.coa ?? [],
    payaccs: s.payaccs ?? [],
    cats: s.cats ?? [],
    settings: { ...st, lock: st.lock || undefined },
    seq: Math.max(Number(s.seq) || 0, maxSeq),
  };
}
