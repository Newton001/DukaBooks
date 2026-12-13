'use client';
import { checkTx, label, type Item, type Tx, type TxBody } from '@duka/ledger';
import { useCallback, useMemo, useState } from 'react';
import { saveTx, voidTx, type SaveOptions } from '@/lib/local/sync';
import type { LocalTx } from '@/lib/local/db';
import { ConfirmBtn, Empty, fmt, qf, useB, useErr, useToast } from './kit';
import { useBooks, type Books } from './provider';

export const EXPENSE_KEYS = [
  'rent',
  'wages',
  'power',
  'transport',
  'licence',
  'airtime',
  'other',
] as const;

/** Payment methods in display order, with names in the user's language. */
export function usePayOpts(withCredit?: string): [string, string][] {
  const b = useBooks();
  const t = useB();
  return useMemo(() => {
    const o: [string, string][] = [
      ['cash', t('pay.cash')],
      ['mpesa', t('pay.mpesa')],
      ['bank', t('pay.bank')],
      ...b.book.payaccs.map((p): [string, string] => [p.id, p.name]),
    ];
    if (withCredit) o.push(['credit', withCredit]);
    return o;
  }, [b.book.payaccs, t, withCredit]);
}

export function payName(b: Books, t: ReturnType<typeof useB>, p: string): string {
  if (p === 'cash' || p === 'mpesa' || p === 'bank' || p === 'credit') return t(`pay.${p}`);
  return b.chart.payLabel[p] ?? p;
}

export function useWhOpts(): [string, string][] {
  const b = useBooks();
  return useMemo(() => b.book.whs.map((w) => [w.id, w.name] as [string, string]), [b.book.whs]);
}

export function useItemOpts(filter?: (i: Item) => boolean): [string, string][] {
  const b = useBooks();
  return useMemo(
    () =>
      b.book.items
        .filter((i) => !filter || filter(i))
        .map((i) => [i.id, i.name] as [string, string]),
    [b.book.items, filter],
  );
}

export const itemOf = (b: Books, id: string) => b.book.items.find((i) => i.id === id);
export const whName = (b: Books, id: string) => b.book.whs.find((w) => w.id === id)?.name ?? id;
export const contactByName = (b: Books, n: string) =>
  b.contacts.find((c) => c.name.toLowerCase() === n.trim().toLowerCase());

/** Account name in the user's language for the built-in chart, the user's own name otherwise. */
export function useAccName() {
  const b = useBooks();
  const t = useB();
  return useCallback(
    (code: string) => (t.has(`acc.${code}`) ? t(`acc.${code}`) : (b.chart.name[code] ?? code)),
    [b.chart.name, t],
  );
}

