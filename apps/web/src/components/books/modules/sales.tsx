'use client';
import { addDays, label, type Tx, type TxOf } from '@duka/ledger';
import { useMemo, useState } from 'react';
import { download } from '@/lib/files/pdf';
import type { ReceiptData } from '@/lib/files/escpos';
import { saveRecord } from '@/lib/local/sync';
import { docPdf, docVat } from '../docs';
import {
  Box,
  Btn,
  ConfirmBtn,
  Empty,
  Err,
  In,
  Line,
  Muted,
  Pill,
  Row2,
  Seg,
  Sel,
  Stat,
  Stats,
  cents,
  fmt,
  ksh,
  qf,
  useB,
  useToast,
} from '../kit';
import { useBooks, type Books } from '../provider';
import { ReceiptPanel, useReceipt } from '../receipt';
import { useSub, type Go } from '../route';
import {
  DateIn,
  NameIn,
  TxList,
  ageOf,
  contactByName,
  knownCustomers,
  newId,
  priceOf,
  toInc,
  usePayOpts,
  useSaveTx,
  useWhOpts,
} from '../shared';

type Sub = 'over' | 'new' | 'inv' | 'quotes' | 'cn';
type DocLine = { item: string; qty: number; price: number };

export interface InvStatus {
  total: number;
  paid: number;
  bal: number;
  status: 'paid' | 'part' | 'open' | 'overdue';
  due: string;
}

/** Status of each credit invoice: a customer's payments clear their oldest invoices first. */
export function invStatus(b: Books): Record<string, InvStatus> {
  const by: Record<string, { sales: TxOf<'sale'>[]; paid: number }> = {};
  const get = (c: string) => (by[c] ??= { sales: [], paid: 0 });
  for (const x of b.book.tx) {
    if (x.void) continue;
    if (x.type === 'sale' && x.pay === 'credit') get(x.customer ?? '').sales.push(x);
    else if (x.type === 'receipt') get(x.customer).paid += x.amount + (x.wht ?? 0);
    else if (x.type === 'creditnote' && x.pay === 'credit')
      get(x.customer ?? '').paid += b.R.der[x.id]?.total ?? 0;
  }
  const out: Record<string, InvStatus> = {};
  for (const c of Object.keys(by)) {
    let left = by[c]!.paid;
    for (const x of by[c]!.sales) {
      const tot = b.R.der[x.id]?.total ?? 0;
      const pd = Math.min(tot, Math.max(0, left));
      left -= pd;
      const bal = tot - pd;
      const due = x.due ?? x.date;
      out[x.id] = {
        total: tot,
        paid: pd,
        bal,
        due,
        status: bal < 1 ? 'paid' : due < b.today ? 'overdue' : pd >= 1 ? 'part' : 'open',
      };
    }
  }
  return out;
}

function pdfWords(t: ReturnType<typeof useB>) {
  return {
    invoice: t('doc.invoice'),
    quotation: t('doc.quotation'),
    exclVat: t('doc.exclVat'),
    taxPrefix: t('doc.tax'),
    total: t('total'),
    vatNote: t('doc.vatNote'),
    due: t('doc.due'),
    cu: t('doc.cu'),
    validity: t('doc.validity'),
    billTo: t('doc.billTo'),
    date: t('date'),
    item: t('item'),
    qty: t('qty'),
    price: t('price'),
    amount: t('amount'),
  };
}

function InvPill({ s }: { s: InvStatus }) {
  const t = useB();
  const kind = s.status === 'paid' ? 'ok' : s.status === 'overdue' ? 'out' : 'low';
  return <Pill kind={kind}>{t(`inv.${s.status}`)}</Pill>;
}

