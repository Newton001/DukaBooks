'use client';
import type { Item, Shift, Tx } from '@duka/ledger';
import { useLiveQuery } from 'dexie-react-hooks';
import { useMemo, useState } from 'react';
import { getMeta, setMeta } from '@/lib/local/db';
import { saveRecord } from '@/lib/local/sync';
import type { ReceiptData } from '@/lib/files/escpos';
import {
  Box,
  Btn,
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
  num,
  qf,
  useB,
  useToast,
} from '../kit';
import { useBooks, type Books } from '../provider';
import { ReceiptPanel, useReceipt } from '../receipt';
import {
  DateIn,
  NameIn,
  TxList,
  contactByName,
  knownCustomers,
  newId,
  priceOf,
  usePayOpts,
  useSaveTx,
  useWhOpts,
} from '../shared';

interface CartLine {
  item: string;
  qty: number;
  /** unit price in cents (may be fractional for packs) */
  price: number;
  pack?: boolean;
}
interface Held {
  id: string;
  cust: string;
  cart: CartLine[];
  wh: string;
}

/** Cash that should be in this till's drawer: the float plus cash in, less cash out since it opened. */
export function shiftExpected(b: Books, sh: Shift): number {
  let e = sh.float;
  for (const x of b.book.tx) {
    if (x.void || x.ts < sh.ts) continue;
    if (sh.device && b.deviceOf.get(x.id) && b.deviceOf.get(x.id) !== sh.device) continue;
    const p = (x as { pay?: string }).pay;
    if (p !== 'cash') continue;
    const d = b.R.der[x.id]?.total ?? 0;
    if (x.type === 'sale') e += d;
    else if (x.type === 'receipt' || x.type === 'capital') e += x.amount;
    else if (x.type === 'purchase') e -= d;
    else if (
      x.type === 'expense' ||
      x.type === 'supplierpay' ||
      x.type === 'drawings' ||
      x.type === 'salarypay' ||
      x.type === 'remit'
    )
      e -= x.amount;
  }
  return e;
}

