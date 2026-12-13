'use client';
import { useMemo, useState } from 'react';
import {
  Box,
  Btn,
  Empty,
  Err,
  In,
  Line,
  Row2,
  Seg,
  Sel,
  Stat,
  Stats,
  cents,
  fmt,
  num,
  qf,
  useB,
  useToast,
} from '../kit';
import { useBooks } from '../provider';
import { NameIn, TxList, supplierNames, usePayOpts, useSaveTx, useWhOpts } from '../shared';

type PLine = { item: string; qty: number; cost: number; disp?: string };

/** Record a purchase: goods in at cost, paid now or owed to the supplier (prototype Money, Buy stock). */
function PurchaseForm() {
  const b = useBooks();
  const t = useB();
  const toast = useToast();
  const { save, busy } = useSaveTx();
  const whOpts = useWhOpts();
  const payOpts = usePayOpts(t('purch.weOwe'));
  const sups = useMemo(() => supplierNames(b), [b]);
  const [sup, setSup] = useState('');
  const [wh, setWh] = useState(b.book.whs[0]!.id);
  const [vref, setVref] = useState('');
  const [vcu, setVcu] = useState('');
  const [pay, setPay] = useState('cash');
  const [item, setItem] = useState(b.book.items[0]?.id ?? '');
  const [unit, setUnit] = useState('b');
  const [qty, setQty] = useState('');
  const [cost, setCost] = useState('');
  const [lines, setLines] = useState<PLine[]>([]);
  const [err, setErr] = useState('');
  if (!b.book.items.length)
    return (
      <Box>
        <Empty>{t('addProductsFirst')}</Empty>
      </Box>
    );
  const it = b.book.items.find((i) => i.id === item) ?? b.book.items[0]!;
  const unitOpts: [string, string][] = [
    ['b', it.unit],
    ...it.packs.map((p, k): [string, string] => ['p' + k, `${p.name} (${qf(p.qty)} ${it.unit})`]),
  ];
  const total = lines.reduce((a, l) => a + l.qty * l.cost, 0);
  return (
    <Box title={t('purch.record')}>
      <Row2>
        <NameIn id="psup" label={t('supplier')} value={sup} names={sups} onChange={setSup} />
        <Sel
          id="pwh"
          label={t('purch.goodsTo')}
          value={wh}
          options={whOpts}
          onChange={(e) => setWh(e.target.value)}
        />
      </Row2>
      <Row2>
        <In
          id="pvr"
          label={t('purch.invNo')}
          maxLength={40}
          value={vref}
          onChange={(e) => setVref(e.target.value)}
        />
        <In
          id="pvc"
          label={b.org.settings?.cuBill ? t('purch.cuRequired') : t('purch.cuOptional')}
          maxLength={40}
          value={vcu}
          onChange={(e) => setVcu(e.target.value)}
        />
      </Row2>
      <Seg name="ppay" label={t('purch.howPaid')} value={pay} options={payOpts} onChange={setPay} />
      <Row2>
        <Sel
          id="pit"
          label={t('product')}
          value={it.id}
          options={b.book.items.map((i) => [i.id, i.name])}
          onChange={(e) => {
            setItem(e.target.value);
            setUnit('b');
          }}
        />
        <Sel
          id="pun"
          label={t('purch.buyingUnit')}
          value={unit}
          options={unitOpts}
          onChange={(e) => setUnit(e.target.value)}
        />
      </Row2>
      <Row2>
        <In
          id="pqt"
          label={t('purch.qtyOfUnit')}
          inputMode="decimal"
          value={qty}
          onChange={(e) => setQty(e.target.value)}
        />
        <In
          id="pco"
          label={t('purch.costPerUnit')}
          inputMode="decimal"
          value={cost}
          onChange={(e) => setCost(e.target.value)}
        />
      </Row2>
      <Btn
        onClick={() => {
          const q = num(qty),
            c = cents(cost);
          if (!(q > 0)) return setErr(t('err.qty'));
          if (!(c >= 0)) return setErr(t('err.costNeg'));
          setErr('');
          const pk = unit === 'b' ? null : it.packs[Number(unit.slice(1))];
          const l: PLine = pk
            ? { item: it.id, qty: q * pk.qty, cost: c / pk.qty, disp: `${qf(q)} × ${pk.name}` }
            : { item: it.id, qty: q, cost: c };
          setLines((x) => [...x, l]);
          setQty('');
          setCost('');
        }}
      >
        {t('purch.addLine')}
      </Btn>
      {lines.length ? (
        <div>
          {lines.map((l, i) => {
            const li = b.book.items.find((x) => x.id === l.item)!;
            return (
              <Line
                key={i}
                value={
                  <span className="flex items-center gap-2">
                    {fmt(l.qty * l.cost)}
                    <Btn
                      size="sm"
                      kind="link"
                      onClick={() => setLines((x) => x.filter((_, j) => j !== i))}
                    >
                      {t('remove')}
                    </Btn>
                  </span>
                }
              >
                {li.name} × {qf(l.qty)} {li.unit} @ {fmt(l.cost)} {l.disp ? `(${l.disp})` : ''}
              </Line>
            );
          })}
          <Line total value={fmt(total)}>
            {t('total')}
          </Line>
        </div>
      ) : null}
      <Err>{err}</Err>
      <Btn
        kind="primary"
        disabled={busy}
        onClick={async () => {
          setErr('');
          const s = sup.trim();
          if (!s) return setErr(t('err.supplier'));
          if (!lines.length) return setErr(t('err.addLine'));
          if (b.org.settings?.cuBill && !vcu.trim()) return setErr(t('err.cuBillRequired'));
          const r = await save(b.today, {
            type: 'purchase',
            wh,
            supplier: s,
            pay,
            lines: lines.map(({ item, qty, cost }) => ({ item, qty, cost })),
            ...(vref.trim() ? { vref: vref.trim() } : {}),
            ...(vcu.trim() ? { vcu: vcu.trim() } : {}),
          });
          if (!r.ok) return setErr(r.error);
          setLines([]);
          setVref('');
          setVcu('');
          toast(t('purch.saved'));
        }}
      >
        {t('purch.save')}
      </Btn>
    </Box>
  );
}