function InvRow({
  tx,
  s,
  onReceive,
}: {
  tx: TxOf<'sale'>;
  s?: InvStatus;
  onReceive: (tx: TxOf<'sale'>, bal: number) => void;
}) {
  const b = useBooks();
  const t = useB();
  const st = s ?? { total: 0, paid: 0, bal: 0, status: 'open' as const, due: tx.date };
  return (
    <li className="flex flex-wrap items-center justify-between gap-2 border-t border-line py-2 first:border-0">
      <div className="min-w-0">
        <b>
          {tx.no || t('pendingNo')} · {tx.customer} <InvPill s={st} />
        </b>
        <span className="block text-xs text-muted">
          {label(tx.date)} · {t('doc.due')} {label(st.due)} · {fmt(st.total)}
          {tx.cu ? ' · CU ' + tx.cu : ''}
          {st.bal >= 1 && st.bal < st.total - 1
            ? ' · ' + t('inv.left', { amount: fmt(st.bal) })
            : ''}
        </span>
      </div>
      <span className="flex gap-2">
        <Btn
          size="sm"
          onClick={() => {
            const f = docPdf(
              b,
              {
                kind: 'inv',
                no: tx.no,
                customer: tx.customer ?? '',
                date: tx.date,
                due: tx.due,
                cu: tx.cu,
                note: tx.note,
                lines: tx.lines,
              },
              pdfWords(t),
            );
            download(f.file, f.bytes, 'application/pdf');
          }}
        >
          PDF
        </Btn>
        {st.bal >= 1 && b.can('receipts.create') ? (
          <Btn size="sm" onClick={() => onReceive(tx, st.bal)}>
            {t('inv.receive')}
          </Btn>
        ) : null}
      </span>
    </li>
  );
}

/** Record money received from a customer (with optional withholding tax kept back). */
export function ReceiptForm({ preset }: { preset?: { who: string; amount: number } }) {
  const b = useBooks();
  const t = useB();
  const toast = useToast();
  const { save, busy } = useSaveTx();
  const makeReceipt = useReceipt();
  const payOpts = usePayOpts();
  const names = Object.keys(b.R.deb)
    .filter((k) => b.R.deb[k]! >= 1)
    .sort((a, c) => b.R.deb[c]! - b.R.deb[a]!);
  const [who, setWho] = useState(preset?.who ?? names[0] ?? '');
  const [amount, setAmount] = useState(preset ? ksh(preset.amount) : '');
  const [pay, setPay] = useState('cash');
  const [wht, setWht] = useState('');
  const [err, setErr] = useState('');
  const [rc, setRc] = useState<ReceiptData | null>(null);
  if (!names.length || !b.can('receipts.create')) return null;
  const cur = names.includes(who) ? who : names[0]!;
  return (
    <Box title={t('sales.recordPayment')}>
      {rc ? <ReceiptPanel data={rc} onClose={() => setRc(null)} /> : null}
      <Sel
        id="pcu"
        label={t('customer')}
        value={cur}
        options={names.map((k) => [k, `${k} (${fmt(b.R.deb[k]!)})`])}
        onChange={(e) => setWho(e.target.value)}
      />
      <Row2>
        <In
          id="pam"
          label={t('amount')}
          inputMode="decimal"
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
        />
        <Seg name="pmt" label={t('paidBy')} value={pay} options={payOpts} onChange={setPay} />
      </Row2>
      <In
        id="pwht"
        label={t('sales.wht')}
        inputMode="decimal"
        value={wht}
        onChange={(e) => setWht(e.target.value)}
      />
      <Err>{err}</Err>
      <Btn
        kind="primary"
        disabled={busy}
        onClick={async () => {
          setErr('');
          const a = cents(amount),
            w = wht === '' ? 0 : cents(wht);
          if (!(a > 0)) return setErr(t('err.amount'));
          if (!(w >= 0)) return setErr(t('err.whtNeg'));
          const owed = b.R.deb[cur] ?? 0;
          if (a + w > owed + 0.5) return setErr(t('err.NOT_OWED', { owed: fmt(owed) }));
          const r = await save(
            b.today,
            { type: 'receipt', customer: cur, amount: a, pay, ...(w > 0 ? { wht: w } : {}) },
            { awaitNumber: true },
          );
          if (!r.ok) return setErr(r.error);
          setAmount('');
          setWht('');
          setRc(
            makeReceipt({
              ...(r.tx.body as object),
              type: 'receipt',
              id: r.tx.id,
              no: r.tx.no,
              date: r.tx.date,
              ts: r.tx.ts,
              seq: r.tx.seq,
            } as Tx),
          );
          toast(t('saved'));
        }}
      >
        {t('sales.savePayment')}
      </Btn>
    </Box>
  );
}