function ShiftCard() {
  const b = useBooks();
  const t = useB();
  const toast = useToast();
  const { save } = useSaveTx();
  const sh = b.shifts.find((s) => !s.close && (!s.device || s.device === b.device));
  const [name, setName] = useState('');
  const [float, setFloat] = useState('');
  const [closing, setClosing] = useState(false);
  const [counted, setCounted] = useState('');
  const [err, setErr] = useState('');
  if (!b.can('pos.shift')) return null;
  if (!sh)
    return (
      <Box title={t('pos.shift')}>
        <Muted>{t('pos.shiftIntro')}</Muted>
        <Row2>
          <In
            id="shn"
            label={t('pos.cashier')}
            value={name}
            placeholder={b.userName}
            onChange={(e) => setName(e.target.value)}
          />
          <In
            id="shf"
            label={t('pos.float')}
            inputMode="decimal"
            value={float}
            placeholder="0"
            onChange={(e) => setFloat(e.target.value)}
          />
        </Row2>
        <Err>{err}</Err>
        <Btn
          kind="primary"
          onClick={() => {
            const f = cents(float);
            if (!(f >= 0)) return setErr(t('err.amount'));
            void saveRecord(b.orgId, 'shift', {
              id: newId(),
              cashier: (name.trim() || b.userName || 'Cashier').slice(0, 60),
              float: f,
              ts: Date.now(),
              device: b.device,
              close: null,
            });
            setName('');
            setFloat('');
          }}
        >
          {t('pos.openShift')}
        </Btn>
      </Box>
    );
  const ex = shiftExpected(b, sh);
  let n = 0,
    tot = 0;
  for (const x of b.book.tx)
    if (
      !x.void &&
      x.type === 'sale' &&
      x.ts >= sh.ts &&
      (!sh.device || b.deviceOf.get(x.id) === sh.device || !b.deviceOf.get(x.id))
    ) {
      n++;
      tot += b.R.der[x.id]?.total ?? 0;
    }
  const c = counted === '' ? null : cents(counted);
  return (
    <Box title={t('pos.shift')}>
      <div>
        <Line value={<b>{t('pos.shiftSales', { n, amount: fmt(tot) })}</b>}>
          {t('pos.since', {
            who: sh.cashier,
            time: new Date(sh.ts).toLocaleTimeString('en-GB', {
              hour: '2-digit',
              minute: '2-digit',
            }),
          })}
        </Line>
        <Line value={<b data-testid="expected-cash">{fmt(ex)}</b>}>{t('pos.expected')}</Line>
      </div>
      {closing ? (
        <>
          <In
            id="shc"
            label={t('pos.counted')}
            inputMode="decimal"
            value={counted}
            onChange={(e) => setCounted(e.target.value)}
          />
          <Muted>
            {c == null
              ? t('pos.countHint')
              : t('pos.difference', { amount: (c - ex >= 0 ? '+' : '') + fmt(c - ex) })}
          </Muted>
          <Row2>
            <Btn
              kind="primary"
              onClick={async () => {
                if (c == null || Number.isNaN(c)) return toast(t('pos.enterCounted'));
                const d = c - ex;
                if (Math.abs(d) >= 1) {
                  const r = await save(b.today, {
                    type: 'cashdiff',
                    amount: d,
                    note: t('pos.shiftNote', { who: sh.cashier }).slice(0, 140),
                  });
                  if (!r.ok) return toast(r.error);
                }
                await saveRecord(b.orgId, 'shift', {
                  ...sh,
                  close: { ts: Date.now(), counted: c, expected: ex, diff: d },
                });
                setClosing(false);
                setCounted('');
                toast(
                  Math.abs(d) < 1
                    ? t('pos.exact')
                    : t('pos.closedDiff', { amount: (d > 0 ? '+' : '') + fmt(d) }),
                );
              }}
            >
              {t('pos.closeShift')}
            </Btn>
            <Btn onClick={() => setClosing(false)}>{t('cancel')}</Btn>
          </Row2>
        </>
      ) : (
        <Btn onClick={() => setClosing(true)}>{t('pos.closeShift')}</Btn>
      )}
    </Box>
  );
}