/** One-line description of an entry and its amount (prototype txDesc). */
export function useTxDesc() {
  const b = useBooks();
  const t = useB();
  const accName = useAccName();
  return useCallback(
    (tx: Tx): [string, number | null] => {
      const d = b.R.der[tx.id] ?? { total: 0 };
      const pay = (p: string) => payName(b, t, p);
      const item = (id: string) => itemOf(b, id)?.name ?? '';
      switch (tx.type) {
        case 'sale':
          return tx.inv
            ? [
                t('desc.invoice', { who: tx.customer ?? '', due: label(tx.due ?? tx.date) }),
                d.total,
              ]
            : [
                t('desc.sale', {
                  pay: pay(tx.pay),
                  who: tx.customer || t('walkIn'),
                  n: tx.lines.length,
                }),
                d.total,
              ];
        case 'purchase':
          return [
            t('desc.purchase', { who: tx.supplier || t('supplier'), pay: pay(tx.pay) }),
            d.total,
          ];
        case 'expense':
          return [`${tx.note || t(`exp.${tx.cat}`)} · ${pay(tx.pay)}`, tx.amount];
        case 'receipt':
          return [t('desc.receipt', { who: tx.customer }), tx.amount];
        case 'supplierpay':
          return [t('desc.supplierpay', { who: tx.supplier }), tx.amount];
        case 'capital':
          return [t('desc.capital'), tx.amount];
        case 'drawings':
          return [t('desc.drawings'), tx.amount];
        case 'creditnote':
          return [
            t('desc.creditnote', { who: tx.customer ?? '' }) +
              (tx.empties ? ' · ' + t('desc.empties') : '') +
              (tx.ref ? ' · ' + t('desc.for', { ref: tx.ref }) : ''),
            d.total,
          ];
        case 'openbal':
          return [t('desc.openbal', { who: tx.name, party: t(`party.${tx.party}`) }), tx.amount];
        case 'vanclose': {
          const v = d.total;
          const tail =
            Math.abs(v) >= 50
              ? v > 0
                ? t('desc.short', { amount: fmt(Math.abs(v)) })
                : t('desc.extra', { amount: fmt(Math.abs(v)) })
              : t('desc.nothingMissing');
          return [
            t('desc.vanclose', { van: whName(b, tx.van) }) +
              (tx.rep ? ' · ' + tx.rep : '') +
              ' · ' +
              tail,
            null,
          ];
        }
        case 'transfer':
          if (tx.lines)
            return [
              t('desc.transferMany', {
                n: tx.lines.length,
                from: whName(b, tx.from),
                to: whName(b, tx.to),
              }) + (tx.rep ? ' · ' + tx.rep : ''),
              null,
            ];
          return [
            t('desc.transfer', {
              qty: qf(tx.qty ?? 0),
              item: item(tx.item ?? ''),
              from: whName(b, tx.from),
              to: whName(b, tx.to),
            }),
            null,
          ];
        case 'adjust':
          return [
            t('desc.adjust', {
              qty: qf(tx.qty),
              item: item(tx.item),
              why: tx.reason || t('desc.loss'),
            }),
            null,
          ];
        case 'opening':
          return [t('desc.opening', { wh: whName(b, tx.wh) }), null];
        case 'journal':
          return [
            t('desc.journal', { memo: tx.memo ?? '' }),
            tx.lines.reduce((a, l) => a + l.dr, 0),
          ];
        case 'payroll':
          return [t('desc.payroll', { month: tx.month, n: tx.lines.length }), d.total];
        case 'salarypay':
          return [t('desc.salarypay', { pay: pay(tx.pay) }), tx.amount];
        case 'remit':
          return [t('desc.remit', { acc: accName(tx.acc), pay: pay(tx.pay) }), tx.amount];
        case 'cashdiff':
          return [
            t(tx.amount >= 0 ? 'desc.cashOver' : 'desc.cashShort', { note: tx.note ?? '' }),
            Math.abs(tx.amount),
          ];
        case 'produce':
          return [t('desc.produce', { qty: qf(tx.outQty), item: item(tx.out) }), d.total];
      }
    },
    [b, t, accName],
  );
}