function Overview({
  go,
  onReceive,
  preset,
}: {
  go: Go;
  onReceive: (tx: TxOf<'sale'>, bal: number) => void;
  preset?: { who: string; amount: number };
}) {
  const b = useBooks();
  const t = useB();
  const mo = b.today.slice(0, 7);
  let tN = 0,
    tS = 0,
    mN = 0,
    mS = 0,
    mC = 0;
  for (const x of b.book.tx) {
    if (x.void || x.type !== 'sale') continue;
    const d = b.R.der[x.id] ?? { total: 0, cogs: 0 };
    if (x.date === b.today) {
      tN++;
      tS += d.total;
    }
    if (x.date.slice(0, 7) === mo) {
      mN++;
      mS += d.total;
      mC += d.cogs ?? 0;
    }
  }
  const names = Object.keys(b.R.deb)
    .filter((k) => b.R.deb[k]! >= 1)
    .sort((a, c) => b.R.deb[c]! - b.R.deb[a]!);
  const owed = names.reduce((a, k) => a + b.R.deb[k]!, 0);
  const invs = b.book.tx
    .filter((x): x is TxOf<'sale'> => !x.void && x.type === 'sale' && !!x.inv)
    .slice(-5)
    .reverse();
  const S = invStatus(b);
  return (
    <>
      <Stats>
        <Stat k={t('home.salesToday')} v={fmt(tS)} sub={t('countSales', { n: tN })} />
        <Stat
          k={t('sales.thisMonth')}
          v={fmt(mS)}
          sub={t('sales.monthSub', { n: mN, profit: fmt(mS - mC) })}
        />
        <Stat k={t('home.owedToMe')} v={fmt(owed)} sub={t('countCustomers', { n: names.length })} />
      </Stats>
      {b.on('pos') && b.can('sales.create') ? (
        <Box>
          <b>{t('sales.ringingUp')}</b>
          <Muted>{t('sales.posHint')}</Muted>
          <Btn kind="primary" onClick={() => go('pos')}>
            {t('sales.openPos')}
          </Btn>
        </Box>
      ) : null}
      {names.length ? (
        <Box title={t('sales.whoOwes')}>
          <div>
            {names.map((k) => {
              const age = ageOf(b, k);
              return (
                <Line key={k} value={<b>{fmt(b.R.deb[k]!)}</b>}>
                  {k} {age > 30 ? <Pill kind="out">{t('days', { n: age })}</Pill> : null}
                </Line>
              );
            })}
          </div>
        </Box>
      ) : null}
      <ReceiptForm key={preset ? preset.who + preset.amount : 'r'} preset={preset} />
      {invs.length ? (
        <Box title={t('sales.recentInvoices')}>
          <ul>
            {invs.map((x) => (
              <InvRow key={x.id} tx={x} s={S[x.id]} onReceive={onReceive} />
            ))}
          </ul>
        </Box>
      ) : null}
      <Box title={t('sales.register')}>
        <TxList filter={(x) => x.type === 'sale' || x.type === 'receipt'} limit={40} />
      </Box>
    </>
  );
}

interface Draft {
  lines: DocLine[];
  customer: string;
  note: string;
  fromQuote?: string;
}