/** Money owed to suppliers and paying them (prototype Money, Creditors). */
export function Creditors() {
  const b = useBooks();
  const t = useB();
  const toast = useToast();
  const { save, busy } = useSaveTx();
  const payOpts = usePayOpts();
  const names = Object.keys(b.R.cred)
    .filter((k) => b.R.cred[k]! >= 1)
    .sort((a, c) => b.R.cred[c]! - b.R.cred[a]!);
  const tot = names.reduce((a, k) => a + b.R.cred[k]!, 0);
  const [who, setWho] = useState('');
  const [amount, setAmount] = useState('');
  const [pay, setPay] = useState('cash');
  const [err, setErr] = useState('');
  const cur = names.includes(who) ? who : (names[0] ?? '');
  return (
    <>
      <Stats>
        <Stat k={t('purch.youOwe')} v={fmt(tot)} />
      </Stats>
      <Box>
        {!names.length ? <Empty>{t('purch.oweNone')}</Empty> : null}
        <div>
          {names.map((k) => (
            <Line key={k} value={<b>{fmt(b.R.cred[k]!)}</b>}>
              {k}
            </Line>
          ))}
        </div>
      </Box>
      {names.length && b.can('payments.create') ? (
        <Box title={t('purch.paySupplier')}>
          <Sel
            id="spcu"
            label={t('supplier')}
            value={cur}
            options={names.map((k) => [k, `${k} (${fmt(b.R.cred[k]!)})`])}
            onChange={(e) => setWho(e.target.value)}
          />
          <Row2>
            <In
              id="spam"
              label={t('amount')}
              inputMode="decimal"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
            />
            <Seg name="spmt" label={t('paidBy')} value={pay} options={payOpts} onChange={setPay} />
          </Row2>
          <Err>{err}</Err>
          <Btn
            kind="primary"
            disabled={busy}
            onClick={async () => {
              setErr('');
              const a = cents(amount);
              if (!(a > 0)) return setErr(t('err.amount'));
              const owed = b.R.cred[cur] ?? 0;
              if (a > owed + 0.5) return setErr(t('err.NOT_OWED', { owed: fmt(owed) }));
              const r = await save(b.today, { type: 'supplierpay', supplier: cur, amount: a, pay });
              if (!r.ok) return setErr(r.error);
              setAmount('');
              toast(t('saved'));
            }}
          >
            {t('sales.savePayment')}
          </Btn>
        </Box>
      ) : null}
    </>
  );
}

export function Purchases() {
  const b = useBooks();
  const t = useB();
  return (
    <>
      <h1 className="font-display text-2xl font-bold">{t('nav.purchases')}</h1>
      {b.can('purchases.create') ? <PurchaseForm /> : null}
      <Creditors />
      <Box title={t('purch.recent')}>
        <TxList filter={(x) => x.type === 'purchase' || x.type === 'supplierpay'} limit={20} />
      </Box>
    </>
  );
}