/** Recent entries, newest first, each with a Void button (prototype txList). */
export function TxList({ filter, limit = 30 }: { filter?: (t: Tx) => boolean; limit?: number }) {
  const b = useBooks();
  const t = useB();
  const desc = useTxDesc();
  const toast = useToast();
  const list = b.book.tx
    .filter((x) => !x.void && (!filter || filter(x)))
    .slice(-limit)
    .reverse();
  if (!list.length) return <Empty>{t('nothingYet')}</Empty>;
  const canVoid = b.can('tx.void');
  return (
    <ul className="flex flex-col" data-testid="tx-list">
      {list.map((tx) => {
        const [d, amt] = desc(tx);
        const extra = tx as Tx & { cu?: string; vref?: string; vcu?: string };
        return (
          <li
            key={tx.id}
            className="flex items-center justify-between gap-2 border-t border-line py-2 first:border-0"
          >
            <div className="min-w-0">
              <b className="block break-words">{d}</b>
              <span className="text-xs text-muted">
                {tx.no || t('pendingNo')} · {label(tx.date)}
                {amt != null ? ' · ' + fmt(amt) : ''}
                {extra.cu ? ' · CU ' + extra.cu : ''}
                {extra.vref ? ' · ' + t('invNo', { no: extra.vref }) : ''}
                {extra.vcu ? ' · ' + t('supplierCu', { no: extra.vcu }) : ''}
              </span>
            </div>
            {canVoid && !(b.book.settings.lock && tx.date <= b.book.settings.lock) ? (
              <ConfirmBtn
                again={t('tapAgain')}
                onConfirm={() => void voidTx(b.orgId, tx.id).then(() => toast(t('voided')))}
              >
                {t('void')}
              </ConfirmBtn>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}

export type SaveResult = { ok: true; tx: LocalTx } | { ok: false; error: string };

/**
 * Saves an entry after the same checks the server runs (stock, credit limit, CU number, period
 * lock), so mistakes show at once even offline. Returns the error in the user's language.
 */
export function useSaveTx() {
  const b = useBooks();
  const err = useErr();
  const [busy, setBusy] = useState(false);
  const save = useCallback(
    async (date: string, body: TxBody, opts: SaveOptions = {}): Promise<SaveResult> => {
      const problem = checkTx(
        { book: b.book, contacts: b.contacts, R: b.R, chart: b.chart },
        date,
        body,
      );
      if (problem) return { ok: false, error: err(problem.code, problem.params) };
      setBusy(true);
      try {
        const tx = await saveTx(b.orgId, date, body, opts);
        if (tx.rejected) return { ok: false, error: err(tx.rejected.code, tx.rejected.params) };
        return { ok: true, tx };
      } finally {
        setBusy(false);
      }
    },
    [b, err],
  );
  return { save, busy };
}

/** Debtor ageing in days (oldest open invoice). */
export function ageOf(b: Books, name: string): number {
  const q = b.R.debQ[name];
  if (!q?.length) return 0;
  const a = Date.parse(q[0]!.date + 'T00:00:00Z');
  const n = Date.parse(b.today + 'T00:00:00Z');
  return Math.round((n - a) / 864e5);
}

/** Names that have bought from the business or are saved as customers. */
export function knownCustomers(b: Books): string[] {
  const m = new Set<string>();
  for (const x of b.book.tx)
    if (!x.void && x.type === 'sale' && x.customer && x.customer !== 'Walk-in') m.add(x.customer);
  for (const c of b.contacts) if (c.role !== 'supplier') m.add(c.name);
  return [...m].sort();
}

export function supplierNames(b: Books): string[] {
  const m = new Set<string>(Object.keys(b.R.cred));
  for (const c of b.contacts) if (c.role !== 'customer') m.add(c.name);
  return [...m].sort();
}

export function priceOf(it: Item, tier?: string): number {
  return tier && it.prices?.[tier] != null ? it.prices[tier]! : it.sell;
}

/** VAT rate applied to typed prices when prices are entered before VAT (prototype vatRateOf). */
export function vatRateOf(b: Books, it: Item): number {
  const s = b.book.settings;
  if (s.tax !== 'vat' || !s.pexc) return 0;
  return it.vat === 'std' ? (s.vatRate ?? 0) : it.vat === 'red' ? (s.vatRed ?? 0) : 0;
}
export const toInc = (b: Books, it: Item, c: number) =>
  Math.round(c * (1 + vatRateOf(b, it) / 100));
export const fromInc = (b: Books, it: Item, c: number) => {
  const r = vatRateOf(b, it);
  return r ? Math.round(c / (1 + r / 100)) : c;
};

export function newId(): string {
  return crypto.randomUUID();
}

export function DateIn({
  value,
  onChange,
  id,
  label: l,
}: {
  value: string;
  onChange: (v: string) => void;
  id: string;
  label: string;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <label htmlFor={id} className="text-sm font-semibold">
        {l}
      </label>
      <input
        id={id}
        type="date"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="min-h-11 w-full rounded-lg border border-line bg-surface px-3 text-base text-ink"
      />
    </div>
  );
}

/** Customer-name input with suggestions from known customers. */
export function NameIn({
  id,
  label: l,
  value,
  onChange,
  names,
  placeholder,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (v: string) => void;
  names: string[];
  placeholder?: string;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <label htmlFor={id} className="text-sm font-semibold">
        {l}
      </label>
      <input
        id={id}
        list={`${id}-list`}
        autoComplete="off"
        value={value}
        placeholder={placeholder}
        onChange={(e) => onChange(e.target.value)}
        className="min-h-11 w-full rounded-lg border border-line bg-surface px-3 text-base text-ink"
      />
      <datalist id={`${id}-list`}>
        {names.map((n) => (
          <option key={n} value={n} />
        ))}
      </datalist>
    </div>
  );
}