function DocBuilder({ draft, done }: { draft: Draft; done: (to: Sub) => void }) {
  const b = useBooks();
  const t = useB();
  const toast = useToast();
  const { save, busy } = useSaveTx();
  const whOpts = useWhOpts();
  const items = b.book.items.filter((i) => !i.raw);
  const names = useMemo(() => knownCustomers(b), [b]);
  const [lines, setLines] = useState<DocLine[]>(draft.lines);
  const [cust, setCust] = useState(draft.customer);
  const [date, setDate] = useState(b.today);
  const [due, setDue] = useState('');
  const [wh, setWh] = useState(b.book.whs[0]!.id);
  const [rep, setRep] = useState('');
  const [tier, setTier] = useState('');
  const [item, setItem] = useState(items[0]?.id ?? '');
  const [qty, setQty] = useState('');
  const [price, setPrice] = useState('');
  const [cu, setCu] = useState('');
  const [note, setNote] = useState(draft.note);
  const [err, setErr] = useState('');
  if (!items.length)
    return (
      <Box>
        <Empty>{t('addProductsFirst')}</Empty>
      </Box>
    );
  const ct = contactByName(b, cust);
  const terms = ct?.terms || 14;
  const total = lines.reduce((a, l) => a + l.qty * l.price, 0);
  const dv = docVat(b, lines);
  const pexc = b.book.settings.tax === 'vat' && b.book.settings.pexc;
  const it = items.find((i) => i.id === item) ?? items[0]!;
  return (
    <>
      <Box title={t('customer')}>
        <NameIn
          id="dcu"
          label={t('sales.customerName')}
          placeholder={t('sales.whoBilled')}
          value={cust}
          names={names}
          onChange={(v) => {
            setCust(v);
            const c = contactByName(b, v);
            if (c?.tier) setTier(c.tier);
          }}
        />
        <Row2>
          <DateIn id="dd" label={t('date')} value={date} onChange={setDate} />
          <DateIn
            id="ddue"
            label={t('sales.dueBlank', { n: terms })}
            value={due}
            onChange={setDue}
          />
        </Row2>
        <Sel
          id="dwh"
          label={t('sales.takeFrom')}
          value={wh}
          options={whOpts}
          onChange={(e) => setWh(e.target.value)}
        />
        {b.reps.length || b.tiers.length ? (
          <Row2>
            {b.reps.length ? (
              <Sel
                id="drep"
                label={t('salesman')}
                value={rep}
                options={[
                  ['', t('none')],
                  ...b.reps.map((r) => [r.name, r.name] as [string, string]),
                ]}
                onChange={(e) => setRep(e.target.value)}
              />
            ) : null}
            {b.tiers.length ? (
              <Sel
                id="dtier"
                label={t('priceList')}
                value={tier}
                options={[
                  ['', t('standard')],
                  ...b.tiers.map((x) => [x.id, x.name] as [string, string]),
                ]}
                onChange={(e) => setTier(e.target.value)}
              />
            ) : null}
          </Row2>
        ) : null}
      </Box>
      <Box title={t('sales.items')}>
        {lines.length ? (
          <div>
            {lines.map((l, i) => {
              const li = b.book.items.find((x) => x.id === l.item);
              return (
                <Line
                  key={i}
                  value={
                    <span className="flex items-center gap-2">
                      <b>{fmt(l.qty * l.price)}</b>
                      <Btn
                        size="sm"
                        kind="danger"
                        onClick={() => setLines((x) => x.filter((_, j) => j !== i))}
                      >
                        {t('remove')}
                      </Btn>
                    </span>
                  }
                >
                  {li?.name} · {qf(l.qty)} {li?.unit} × {fmt(l.price)}
                </Line>
              );
            })}
          </div>
        ) : (
          <Muted>{t('sales.noItems')}</Muted>
        )}
        <div className="flex items-center justify-between">
          <span className="text-muted">
            {dv ? t('sales.totalVat', { vat: fmt(dv.vat) }) : t('total')}
          </span>
          <span className="font-display text-2xl font-bold" data-testid="doc-total">
            {fmt(total)}
          </span>
        </div>
        <Sel
          id="dit"
          label={t('product')}
          value={it.id}
          options={items.map((i) => [i.id, `${i.name} (${fmt(priceOf(i, tier))})`])}
          onChange={(e) => setItem(e.target.value)}
        />
        <Row2>
          <In
            id="dq"
            label={t('qty')}
            inputMode="decimal"
            value={qty}
            onChange={(e) => setQty(e.target.value)}
          />
          <In
            id="dp"
            label={pexc ? t('sales.priceBeforeVat') : t('sales.priceBlank')}
            inputMode="decimal"
            value={price}
            onChange={(e) => setPrice(e.target.value)}
          />
        </Row2>
        <Btn
          onClick={() => {
            const q = Number(qty.replace(/,/g, ''));
            if (!(q > 0)) return setErr(t('err.qty'));
            const pr = price === '' ? priceOf(it, tier) : toInc(b, it, cents(price));
            if (!(pr >= 0)) return setErr(t('err.priceNeg'));
            setErr('');
            setLines((x) => [...x, { item: it.id, qty: q, price: pr }]);
            setQty('');
            setPrice('');
          }}
        >
          {t('sales.addItem')}
        </Btn>
      </Box>
      <Box>
        <In
          id="dcn"
          label={b.org.settings?.cuInv ? t('sales.cuRequired') : t('sales.cuOptional')}
          maxLength={40}
          value={cu}
          onChange={(e) => setCu(e.target.value)}
        />
        <In
          id="dnote"
          label={t('sales.note')}
          maxLength={140}
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
        <Err>{err}</Err>
        {b.can('sales.create') ? (
          <Btn
            kind="primary"
            disabled={busy}
            onClick={async () => {
              setErr('');
              const c = cust.trim();
              if (!lines.length) return setErr(t('err.addLine'));
              if (!c || c.toLowerCase() === 'walk-in') return setErr(t('err.customer'));
              if (b.org.settings?.cuInv && !cu.trim()) return setErr(t('err.cuRequired'));
              const r = await save(date, {
                type: 'sale',
                inv: true,
                wh,
                pay: 'credit',
                customer: c,
                lines,
                due: due || addDays(date, terms),
                ...(note.trim() ? { note: note.trim() } : {}),
                ...(cu.trim() ? { cu: cu.trim() } : {}),
                ...(rep ? { rep } : {}),
              });
              if (!r.ok) return setErr(r.error);
              if (draft.fromQuote) {
                const q = b.quotes.find((x) => x.id === draft.fromQuote);
                if (q)
                  await saveRecord(b.orgId, 'quote', { ...q, inv: r.tx.no || r.tx.id.slice(0, 8) });
              }
              toast(t('sales.invoicePosted', { no: r.tx.no || t('pendingNo') }));
              done('over');
            }}
          >
            {t('sales.postInvoice')}
          </Btn>
        ) : null}
        <Btn
          onClick={async () => {
            const c = cust.trim();
            if (!lines.length) return setErr(t('err.addLine'));
            if (!c) return setErr(t('err.customer'));
            let m = 0;
            for (const q of b.quotes) m = Math.max(m, parseInt(q.no.replace(/\D/g, ''), 10) || 0);
            await saveRecord(b.orgId, 'quote', {
              id: newId(),
              no: 'Q-' + String(m + 1).padStart(4, '0'),
              date,
              customer: c,
              lines,
              note: note.trim(),
              inv: '',
            });
            toast(t('sales.quoteSaved'));
            done('quotes');
          }}
        >
          {t('sales.saveQuote')}
        </Btn>
      </Box>
    </>
  );
}