export function Pos() {
  const b = useBooks();
  const t = useB();
  const toast = useToast();
  const { save, busy } = useSaveTx();
  const makeReceipt = useReceipt();
  const whOpts = useWhOpts();
  const payOpts = usePayOpts(t('pay.credit'));
  const defWh =
    b.org.settings?.wh && b.book.whs.some((w) => w.id === b.org.settings.wh)
      ? b.org.settings.wh!
      : b.book.whs[0]!.id;
  const [wh, setWh] = useState(defWh);
  const [date, setDate] = useState(b.today);
  const [q, setQ] = useState('');
  const [cart, setCart] = useState<CartLine[]>([]);
  const [pay, setPay] = useState(b.org.settings?.pay ?? 'cash');
  const [cust, setCust] = useState('');
  const [tender, setTender] = useState('');
  const [cu, setCu] = useState('');
  const [rep, setRep] = useState('');
  const [tier, setTier] = useState('');
  const [err, setErr] = useState('');
  const [receipt, setReceipt] = useState<ReceiptData | null>(null);
  const held =
    useLiveQuery(async () => (await getMeta<Held[]>(b.orgId, 'held')) ?? [], [b.orgId]) ?? [];

  const have = (id: string) => b.R.stock[id]?.[wh] ?? 0;
  const total = cart.reduce((a, l) => a + l.qty * l.price, 0);
  const names = useMemo(() => knownCustomers(b), [b]);
  let tn = 0,
    ts = 0,
    tc = 0;
  for (const x of b.book.tx)
    if (!x.void && x.type === 'sale' && x.date === b.today) {
      tn++;
      ts += b.R.der[x.id]?.total ?? 0;
      tc += b.R.der[x.id]?.cogs ?? 0;
    }

  const add = (it: Item, qty = 1, price?: number) => {
    const pr = price ?? priceOf(it, tier);
    const used = cart.reduce((a, x) => a + (x.item === it.id ? x.qty : 0), 0);
    if (used + qty > have(it.id) + 1e-9) return toast(t('pos.notEnough'));
    setCart((c) => {
      const i = c.findIndex((x) => x.item === it.id && Math.abs(x.price - pr) < 1e-9);
      if (i >= 0) return c.map((x, j) => (j === i ? { ...x, qty: x.qty + qty } : x));
      return [...c, { item: it.id, qty, price: pr, pack: price != null }];
    });
  };
  const reprice = (tr: string) =>
    setCart((c) =>
      c.map((l) =>
        l.pack
          ? l
          : {
              ...l,
              price: priceOf(
                b.book.items.find((i) => i.id === l.item)!,
                tr,
              ),
            },
      ),
    );
  const autoTier = (name: string) => {
    const c = contactByName(b, name);
    if (c?.tier && c.tier !== tier) {
      setTier(c.tier);
      reprice(c.tier);
    }
  };

  const complete = async () => {
    setErr('');
    if (!cart.length) return setErr(t('pos.addOne'));
    for (const l of cart) {
      const it = b.book.items.find((i) => i.id === l.item)!;
      if (!(l.qty > 0)) return setErr(t('pos.qtyAbove0', { item: it.name }));
      if (l.price < 0) return setErr(t('pos.priceNeg', { item: it.name }));
    }
    const c = cust.trim();
    const r = await save(
      date,
      {
        type: 'sale',
        wh,
        pay,
        customer: c || 'Walk-in',
        lines: cart.map((l) => ({ item: l.item, qty: l.qty, price: l.price })),
        ...(rep ? { rep } : {}),
        ...(cu.trim() ? { cu: cu.trim() } : {}),
      },
      { awaitNumber: true },
    );
    if (!r.ok) return setErr(r.error);
    const tendered = pay === 'cash' && tender !== '' ? cents(tender) : undefined;
    const tx = {
      ...(r.tx.body as object),
      type: 'sale',
      id: r.tx.id,
      no: r.tx.no,
      date: r.tx.date,
      ts: r.tx.ts,
      seq: r.tx.seq,
    } as Tx;
    setReceipt(makeReceipt(tx, { tendered }));
    setCart([]);
    setCust('');
    setTender('');
    setCu('');
    setPay(b.org.settings?.pay ?? 'cash');
    toast(t('pos.saved', { no: r.tx.no || t('pendingNo') }));
  };

  const hold = async () => {
    if (!cart.length) return;
    await setMeta(b.orgId, 'held', [...held, { id: newId(), cust: cust.trim(), cart, wh }]);
    setCart([]);
    setCust('');
    toast(t('pos.heldOk'));
  };

  if (!b.book.items.length)
    return (
      <>
        <h1 className="font-display text-2xl font-bold">{t('nav.pos')}</h1>
        <Box title={t('pos.addProductsFirst')}>
          <Muted>{t('pos.addProductsHint')}</Muted>
        </Box>
      </>
    );

  const list = b.book.items.filter(
    (i) =>
      !i.raw &&
      (!q ||
        i.name.toLowerCase().includes(q.toLowerCase()) ||
        (i.code ?? '').toLowerCase().includes(q.toLowerCase())),
  );
  const change = tender === '' ? null : cents(tender) - Math.round(total);

  return (
    <>
      <h1 className="font-display text-2xl font-bold">{t('nav.pos')}</h1>
      <Stats>
        <Stat k={t('home.salesToday')} v={fmt(ts)} sub={t('countSales', { n: tn })} />
        <Stat k={t('pos.gpToday')} v={fmt(ts - tc)} />
      </Stats>
      {receipt ? <ReceiptPanel data={receipt} onClose={() => setReceipt(null)} /> : null}
      <ShiftCard />
      {held.length ? (
        <Box title={t('pos.heldTickets')}>
          <ul>
            {held.map((h) => (
              <li
                key={h.id}
                className="flex items-center justify-between gap-2 border-t border-line py-2 first:border-0"
              >
                <span>
                  <b>{h.cust || t('walkIn')}</b>
                  <span className="block text-xs text-muted">
                    {t('countItems', { n: h.cart.length })} ·{' '}
                    {fmt(h.cart.reduce((a, l) => a + l.qty * l.price, 0))}
                  </span>
                </span>
                <span className="flex gap-2">
                  <Btn
                    size="sm"
                    onClick={async () => {
                      if (cart.length) return toast(t('pos.finishFirst'));
                      setCart(h.cart);
                      setCust(h.cust);
                      setWh(h.wh);
                      await setMeta(
                        b.orgId,
                        'held',
                        held.filter((x) => x.id !== h.id),
                      );
                    }}
                  >
                    {t('pos.recall')}
                  </Btn>
                  <Btn
                    size="sm"
                    kind="danger"
                    onClick={() =>
                      void setMeta(
                        b.orgId,
                        'held',
                        held.filter((x) => x.id !== h.id),
                      )
                    }
                  >
                    {t('pos.drop')}
                  </Btn>
                </span>
              </li>
            ))}
          </ul>
        </Box>
      ) : null}
      <Box>
        <Row2>
          <Sel
            id="wh"
            label={t('pos.sellingFrom')}
            value={wh}
            options={whOpts}
            onChange={(e) => {
              setWh(e.target.value);
              setCart([]);
            }}
          />
          <DateIn id="date" label={t('date')} value={date} onChange={setDate} />
        </Row2>
        {b.reps.length || b.tiers.length ? (
          <Row2>
            {b.reps.length ? (
              <Sel
                id="srp"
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
                id="tier"
                label={t('priceList')}
                value={tier}
                options={[
                  ['', t('standard')],
                  ...b.tiers.map((x) => [x.id, x.name] as [string, string]),
                ]}
                onChange={(e) => {
                  setTier(e.target.value);
                  reprice(e.target.value);
                }}
              />
            ) : null}
          </Row2>
        ) : null}
      </Box>
      <Box>
        <In
          id="q"
          type="search"
          label={t('pos.find')}
          placeholder={t('pos.findHint')}
          autoComplete="off"
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        {!list.length ? <Empty>{t('pos.noMatch')}</Empty> : null}
        <ul data-testid="pos-items">
          {list.map((i) => {
            const s = have(i.id);
            return (
              <li
                key={i.id}
                className="flex items-center justify-between gap-2 border-t border-line py-2 first:border-0"
              >
                <div className="min-w-0">
                  <b>
                    {i.name} {i.container ? <Pill>{t('pos.returnable')}</Pill> : null}
                  </b>
                  <span className="block text-xs text-muted">
                    {t('pos.perUnit', { price: fmt(priceOf(i, tier)), unit: i.unit })} ·{' '}
                    {t('pos.here', { qty: qf(s), unit: i.unit })}
                  </span>
                  {i.packs.some((p) => p.price > 0) ? (
                    <span className="mt-1 flex flex-wrap gap-1">
                      {i.packs.map((p, k) =>
                        p.price > 0 ? (
                          <Btn
                            key={k}
                            size="sm"
                            disabled={s < p.qty}
                            onClick={() => add(i, p.qty, p.price / p.qty)}
                          >
                            + {p.name}
                          </Btn>
                        ) : null,
                      )}
                    </span>
                  ) : null}
                </div>
                <Btn
                  kind="primary"
                  disabled={s <= 0}
                  onClick={() => add(i)}
                  aria-label={t('pos.addItem', { item: i.name })}
                >
                  {t('add')}
                </Btn>
              </li>
            );
          })}
        </ul>
      </Box>
      <Box title={cart.length ? t('pos.current') : undefined}>
        {!cart.length ? (
          <Empty>{t('pos.tapAdd')}</Empty>
        ) : (
          <>
            {cart.map((l, i) => {
              const it = b.book.items.find((x) => x.id === l.item)!;
              return (
                <div
                  key={i}
                  className="flex flex-col gap-2 border-t border-line pt-2 first:border-0"
                  data-testid="cart-line"
                >
                  <div className="flex justify-between">
                    <b>
                      {it.name} <span className="text-xs text-muted">{it.unit}</span>
                    </b>
                    <b>{fmt(l.qty * l.price)}</b>
                  </div>
                  <Row2>
                    <div className="flex items-end gap-1">
                      <Btn
                        aria-label={t('pos.less')}
                        onClick={() =>
                          setCart((c) =>
                            c.flatMap((x, j) =>
                              j === i ? (x.qty - 1 > 0 ? [{ ...x, qty: x.qty - 1 }] : []) : [x],
                            ),
                          )
                        }
                      >
                        −
                      </Btn>
                      <input
                        aria-label={t('qty')}
                        inputMode="decimal"
                        value={qf(l.qty)}
                        onChange={(e) => {
                          const v = num(e.target.value);
                          setCart((c) =>
                            v > 0
                              ? c.map((x, j) => (j === i ? { ...x, qty: v } : x))
                              : c.filter((_, j) => j !== i),
                          );
                        }}
                        className="min-h-11 w-20 rounded-lg border border-line bg-surface px-2 text-center"
                      />
                      <Btn
                        aria-label={t('pos.more')}
                        onClick={() => {
                          const used = cart.reduce(
                            (a, x) => a + (x.item === l.item ? x.qty : 0),
                            0,
                          );
                          if (used + 1 > have(l.item) + 1e-9) return toast(t('pos.notEnough'));
                          setCart((c) => c.map((x, j) => (j === i ? { ...x, qty: x.qty + 1 } : x)));
                        }}
                      >
                        +
                      </Btn>
                    </div>
                    <In
                      id={`cp-${i}`}
                      label={t('pos.pricePer', { unit: it.unit })}
                      inputMode="decimal"
                      defaultValue={ksh(l.price)}
                      onBlur={(e) => {
                        const v = cents(e.target.value);
                        if (v >= 0)
                          setCart((c) =>
                            c.map((x, j) => (j === i ? { ...x, price: v, pack: true } : x)),
                          );
                      }}
                    />
                  </Row2>
                </div>
              );
            })}
            <div className="flex items-center justify-between border-t border-line pt-2">
              <span className="text-muted">{t('total')}</span>
              <span className="font-display text-2xl font-bold" data-testid="cart-total">
                {fmt(total)}
              </span>
            </div>
            <Seg
              name="pay"
              label={t('pos.payBy')}
              value={pay}
              options={payOpts}
              onChange={setPay}
            />
            {pay === 'cash' ? (
              <Row2>
                <In
                  id="tender"
                  label={t('pos.cashReceived')}
                  inputMode="decimal"
                  value={tender}
                  onChange={(e) => setTender(e.target.value)}
                />
                <p className="self-end text-lg font-bold" aria-live="polite">
                  {change == null
                    ? ''
                    : change >= 0
                      ? t('pos.change', { amount: fmt(change) })
                      : t('pos.shortBy', { amount: fmt(-change) })}
                </p>
              </Row2>
            ) : null}
            <In
              id="cn"
              label={t('pos.cuReceipt')}
              maxLength={40}
              value={cu}
              onChange={(e) => setCu(e.target.value)}
            />
            <NameIn
              id="cust"
              label={pay === 'credit' ? t('pos.customerCredit') : t('pos.customerWalkin')}
              placeholder={t('walkIn')}
              value={cust}
              names={names}
              onChange={(v) => {
                setCust(v);
                autoTier(v);
              }}
            />
            <Err>{err}</Err>
            <div className="flex flex-wrap gap-2">
              <Btn kind="primary" disabled={busy} onClick={() => void complete()}>
                {t('pos.complete')}
              </Btn>
              <Btn onClick={() => void hold()}>{t('pos.hold')}</Btn>
              <Btn kind="link" onClick={() => setCart([])}>
                {t('pos.clear')}
              </Btn>
            </div>
          </>
        )}
      </Box>
      <Box title={t('pos.recent')}>
        <TxList filter={(x) => x.type === 'sale'} limit={6} />
      </Box>
    </>
  );
}
