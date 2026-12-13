/**
 * Business checks for a new entry, as in the prototype (completeSale, docCheck, forms): stock on hand
 * at the location, credit limits, unique KRA CU numbers, a payroll month posted once, known items,
 * locations and payment methods. The app runs them before saving; the server runs them again before
 * accepting a synced entry (brief: the server re-validates stock, credit limits and period lock).
 *
 * Errors carry a code and parameters so each screen can show them in the user's language.
 */
import { buildChart, type Chart } from './accounts';
import { replay } from './engine';
import type { Book, IsoDate, ReplayResult, TxBody } from './types';
import type { Contact } from './schemas';

export type CheckCode =
  | 'PERIOD_LOCKED'
  | 'NO_STOCK'
  | 'CREDIT_LIMIT'
  | 'CU_TAKEN'
  | 'UNKNOWN_ITEM'
  | 'UNKNOWN_LOCATION'
  | 'UNKNOWN_PAY'
  | 'WALKIN_CREDIT'
  | 'SAME_LOCATION'
  | 'UNBALANCED'
  | 'PAYROLL_POSTED'
  | 'NOT_OWED'
  | 'SELF_MATERIAL';

export interface CheckError {
  code: CheckCode;
  params?: Record<string, string | number>;
}

export interface CheckContext {
  book: Book;
  contacts: readonly Contact[];
  /** replay of the book as it stands; computed when not given */
  R?: ReplayResult;
  chart?: Chart;
}

const EPS = 1e-9;

function stockAt(R: ReplayResult, item: string, wh: string): number {
  return R.stock[item]?.[wh] ?? 0;
}