function Invoices({ onReceive }: { onReceive: (tx: TxOf<'sale'>, bal: number) => void }) {
  const b = useBooks();
  const t = useB();
  const [f, setF] = useState<'all' | 'open' | 'overdue' | 'paid'>('all');
  const S = invStatus(b);
  const all = b.book.tx
    .filter((x): x is TxOf<'sale'> => !x.void && x.type === 'sale' && !!x.inv)
    .reverse();
  const cnt = { all: all.length, open: 0, overdue: 0, paid: 0 };
  for (const x of all) {
    const s = S[x.id]?.status;
    if (s === 'paid') cnt.paid++;
    else {
      cnt.open++;
      if (s === 'overdue') cnt.overdue++;
    }
  }
  const list = all.filter((x) => {
    const s = S[x.id]?.status;
    return (
      f === 'all' ||
      (f === 'open' && s !== 'paid') ||
      (f === 'overdue' && s === 'overdue') ||
      (f === 'paid' && s === 'paid')
    );
  });
  return (
    <>
      <Seg
        name="ifilt"
        value={f}
        onChange={setF}
        options={[
          ['all', t('inv.fAll', { n: cnt.all })],
          ['open', t('inv.fOpen', { n: cnt.open })],
          ['overdue', t('inv.fOverdue', { n: cnt.overdue })],
          ['paid', t('inv.fPaid', { n: cnt.paid })],
        ]}
      />
      <Box>
        {!list.length ? <Empty>{t('inv.none')}</Empty> : null}
        <ul>
          {list.map((x) => (
            <InvRow key={x.id} tx={x} s={S[x.id]} onReceive={onReceive} />
          ))}
        </ul>
        <Muted>{t('inv.oldestFirst')}</Muted>
      </Box>
    </>
  );
}

function Quotes({ toInvoice }: { toInvoice: (d: Draft) => void }) {
  const b = useBooks();
  const t = useB();
  const qs = b.quotes.slice().sort((a, c) => (a.no < c.no ? 1 : -1));
  return (
    <>
      <Box>
        <Muted>{t('quotes.intro')}</Muted>
      </Box>
      <Box>
        {!qs.length ? <Empty>{t('quotes.none')}</Empty> : null}
        <ul>
          {qs.map((q) => (
            <li
              key={q.id}
              className="flex flex-wrap items-center justify-between gap-2 border-t border-line py-2 first:border-0"
            >
              <div>
                <b>
                  {q.no} · {q.customer}
                </b>
                <span className="block text-xs text-muted">
                  {label(q.date)} · {fmt(q.lines.reduce((a, l) => a + l.qty * l.price, 0))}
                  {q.inv ? ' · ' + t('quotes.invoicedAs', { no: q.inv }) : ''}
                </span>
              </div>
              <span className="flex gap-2">
                <Btn
                  size="sm"
                  onClick={() => {
                    const f = docPdf(
                      b,
                      {
                        kind: 'q',
                        no: q.no,
                        customer: q.customer,
                        date: q.date,
                        note: q.note,
                        lines: q.lines,
                      },
                      pdfWords(t),
                    );
                    download(f.file, f.bytes, 'application/pdf');
                  }}
                >
                  PDF
                </Btn>
                {!q.inv && b.can('sales.create') ? (
                  <Btn
                    size="sm"
                    onClick={() =>
                      toInvoice({
                        lines: q.lines,
                        customer: q.customer,
                        note: q.note ?? '',
                        fromQuote: q.id,
                      })
                    }
                  >
                    {t('quotes.invoiceIt')}
                  </Btn>
                ) : null}
                {b.can('sales.create') ? (
                  <ConfirmBtn
                    again={t('tapAgain')}
                    onConfirm={() => void saveRecord(b.orgId, 'quote', q, { deleted: true })}
                  >
                    {t('delete')}
                  </ConfirmBtn>
                ) : null}
              </span>
            </li>
          ))}
        </ul>
      </Box>
    </>
  );
}

/** Customers' returnable containers still held (prototype empRows). */
export function empRows(b: Books) {
  const m: Record<string, { c: string; i: string; q: number; v: number }> = {};
  for (const x of b.book.tx) {
    if (x.void || (x.type !== 'sale' && x.type !== 'creditnote')) continue;
    const c = x.customer || 'Walk-in';
    if (c === 'Walk-in') continue;
    const sg = x.type === 'sale' ? 1 : -1;
    for (const l of x.lines) {
      const it = b.book.items.find((i) => i.id === l.item);
      if (!it?.container) continue;
      const e = (m[c + '|' + l.item] ??= { c, i: l.item, q: 0, v: 0 });
      e.q += sg * l.qty;
      e.v += sg * l.qty * l.price;
    }
  }
  return Object.values(m)
    .filter((e) => Math.abs(e.q) > 1e-9)
    .sort((a, c) => a.c.localeCompare(c.c));
}