/** Returns the first problem with the entry, or null when it can be saved. */
export function checkTx(ctx: CheckContext, date: IsoDate, body: TxBody): CheckError | null {
  const { book } = ctx;
  const lock = book.settings.lock;
  if (lock && date <= lock) return { code: 'PERIOD_LOCKED', params: { lock } };
  const chart = ctx.chart ?? buildChart(book);
  const R = ctx.R ?? replay(book, { chart });
  const items = new Map(book.items.map((i) => [i.id, i]));
  const whs = new Set(book.whs.map((w) => w.id));
  const itemName = (id: string) => items.get(id)?.name ?? id;
  const whName = (id: string) => book.whs.find((w) => w.id === id)?.name ?? id;

  const knownPay = (p: string, credit: boolean) => (credit && p === 'credit') || p in chart.payAcc;
  const needItems = (lines: readonly { item: string }[]) => {
    for (const l of lines)
      if (!items.has(l.item)) return { code: 'UNKNOWN_ITEM', params: { item: l.item } } as const;
    return null;
  };
  const needWh = (...ids: string[]) => {
    for (const w of ids)
      if (!whs.has(w)) return { code: 'UNKNOWN_LOCATION', params: { wh: w } } as const;
    return null;
  };
  /** every line's item must be on hand at the location, adding up repeated items */
  const needStock = (lines: readonly { item: string; qty: number }[], wh: string) => {
    const need = new Map<string, number>();
    for (const l of lines) need.set(l.item, (need.get(l.item) ?? 0) + l.qty);
    for (const [item, q] of need) {
      const have = stockAt(R, item, wh);
      if (q > have + EPS)
        return {
          code: 'NO_STOCK',
          params: { item: itemName(item), have, wh: whName(wh) },
        } as const;
    }
    return null;
  };
  const cuTaken = (
    cu: string | undefined,
    type: 'sale' | 'purchase' | 'expense',
    field: string,
  ) => {
    const c = (cu ?? '').trim().toLowerCase();
    if (!c) return null;
    const hit = book.tx.find(
      (x) =>
        !x.void &&
        x.type === type &&
        String((x as unknown as Record<string, unknown>)[field] ?? '')
          .trim()
          .toLowerCase() === c,
    );
    return hit ? ({ code: 'CU_TAKEN', params: { cu: cu!.trim(), no: hit.no } } as const) : null;
  };
  const creditLimit = (customer: string | undefined, add: number) => {
    const ct = ctx.contacts.find((c) => c.name.toLowerCase() === (customer ?? '').toLowerCase());
    if (!ct || !(ct.limit > 0)) return null;
    const after = Math.max(0, R.deb[ct.name] ?? R.deb[customer ?? ''] ?? 0) + add;
    if (after > ct.limit + EPS)
      return {
        code: 'CREDIT_LIMIT',
        params: { customer: ct.name, after, limit: ct.limit },
      } as const;
    return null;
  };

  switch (body.type) {
    case 'sale': {
      const e =
        needWh(body.wh) ??
        needItems(body.lines) ??
        (knownPay(body.pay, true) ? null : { code: 'UNKNOWN_PAY' as const }) ??
        needStock(body.lines, body.wh);
      if (e) return e;
      const cust = (body.customer ?? '').trim();
      if (body.pay === 'credit' && (!cust || cust.toLowerCase() === 'walk-in'))
        return { code: 'WALKIN_CREDIT' };
      const cu = cuTaken(body.cu, 'sale', 'cu');
      if (cu) return cu;
      if (body.pay === 'credit')
        return creditLimit(
          cust,
          body.lines.reduce((a, l) => a + l.qty * l.price, 0),
        );
      return null;
    }
    case 'creditnote':
      return (
        needWh(body.wh) ??
        needItems(body.lines) ??
        (knownPay(body.pay, true) ? null : { code: 'UNKNOWN_PAY' })
      );
    case 'purchase':
      return (
        needWh(body.wh) ??
        needItems(body.lines) ??
        (knownPay(body.pay, true) ? null : { code: 'UNKNOWN_PAY' }) ??
        (body.vcu
          ? (() => {
              const c = body.vcu.trim().toLowerCase();
              const hit = book.tx.find(
                (x) =>
                  !x.void &&
                  x.type === 'purchase' &&
                  (x.vcu ?? '').trim().toLowerCase() === c &&
                  x.supplier === body.supplier,
              );
              return hit
                ? ({ code: 'CU_TAKEN', params: { cu: body.vcu.trim(), no: hit.no } } as const)
                : null;
            })()
          : null)
      );
    case 'opening':
      return needWh(body.wh) ?? needItems(body.lines);
    case 'transfer': {
      const lines =
        body.lines ?? (body.item && body.qty ? [{ item: body.item, qty: body.qty }] : []);
      if (body.from === body.to) return { code: 'SAME_LOCATION' };
      return needWh(body.from, body.to) ?? needItems(lines) ?? needStock(lines, body.from);
    }
    case 'adjust':
      return (
        needWh(body.wh) ??
        needItems([body]) ??
        needStock([{ item: body.item, qty: body.qty }], body.wh)
      );
    case 'produce': {
      if (body.mats.some((m) => m.item === body.out)) return { code: 'SELF_MATERIAL' };
      return (
        needWh(body.wh) ??
        needItems([{ item: body.out }, ...body.mats]) ??
        needStock(body.mats, body.wh)
      );
    }
    case 'vanclose':
      return needWh(body.van, body.to) ?? needItems(body.lines);
    case 'journal': {
      const dr = body.lines.reduce((a, l) => a + l.dr, 0);
      const cr = body.lines.reduce((a, l) => a + l.cr, 0);
      return dr === cr && dr > 0 ? null : { code: 'UNBALANCED', params: { dr, cr } };
    }
    case 'payroll':
      return book.tx.some((x) => !x.void && x.type === 'payroll' && x.month === body.month)
        ? { code: 'PAYROLL_POSTED', params: { month: body.month } }
        : null;
    case 'receipt':
    case 'supplierpay':
    case 'expense':
    case 'capital':
    case 'drawings':
    case 'salarypay':
    case 'remit':
      return knownPay(body.pay, false) ? null : { code: 'UNKNOWN_PAY' };
    default:
      return null;
  }
}