function CreditNotes() {
  const b = useBooks();
  const t = useB();
  const toast = useToast();
  const { save, busy } = useSaveTx();
  const whOpts = useWhOpts();
  const payOpts = usePayOpts(t('cn.reduceOwed'));
  const items = b.book.items.filter((i) => !i.raw);
  const names = useMemo(() => knownCustomers(b), [b]);
  const [cust, setCust] = useState('');
  const [wh, setWh] = useState(b.book.whs[0]!.id);
  const [ref, setRef] = useState('');
  const [rep, setRep] = useState('');
  const [empties, setEmpties] = useState<'yes' | 'no'>('yes');
  const [pay, setPay] = useState('credit');
  const [lines, setLines] = useState<DocLine[]>([]);
  const [item, setItem] = useState(items[0]?.id ?? '');
  const [qty, setQty] = useState('');
  const [price, setPrice] = useState('');
  const [err, setErr] = useState('');
  const rows = empRows(b);
  if (!items.length)
    return (
      <Box>
        <Empty>{t('addProductsFirst')}</Empty>
      </Box>
    );
  const it = items.find((i) => i.id === item) ?? items[0]!;
  const pexc = b.book.settings.tax === 'vat' && b.book.settings.pexc;
  return (
    <>
      {b.can('sales.credit') ? (
        <>
          <Box title={t('cn.title')}>
            <Muted>{t('cn.intro')}</Muted>
            <NameIn id="cncu" label={t('customer')} value={cust} names={names} onChange={setCust} />
            <Row2>
              <Sel
                id="cnwh"
                label={t('cn.backTo')}
                value={wh}
                options={whOpts}
                onChange={(e) => setWh(e.target.value)}
              />
              <In
                id="cnref"
                label={t('cn.ref')}
                maxLength={30}
                value={ref}
                onChange={(e) => setRef(e.target.value)}
              />
            </Row2>
            {b.reps.length ? (
              <Sel
                id="cnrep"
                label={t('salesmanOptional')}
                value={rep}
                options={[
                  ['', t('none')],
                  ...b.reps.map((r) => [r.name, r.name] as [string, string]),
                ]}
                onChange={(e) => setRep(e.target.value)}
              />
            ) : null}
            <Seg
              name="cnemp"
              label={t('cn.areEmpties')}
              value={empties}
              onChange={setEmpties}
              options={[
                ['yes', t('cn.yesEmpties')],
                ['no', t('cn.noGoods')],
              ]}
            />
            <Seg
              name="cnpay"
              label={t('cn.settled')}
              value={pay}
              onChange={setPay}
              options={payOpts}
            />
          </Box>
          <Box title={t('cn.lines')}>
            {lines.length ? (
              <div>
                {lines.map((l, i) => (
                  <Line
                    key={i}
                    value={
                      <span className="flex items-center gap-2">
                        <b>{fmt(l.qty * l.price)}</b>
                        <Btn
                          size="sm"
                          kind="danger"
                          onClick={() => setLines((x) => x.filter((_, j) => j !== i))}
                        >
                          {t('remove')}
                        </Btn>
                      </span>
                    }
                  >
                    {b.book.items.find((x) => x.id === l.item)?.name} · {qf(l.qty)} × {fmt(l.price)}
                  </Line>
                ))}
              </div>
            ) : (
              <Muted>{t('cn.noLines')}</Muted>
            )}
            <div className="flex items-center justify-between">
              <span className="text-muted">{t('cn.total')}</span>
              <span className="font-display text-2xl font-bold">
                {fmt(lines.reduce((a, l) => a + l.qty * l.price, 0))}
              </span>
            </div>
            <Sel
              id="cnit"
              label={t('product')}
              value={it.id}
              options={items.map((i) => [
                i.id,
                i.name + (i.container ? ` (${t('pos.returnable')})` : ''),
              ])}
              onChange={(e) => setItem(e.target.value)}
            />
            <Row2>
              <In
                id="cnq"
                label={t('qty')}
                inputMode="decimal"
                value={qty}
                onChange={(e) => setQty(e.target.value)}
              />
              <In
                id="cnp"
                label={pexc ? t('sales.priceBeforeVat') : t('sales.priceBlank')}
                inputMode="decimal"
                value={price}
                onChange={(e) => setPrice(e.target.value)}
              />
            </Row2>
            <Btn
              onClick={() => {
                const q = Number(qty.replace(/,/g, ''));
                if (!(q > 0)) return setErr(t('err.qty'));
                const pr = price === '' ? priceOf(it) : toInc(b, it, cents(price));
                if (!(pr >= 0)) return setErr(t('err.priceNeg'));
                setErr('');
                setLines((x) => [...x, { item: it.id, qty: q, price: pr }]);
                setQty('');
                setPrice('');
              }}
            >
              {t('cn.addLine')}
            </Btn>
            <Err>{err}</Err>
            <Btn
              kind="primary"
              disabled={busy}
              onClick={async () => {
                setErr('');
                const c = cust.trim();
                if (!lines.length) return setErr(t('err.addLine'));
                if (!c) return setErr(t('err.customer'));
                const r = await save(b.today, {
                  type: 'creditnote',
                  wh,
                  pay,
                  customer: c,
                  empties: empties === 'yes',
                  lines,
                  ...(ref.trim() ? { ref: ref.trim() } : {}),
                  ...(rep ? { rep } : {}),
                });
                if (!r.ok) return setErr(r.error);
                setLines([]);
                setRef('');
                setCust('');
                toast(t('cn.posted', { no: r.tx.no || t('pendingNo') }));
              }}
            >
              {t('cn.post')}
            </Btn>
          </Box>
        </>
      ) : null}
      <Box title={t('cn.emptiesHeld')}>
        {!rows.length ? <Muted>{t('cn.noneHeld')}</Muted> : null}
        <div>
          {rows.slice(0, 15).map((r) => (
            <Line key={r.c + r.i} value={<b>{qf(r.q)}</b>}>
              {r.c} · {b.book.items.find((i) => i.id === r.i)?.name}
            </Line>
          ))}
        </div>
        {rows.length > 15 ? <Muted>{t('cn.seeReport')}</Muted> : null}
      </Box>
      <Box title={t('cn.recent')}>
        <TxList filter={(x) => x.type === 'creditnote'} limit={15} />
      </Box>
    </>
  );
}

export function Sales({ go }: { go: Go }) {
  const t = useB();
  const [sub, setSub] = useSub<Sub>('over');
  const [draft, setDraft] = useState<Draft>({ lines: [], customer: '', note: '' });
  const [preset, setPreset] = useState<{ who: string; amount: number }>();
  const receive = (tx: TxOf<'sale'>, bal: number) => {
    setPreset({ who: tx.customer ?? '', amount: bal });
    setSub('over');
  };
  return (
    <>
      <h1 className="font-display text-2xl font-bold">{t('nav.sales')}</h1>
      <Seg
        name="ssub"
        value={sub}
        onChange={(v) => {
          if (v === 'new') setDraft({ lines: [], customer: '', note: '' });
          setSub(v);
        }}
        options={[
          ['over', t('sales.tabOver')],
          ['new', t('sales.tabNew')],
          ['inv', t('sales.tabInv')],
          ['quotes', t('sales.tabQuotes')],
          ['cn', t('sales.tabCn')],
        ]}
      />
      {sub === 'over' ? <Overview go={go} onReceive={receive} preset={preset} /> : null}
      {sub === 'new' ? (
        <DocBuilder key={draft.fromQuote ?? 'new'} draft={draft} done={setSub} />
      ) : null}
      {sub === 'inv' ? <Invoices onReceive={receive} /> : null}
      {sub === 'quotes' ? (
        <Quotes
          toInvoice={(d) => {
            setDraft(d);
            setSub('new');
          }}
        />
      ) : null}
      {sub === 'cn' ? <CreditNotes /> : null}
    </>
  );
}
