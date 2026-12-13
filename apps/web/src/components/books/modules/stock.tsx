'use client';
import { balanceOf, qf as qfmt, type Item, type VatClass } from '@duka/ledger';
import { useState } from 'react';
import { parseImport, type ImportResult } from '@/lib/files/import';
import { download } from '@/lib/files/pdf';
import { makeXlsx, rowsFromBuffer } from '@/lib/files/xlsx';
import { saveRecord, saveTx } from '@/lib/local/sync';
import { bizLine } from '../docs';
import {
  Box,
  Btn,
  Empty,
  Err,
  Fold,
  In,
  Line,
  Muted,
  Pill,
  Row2,
  Row3,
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
import { useBooks } from '../provider';
import { useSub } from '../route';
import { fromInc, newId, toInc, usePayOpts, useSaveTx, useWhOpts } from '../shared';

type Sub = 'items' | 'add' | 'move' | 'vans' | 'locations' | 'import';

function ProductCard({ i }: { i: Item }) {
  const b = useBooks();
  const t = useB();
  const toast = useToast();
  const edit = b.can('items.manage');
  const q = b.R.qty[i.id] ?? 0;
  const avg = b.R.avg[i.id] ?? 0;
  const pill =
    q < 0 ? (
      <Pill kind="out">{t('stock.check')}</Pill>
    ) : q <= 0 ? (
      <Pill kind="out">{t('stock.out')}</Pill>
    ) : q <= i.reorder ? (
      <Pill kind="low">{t('stock.reorder')}</Pill>
    ) : (
      <Pill kind="ok">OK</Pill>
    );
  const mg = i.sell > 0 ? Math.round(((i.sell - avg) / i.sell) * 100) : 0;
  const [name, setName] = useState(i.name);
  const [code, setCode] = useState(i.code ?? '');
  const [reorder, setReorder] = useState(qf(i.reorder));
  const [price, setPrice] = useState(ksh(fromInc(b, i, i.sell)));
  const [vat, setVat] = useState<VatClass>(i.vat ?? '');
  const [cat, setCat] = useState(i.cat ?? '');
  const [container, setContainer] = useState(!!i.container);
  const [tierP, setTierP] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      b.tiers.map((tr) => [
        tr.id,
        i.prices?.[tr.id] != null ? ksh(fromInc(b, i, i.prices[tr.id]!)) : '',
      ]),
    ),
  );
  const [pn, setPn] = useState('');
  const [pq, setPq] = useState('');
  const [pp, setPp] = useState('');
  const [err, setErr] = useState('');
  const save = (patch: Partial<Item>, msg: string) => {
    void saveRecord(b.orgId, 'item', { ...i, ...patch } as unknown as { id: string });
    toast(msg);
  };
  const pexc = b.book.settings.tax === 'vat' && b.book.settings.pexc;
  return (
    <details className="border-t border-line py-2 first:border-0" data-testid="product">
      <summary className="flex min-h-10 cursor-pointer list-none items-center justify-between gap-2">
        <span>
          {i.name} {i.raw ? <span className="text-xs text-muted">{t('stock.raw')}</span> : null}
        </span>
        {pill}
      </summary>
      <div className="mt-2 flex flex-col gap-3">
        <Muted>
          {i.code ? i.code + ' · ' : ''}
          {b.book.whs
            .map((w) => `${w.name} ${qf(b.R.stock[i.id]?.[w.id] ?? 0)}`)
            .join(' · ')} · {t('stock.total', { qty: qf(q), unit: i.unit })}
        </Muted>
        <Muted>
          {t('stock.costLine', {
            cost: fmt(avg),
            sell: fmt(i.sell),
            margin: mg,
            value: fmt(q * avg),
          })}
        </Muted>
        {edit ? (
          <>
            <Row2>
              <In
                id={`np-${i.id}`}
                label={
                  pexc
                    ? t('stock.newPriceExc', { unit: i.unit })
                    : t('stock.newPrice', { unit: i.unit })
                }
                inputMode="decimal"
                value={price}
                onChange={(e) => setPrice(e.target.value)}
              />
              <Btn
                className="self-end"
                onClick={() => {
                  const v = cents(price);
                  if (!(v >= 0)) return setErr(t('err.priceNeg'));
                  save({ sell: toInc(b, i, v) }, t('stock.priceUpdated'));
                }}
              >
                {t('stock.savePrice')}
              </Btn>
            </Row2>
            <Packs
              i={i}
              pn={pn}
              pq={pq}
              pp={pp}
              setPn={setPn}
              setPq={setPq}
              setPp={setPp}
              setErr={setErr}
              save={save}
            />
            <div className="flex flex-col gap-3 rounded-lg border border-dashed border-line p-3">
              <b className="text-sm">{t('stock.more')}</b>
              <Row3>
                <In
                  id={`pn-${i.id}`}
                  label={t('name')}
                  value={name}
                  maxLength={120}
                  onChange={(e) => setName(e.target.value)}
                />
                <In
                  id={`pk-${i.id}`}
                  label={t('code')}
                  value={code}
                  maxLength={30}
                  onChange={(e) => setCode(e.target.value)}
                />
                <In
                  id={`pr-${i.id}`}
                  label={t('stock.reorderAt', { unit: i.unit })}
                  inputMode="decimal"
                  value={reorder}
                  onChange={(e) => setReorder(e.target.value)}
                />
              </Row3>
              {b.book.settings.tax === 'vat' ? (
                <Sel
                  id={`pv-${i.id}`}
                  label={t('stock.vatClass')}
                  value={vat}
                  onChange={(e) => setVat(e.target.value as VatClass)}
                  options={[
                    ['', t('stock.vat.none')],
                    ['std', t('stock.vat.std', { rate: qfmt(b.book.settings.vatRate ?? 0) })],
                    ...(b.book.settings.vatRed
                      ? [
                          ['red', t('stock.vat.red', { rate: qfmt(b.book.settings.vatRed) })] as [
                            string,
                            string,
                          ],
                        ]
                      : []),
                    ['zero', t('stock.vat.zero')],
                    ['exempt', t('stock.vat.exempt')],
                  ]}
                />
              ) : null}
              {b.book.cats.length ? (
                <Sel
                  id={`ixc-${i.id}`}
                  label={t('stock.category')}
                  value={cat}
                  onChange={(e) => setCat(e.target.value)}
                  options={[
                    ['', t('stock.general')],
                    ...b.book.cats.map((c) => [c.id, c.name] as [string, string]),
                  ]}
                />
              ) : null}
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={container}
                  onChange={(e) => setContainer(e.target.checked)}
                  className="size-5"
                />
                {t('stock.returnable')}
              </label>
              {b.tiers.map((tr) => (
                <In
                  key={tr.id}
                  id={`ixt-${i.id}-${tr.id}`}
                  label={t('stock.tierPrice', { tier: tr.name })}
                  placeholder={t('stock.sameAsStandard')}
                  inputMode="decimal"
                  value={tierP[tr.id] ?? ''}
                  onChange={(e) => setTierP((p) => ({ ...p, [tr.id]: e.target.value }))}
                />
              ))}
              <Btn
                onClick={() => {
                  if (!name.trim()) return setErr(t('err.name'));
                  const r = num(reorder);
                  if (!(r >= 0)) return setErr(t('err.reorder'));
                  const prices: Record<string, number> = {};
                  for (const [k, v] of Object.entries(tierP))
                    if (v.trim() !== '' && cents(v) >= 0) prices[k] = toInc(b, i, cents(v));
                  setErr('');
                  save(
                    {
                      name: name.trim(),
                      code: code.trim(),
                      reorder: r,
                      vat,
                      cat,
                      container,
                      prices,
                    },
                    t('stock.detailsSaved'),
                  );
                }}
              >
                {t('stock.saveDetails')}
              </Btn>
            </div>
            <Err>{err}</Err>
          </>
        ) : null}
      </div>
    </details>
  );
}

function Packs({
  i,
  pn,
  pq,
  pp,
  setPn,
  setPq,
  setPp,
  setErr,
  save,
}: {
  i: Item;
  pn: string;
  pq: string;
  pp: string;
  setPn: (v: string) => void;
  setPq: (v: string) => void;
  setPp: (v: string) => void;
  setErr: (v: string) => void;
  save: (p: Partial<Item>, m: string) => void;
}) {
  const t = useB();
  return (
    <div className="flex flex-col gap-2">
      <b className="text-sm">{t('stock.packs')}</b>
      <Muted>{t('stock.packsHint', { unit: i.unit })}</Muted>
      {i.packs.map((p, k) => (
        <Line
          key={k}
          value={
            <Btn
              size="sm"
              kind="link"
              onClick={() => save({ packs: i.packs.filter((_, j) => j !== k) }, t('removed'))}
            >
              {t('remove')}
            </Btn>
          }
        >
          {p.name} = {qf(p.qty)} {i.unit} ·{' '}
          {p.price > 0 ? t('stock.sells', { price: fmt(p.price) }) : t('stock.buyOnly')}
        </Line>
      ))}
      <Row3>
        <In
          id={`pkn-${i.id}`}
          label={t('stock.packName')}
          placeholder={t('stock.packEg')}
          value={pn}
          onChange={(e) => setPn(e.target.value)}
        />
        <In
          id={`pkq-${i.id}`}
          label={t('stock.packSize', { unit: i.unit })}
          inputMode="decimal"
          value={pq}
          onChange={(e) => setPq(e.target.value)}
        />
        <In
          id={`pkp-${i.id}`}
          label={t('stock.sellsAt')}
          placeholder={t('optional')}
          inputMode="decimal"
          value={pp}
          onChange={(e) => setPp(e.target.value)}
        />
      </Row3>
      <Btn
        onClick={() => {
          const n = pn.trim(),
            q = num(pq),
            p = pp === '' ? 0 : cents(pp);
          if (!n || !(q > 0)) return setErr(t('err.pack'));
          if (!(p >= 0)) return setErr(t('err.priceNeg'));
          if (i.packs.some((x) => x.name.toLowerCase() === n.toLowerCase()))
            return setErr(t('err.packExists'));
          setErr('');
          save(
            { packs: [...i.packs, { name: n.slice(0, 40), qty: q, price: p }] },
            t('stock.packAdded'),
          );
          setPn('');
          setPq('');
          setPp('');
        }}
      >
        {t('stock.addPack')}
      </Btn>
    </div>
  );
}

function AddProduct() {
  const b = useBooks();
  const t = useB();
  const toast = useToast();
  const whOpts = useWhOpts();
  const [f, setF] = useState({
    name: '',
    unit: '',
    code: '',
    use: 'sell',
    sell: '',
    reorder: '',
    qty: '',
    cost: '',
    wh: b.book.whs[0]!.id,
  });
  const [err, setErr] = useState('');
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) =>
    setF((x) => ({ ...x, [k]: e.target.value }));
  const defReorder = b.org.settings?.reorder ?? 5;
  return (
    <Box title={t('stock.addProduct')}>
      <Row2>
        <In id="apn" label={t('name')} required value={f.name} onChange={set('name')} />
        <In id="apu" label={t('stock.unit')} required value={f.unit} onChange={set('unit')} />
      </Row2>
      <Row2>
        <In
          id="apk"
          label={t('stock.codeOptional')}
          maxLength={30}
          value={f.code}
          onChange={set('code')}
        />
        <Sel
          id="apt"
          label={t('stock.usedFor')}
          value={f.use}
          onChange={set('use')}
          options={[
            ['sell', t('stock.selling')],
            ['raw', t('stock.rawMaterial')],
          ]}
        />
      </Row2>
      <Row2>
        <In
          id="aps"
          label={t('stock.sellPrice')}
          inputMode="decimal"
          required
          value={f.sell}
          onChange={set('sell')}
        />
        <In
          id="apr"
          label={t('stock.reorderAtShort')}
          inputMode="decimal"
          placeholder={String(defReorder)}
          value={f.reorder}
          onChange={set('reorder')}
        />
      </Row2>
      <Row3>
        <In
          id="apq"
          label={t('stock.qtyNow')}
          inputMode="decimal"
          placeholder="0"
          value={f.qty}
          onChange={set('qty')}
        />
        <In
          id="apc"
          label={t('stock.costPerUnit')}
          inputMode="decimal"
          placeholder="0"
          value={f.cost}
          onChange={set('cost')}
        />
        <Sel id="apw" label={t('stock.where')} value={f.wh} onChange={set('wh')} options={whOpts} />
      </Row3>
      <Muted>{t('stock.addHint')}</Muted>
      <Err>{err}</Err>
      <Btn
        kind="primary"
        onClick={async () => {
          setErr('');
          const name = f.name.trim(),
            unit = f.unit.trim();
          if (!name || !unit) return setErr(t('err.nameUnit'));
          if (b.book.items.some((i) => i.name.toLowerCase() === name.toLowerCase()))
            return setErr(t('err.productExists'));
          const sell = cents(f.sell),
            qty = num(f.qty || '0'),
            cost = cents(f.cost || '0'),
            reorder = f.reorder === '' ? defReorder : num(f.reorder);
          if (!(sell >= 0) || f.sell.trim() === '') return setErr(t('err.sellPrice'));
          if (!(qty >= 0) || !(cost >= 0) || !(reorder >= 0)) return setErr(t('err.numbers'));
          if (qty > 0 && !b.can('stock.move')) return setErr(t('err.FORBIDDEN'));
          const id = newId();
          await saveRecord(b.orgId, 'item', {
            id,
            name,
            unit: unit.slice(0, 20),
            code: f.code.trim(),
            sell,
            reorder,
            packs: [],
            ...(f.use === 'raw' ? { raw: true } : {}),
          });
          if (qty > 0)
            await saveTx(b.orgId, b.today, {
              type: 'opening',
              wh: f.wh,
              lines: [{ item: id, qty, cost }],
            });
          setF((x) => ({
            ...x,
            name: '',
            unit: '',
            code: '',
            sell: '',
            reorder: '',
            qty: '',
            cost: '',
          }));
          toast(t('stock.added', { name }));
        }}
      >
        {t('stock.addProduct')}
      </Btn>
    </Box>
  );
}

function MoveStock() {
  const b = useBooks();
  const t = useB();
  const toast = useToast();
  const { save, busy } = useSaveTx();
  const whOpts = useWhOpts();
  const items = b.book.items.map((i) => [i.id, i.name] as [string, string]);
  const [tf, setTf] = useState({
    item: items[0]?.[0] ?? '',
    qty: '',
    from: whOpts[0]?.[0] ?? '',
    to: whOpts[1]?.[0] ?? whOpts[0]?.[0] ?? '',
  });
  const [wo, setWo] = useState({
    item: items[0]?.[0] ?? '',
    wh: whOpts[0]?.[0] ?? '',
    qty: '',
    reason: '',
  });
  const [e1, setE1] = useState('');
  const [e2, setE2] = useState('');
  if (!items.length)
    return (
      <Box>
        <Empty>{t('addProductsFirst')}</Empty>
      </Box>
    );
  if (!b.can('stock.move'))
    return (
      <Box>
        <Muted>{t('noPermission')}</Muted>
      </Box>
    );
  return (
    <>
      <Box title={t('stock.move')}>
        <Row2>
          <Sel
            id="tfi"
            label={t('product')}
            value={tf.item}
            options={items}
            onChange={(e) => setTf({ ...tf, item: e.target.value })}
          />
          <In
            id="tfq"
            label={t('qty')}
            inputMode="decimal"
            value={tf.qty}
            onChange={(e) => setTf({ ...tf, qty: e.target.value })}
          />
        </Row2>
        <Row2>
          <Sel
            id="tff"
            label={t('from')}
            value={tf.from}
            options={whOpts}
            onChange={(e) => setTf({ ...tf, from: e.target.value })}
          />
          <Sel
            id="tft"
            label={t('to')}
            value={tf.to}
            options={whOpts}
            onChange={(e) => setTf({ ...tf, to: e.target.value })}
          />
        </Row2>
        <Err>{e1}</Err>
        <Btn
          kind="primary"
          disabled={busy}
          onClick={async () => {
            const q = num(tf.qty);
            if (!(q > 0)) return setE1(t('err.qty'));
            const r = await save(b.today, {
              type: 'transfer',
              from: tf.from,
              to: tf.to,
              item: tf.item,
              qty: q,
            });
            if (!r.ok) return setE1(r.error);
            setE1('');
            setTf({ ...tf, qty: '' });
            toast(t('stock.moved'));
          }}
        >
          {t('stock.moveBtn')}
        </Btn>
      </Box>
      <Box title={t('stock.writeOff')}>
        <Row2>
          <Sel
            id="wi"
            label={t('product')}
            value={wo.item}
            options={items}
            onChange={(e) => setWo({ ...wo, item: e.target.value })}
          />
          <Sel
            id="ww"
            label={t('stock.where')}
            value={wo.wh}
            options={whOpts}
            onChange={(e) => setWo({ ...wo, wh: e.target.value })}
          />
        </Row2>
        <Row2>
          <In
            id="wq"
            label={t('qty')}
            inputMode="decimal"
            value={wo.qty}
            onChange={(e) => setWo({ ...wo, qty: e.target.value })}
          />
          <In
            id="wr"
            label={t('stock.reason')}
            placeholder={t('stock.reasonEg')}
            maxLength={80}
            value={wo.reason}
            onChange={(e) => setWo({ ...wo, reason: e.target.value })}
          />
        </Row2>
        <Err>{e2}</Err>
        <Btn
          kind="primary"
          disabled={busy}
          onClick={async () => {
            const q = num(wo.qty);
            if (!(q > 0)) return setE2(t('err.qty'));
            const r = await save(b.today, {
              type: 'adjust',
              item: wo.item,
              wh: wo.wh,
              qty: q,
              ...(wo.reason.trim() ? { reason: wo.reason.trim() } : {}),
            });
            if (!r.ok) return setE2(r.error);
            setE2('');
            setWo({ ...wo, qty: '', reason: '' });
            toast(t('stock.writtenOff'));
          }}
        >
          {t('stock.writeOffBtn')}
        </Btn>
      </Box>
    </>
  );
}

function Vans() {
  const b = useBooks();
  const t = useB();
  const toast = useToast();
  const { save, busy } = useSaveTx();
  const payOpts = usePayOpts();
  const vans = b.book.whs.filter((w) => w.van);
  const others = b.book.whs.filter((w) => !w.van);
  const items = b.book.items.filter((i) => !i.raw);
  const [vn, setVn] = useState('');
  const [vr, setVr] = useState('');
  const [load, setLoad] = useState<{ item: string; qty: number }[]>([]);
  const [lf, setLf] = useState(others[0]?.id ?? '');
  const [lt, setLt] = useState(vans[0]?.id ?? '');
  const [li, setLi] = useState(items[0]?.id ?? '');
  const [lq, setLq] = useState('');
  const [cv, setCv] = useState(vans[0]?.id ?? '');
  const [cto, setCto] = useState(others[0]?.id ?? '');
  const [counts, setCounts] = useState<Record<string, string>>({});
  const [sa, setSa] = useState('');
  const [sn, setSn] = useState('');
  const [sm, setSm] = useState('cash');
  const [err, setErr] = useState('');
  const owed = balanceOf(b.R, '1150');
  const v0 = vans.find((w) => w.id === cv) ?? vans[0];
  const onVan = v0 ? b.book.items.filter((i) => (b.R.stock[i.id]?.[v0.id] ?? 0) > 1e-4) : [];
  return (
    <>
      <Box title={t('vans.title')}>
        <Muted>{t('vans.intro')}</Muted>
        {!vans.length ? <Empty>{t('vans.none')}</Empty> : null}
        <div>
          {vans.map((v) => {
            let n = 0,
              val = 0;
            for (const i of b.book.items) {
              const q = b.R.stock[i.id]?.[v.id] ?? 0;
              if (q > 1e-4) {
                n++;
                val += q * (b.R.avg[i.id] ?? 0);
              }
            }
            return (
              <Line
                key={v.id}
                value={
                  <span className="text-xs text-muted">
                    {t('vans.onBoard', { n, value: fmt(val) })}
                  </span>
                }
              >
                {v.name}
                {v.rep ? ' · ' + v.rep : ''}
              </Line>
            );
          })}
        </div>
      </Box>
      {b.can('locations.manage') ? (
        <Fold title={t('vans.add')}>
          <In
            id="vnn"
            label={t('vans.name')}
            maxLength={30}
            value={vn}
            onChange={(e) => setVn(e.target.value)}
          />
          {b.reps.length ? (
            <Sel
              id="vnr"
              label={t('salesman')}
              value={vr}
              options={[
                ['', t('notSet')],
                ...b.reps.map((r) => [r.name, r.name] as [string, string]),
              ]}
              onChange={(e) => setVr(e.target.value)}
            />
          ) : (
            <Muted>{t('vans.addSalesmen')}</Muted>
          )}
          <Btn
            kind="primary"
            onClick={() => {
              if (!vn.trim()) return setErr(t('err.name'));
              void saveRecord(b.orgId, 'warehouse', {
                id: newId(),
                name: vn.trim().slice(0, 30),
                van: true,
                ...(vr ? { rep: vr } : {}),
              });
              setVn('');
              toast(t('vans.added'));
            }}
          >
            {t('vans.add')}
          </Btn>
        </Fold>
      ) : null}
      {vans.length && others.length && b.can('stock.move') ? (
        <>
          <Fold title={t('vans.load')} open={load.length > 0}>
            <Row2>
              <Sel
                id="vlf"
                label={t('from')}
                value={lf}
                options={others.map((w) => [w.id, w.name])}
                onChange={(e) => setLf(e.target.value)}
              />
              <Sel
                id="vlt"
                label={t('vans.into')}
                value={lt}
                options={vans.map((w) => [w.id, w.name])}
                onChange={(e) => setLt(e.target.value)}
              />
            </Row2>
            {load.map((l, i) => (
              <Line
                key={i}
                value={
                  <Btn
                    size="sm"
                    kind="danger"
                    onClick={() => setLoad((x) => x.filter((_, j) => j !== i))}
                  >
                    {t('remove')}
                  </Btn>
                }
              >
                {b.book.items.find((x) => x.id === l.item)?.name} × {qf(l.qty)}
              </Line>
            ))}
            <Row2>
              <Sel
                id="vli"
                label={t('product')}
                value={li}
                options={items.map((i) => [i.id, i.name])}
                onChange={(e) => setLi(e.target.value)}
              />
              <In
                id="vlq"
                label={t('qty')}
                inputMode="decimal"
                value={lq}
                onChange={(e) => setLq(e.target.value)}
              />
            </Row2>
            <Btn
              onClick={() => {
                const q = num(lq);
                if (!(q > 0)) return setErr(t('err.qty'));
                const have = b.R.stock[li]?.[lf] ?? 0;
                const already = load.filter((l) => l.item === li).reduce((a, l) => a + l.qty, 0);
                if (q + already > have + 1e-9)
                  return setErr(
                    t('err.NO_STOCK', {
                      item: b.book.items.find((x) => x.id === li)?.name ?? '',
                      have: qf(have),
                      wh: others.find((w) => w.id === lf)?.name ?? '',
                    }),
                  );
                setErr('');
                setLoad((x) => [...x, { item: li, qty: q }]);
                setLq('');
              }}
            >
              {t('vans.addToLoad')}
            </Btn>
            <Btn
              kind="primary"
              disabled={busy}
              onClick={async () => {
                if (!load.length) return setErr(t('err.addLine'));
                const v = vans.find((w) => w.id === lt);
                const r = await save(b.today, {
                  type: 'transfer',
                  from: lf,
                  to: lt,
                  lines: load,
                  ...(v?.rep ? { rep: v.rep } : {}),
                });
                if (!r.ok) return setErr(r.error);
                setLoad([]);
                toast(t('vans.loaded'));
              }}
            >
              {t('vans.loadBtn')}
            </Btn>
          </Fold>
          <Fold title={t('vans.close')}>
            <Sel
              id="vcv"
              label={t('vans.van')}
              value={v0?.id ?? ''}
              options={vans.map((w) => [w.id, w.name])}
              onChange={(e) => setCv(e.target.value)}
            />
            {!onVan.length ? <Muted>{t('vans.empty')}</Muted> : null}
            {onVan.map((i) => {
              const q = b.R.stock[i.id]?.[v0!.id] ?? 0;
              return (
                <Row2 key={i.id}>
                  <span>
                    <b>{i.name}</b>
                    <span className="block text-xs text-muted">
                      {t('vans.shouldHave', { qty: qf(q), unit: i.unit })}
                    </span>
                  </span>
                  <input
                    aria-label={t('vans.counted', { item: i.name })}
                    inputMode="decimal"
                    value={counts[i.id] ?? qf(q)}
                    onChange={(e) => setCounts((c) => ({ ...c, [i.id]: e.target.value }))}
                    className="min-h-11 rounded-lg border border-line bg-surface px-3"
                  />
                </Row2>
              );
            })}
            {onVan.length ? (
              <>
                <Sel
                  id="vcto"
                  label={t('vans.returnedTo')}
                  value={cto}
                  options={others.map((w) => [w.id, w.name])}
                  onChange={(e) => setCto(e.target.value)}
                />
                <Btn
                  kind="primary"
                  disabled={busy}
                  onClick={async () => {
                    const lines = onVan.map((i) => ({
                      item: i.id,
                      counted:
                        Math.round(
                          num(counts[i.id] ?? String(b.R.stock[i.id]?.[v0!.id] ?? 0)) * 100,
                        ) / 100,
                    }));
                    if (lines.some((l) => !(l.counted >= 0))) return setErr(t('err.countNeg'));
                    const r = await save(b.today, {
                      type: 'vanclose',
                      van: v0!.id,
                      to: cto,
                      lines,
                      ...(v0!.rep ? { rep: v0!.rep } : {}),
                    });
                    if (!r.ok) return setErr(r.error);
                    setCounts({});
                    toast(t('vans.closed'));
                  }}
                >
                  {t('vans.closeBtn')}
                </Btn>
              </>
            ) : null}
          </Fold>
          <Fold title={t('vans.shortages', { amount: fmt(owed) })} open={Math.abs(owed) >= 50}>
            <Muted>{t('vans.shortHint')}</Muted>
            <In
              id="vsa"
              label={t('amount')}
              inputMode="decimal"
              value={sa}
              onChange={(e) => setSa(e.target.value)}
            />
            <In
              id="vsn"
              label={t('vans.salesmanOrNote')}
              maxLength={60}
              value={sn}
              onChange={(e) => setSn(e.target.value)}
            />
            <Seg
              name="vsm"
              label={t('vans.settledBy')}
              value={sm}
              onChange={setSm}
              options={[...payOpts, ['wo', t('vans.writeOff')]]}
            />
            <Btn
              kind="primary"
              disabled={busy || !b.can('journal.create')}
              onClick={async () => {
                const a = cents(sa);
                if (!(a > 0)) return setErr(t('err.amount'));
                if (a > owed + 0.5) return setErr(t('err.NOT_OWED', { owed: fmt(owed) }));
                const memo = (
                  (sm === 'wo' ? t('vans.writtenOffMemo') : t('vans.recoveredMemo')) +
                  (sn.trim() ? ': ' + sn.trim() : '')
                ).slice(0, 140);
                const acc = sm === 'wo' ? '6095' : b.chart.payAcc[sm]!;
                const r = await save(b.today, {
                  type: 'journal',
                  memo,
                  lines: [
                    { acc, dr: a, cr: 0 },
                    { acc: '1150', dr: 0, cr: a },
                  ],
                });
                if (!r.ok) return setErr(r.error);
                setSa('');
                setSn('');
                toast(t('saved'));
              }}
            >
              {t('save')}
            </Btn>
          </Fold>
        </>
      ) : null}
      <Err>{err}</Err>
    </>
  );
}

function Locations() {
  const b = useBooks();
  const t = useB();
  const toast = useToast();
  const [nw, setNw] = useState('');
  const [names, setNames] = useState<Record<string, string>>({});
  const [err, setErr] = useState('');
  const edit = b.can('locations.manage');
  return (
    <>
      <Box title={t('loc.title')}>
        <Muted>{t('loc.intro')}</Muted>
        {b.book.whs.map((w) => (
          <Row2 key={w.id}>
            <In
              id={`ln-${w.id}`}
              label={t('name')}
              disabled={!edit}
              value={names[w.id] ?? w.name}
              onChange={(e) => setNames((n) => ({ ...n, [w.id]: e.target.value }))}
            />
            {edit ? (
              <Btn
                className="self-end"
                onClick={() => {
                  const n = (names[w.id] ?? w.name).trim();
                  if (!n) return setErr(t('err.name'));
                  void saveRecord(b.orgId, 'warehouse', { ...w, name: n.slice(0, 40) });
                  toast(t('saved'));
                }}
              >
                {t('save')}
              </Btn>
            ) : null}
          </Row2>
        ))}
        <Err>{err}</Err>
      </Box>
      {edit ? (
        <Box title={t('loc.add')}>
          <In
            id="nw"
            label={t('name')}
            placeholder={t('loc.eg')}
            value={nw}
            onChange={(e) => setNw(e.target.value)}
          />
          <Btn
            kind="primary"
            onClick={() => {
              const n = nw.trim();
              if (!n) return setErr(t('err.name'));
              void saveRecord(b.orgId, 'warehouse', { id: newId(), name: n.slice(0, 40) });
              setNw('');
              toast(t('loc.added'));
            }}
          >
            {t('loc.addBtn')}
          </Btn>
        </Box>
      ) : null}
    </>
  );
}

function Import() {
  const b = useBooks();
  const t = useB();
  const toast = useToast();
  const whOpts = useWhOpts();
  const [wh, setWh] = useState(b.book.whs[0]!.id);
  const [file, setFile] = useState('');
  const [res, setRes] = useState<ImportResult | null>(null);
  const [rows, setRows] = useState<string[][] | null>(null);
  const [busy, setBusy] = useState(false);
  if (!b.can('items.manage'))
    return (
      <Box>
        <Muted>{t('noPermission')}</Muted>
      </Box>
    );
  const ok = res && 'rows' in res ? res : null;
  return (
    <Box title={t('imp.title')}>
      <Muted>{t('imp.intro')}</Muted>
      <Muted>{t('imp.intro2')}</Muted>
      <Btn
        onClick={() => {
          const bytes = makeXlsx([
            {
              name: 'Products',
              title: t('imp.templateTitle'),
              sub: t('imp.templateSub'),
              extra: bizLine(b),
              cols: [
                { t: 'Code', a: 'l' },
                { t: 'Name', a: 'l' },
                { t: 'Unit', a: 'l' },
                { t: 'Buying price' },
                { t: 'Selling price' },
                { t: 'Opening qty' },
                { t: 'Reorder at' },
                { t: 'Pack name', a: 'l' },
                { t: 'Pack size' },
                { t: 'Pack price' },
              ],
              rows: [
                {
                  c: [
                    'EX001',
                    'EXAMPLE Unga (delete me)',
                    'kg',
                    '120',
                    '140',
                    '50',
                    '10',
                    '2kg packet',
                    '2',
                    '270',
                  ],
                },
                {
                  c: [
                    'EX002',
                    'EXAMPLE Cooking oil 100ml (delete me)',
                    '100ml',
                    '28',
                    '35',
                    '100',
                    '20',
                    '1 litre bottle',
                    '10',
                    '340',
                  ],
                },
                {
                  c: [
                    'EX003',
                    'EXAMPLE Bar soap (delete me)',
                    'pc',
                    '45',
                    '60',
                    '24',
                    '6',
                    '',
                    '',
                    '',
                  ],
                },
              ],
            },
          ]);
          download(
            'DukaBooks_product_import_template.xlsx',
            bytes,
            'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          );
        }}
      >
        {t('imp.template')}
      </Btn>
      <Sel
        id="imw"
        label={t('imp.stockTo')}
        value={wh}
        options={whOpts}
        onChange={(e) => setWh(e.target.value)}
      />
      <div className="flex flex-col gap-1">
        <label htmlFor="impfile" className="text-sm font-semibold">
          {t('imp.choose')}
        </label>
        <input
          id="impfile"
          type="file"
          accept=".xlsx,.csv,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
          onChange={async (e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (!f) return;
            setFile(f.name);
            try {
              const r = await rowsFromBuffer(await f.arrayBuffer());
              setRows(r);
              setRes(parseImport(r, b.book.items));
            } catch (x) {
              setRows(null);
              setRes(null);
              toast((x as Error).message === 'xls' ? t('imp.xls') : t('imp.unreadable'));
            }
          }}
        />
      </div>
      {res && 'error' in res ? <Err>{t(`imp.${res.error}`)}</Err> : null}
      {ok ? (
        <>
          <p role="status" className="rounded-lg bg-soft p-3 text-sm">
            <b>{file}:</b> {t('imp.summary', { n: ok.nNew, u: ok.nUpd, e: ok.nErr })}
            {ok.value > 0 ? ' ' + t('imp.value', { value: fmt(ok.value) }) : ''}
          </p>
          <div>
            {ok.rows.slice(0, 40).map((r) => (
              <Line
                key={r.line}
                value={
                  r.status === 'error' ? (
                    <Pill kind="out">{t('imp.skipped')}</Pill>
                  ) : r.status === 'update' ? (
                    <Pill kind="low">{t('imp.update')}</Pill>
                  ) : (
                    <Pill kind="ok">{t('imp.new')}</Pill>
                  )
                }
              >
                {r.name || '—'}
                {r.problem ? (
                  <span className="block text-xs text-muted">
                    {t('imp.row', { n: r.line })}: {t(`imp.p.${r.problem}`)}
                  </span>
                ) : null}
              </Line>
            ))}
          </div>
          {ok.rows.length > 40 ? <Muted>{t('imp.more', { n: ok.rows.length - 40 })}</Muted> : null}
          <Row2>
            <Btn
              kind="primary"
              disabled={busy || !(ok.nNew + ok.nUpd)}
              onClick={async () => {
                if (!rows) return;
                setBusy(true);
                try {
                  const r = parseImport(rows, b.book.items);
                  if (!('rows' in r)) return;
                  const lines: { item: string; qty: number; cost: number }[] = [];
                  let n = 0;
                  const defReorder = b.org.settings?.reorder ?? 5;
                  for (const e of r.rows) {
                    if (e.status === 'error') continue;
                    if (e.status === 'update') {
                      const it = b.book.items.find((i) => i.id === e.existing);
                      if (!it) continue;
                      const packs =
                        e.pack &&
                        !it.packs.some((p) => p.name.toLowerCase() === e.pack!.name.toLowerCase())
                          ? [...it.packs, e.pack]
                          : it.packs;
                      await saveRecord(b.orgId, 'item', {
                        ...it,
                        sell: e.sell!,
                        ...(e.code ? { code: e.code } : {}),
                        ...(e.reorder != null ? { reorder: e.reorder } : {}),
                        ...(e.vat ? { vat: e.vat } : {}),
                        packs,
                      } as unknown as { id: string });
                    } else {
                      const id = newId();
                      await saveRecord(b.orgId, 'item', {
                        id,
                        name: e.name.slice(0, 120),
                        code: e.code ?? '',
                        unit: (e.unit ?? 'pc').slice(0, 20),
                        sell: e.sell!,
                        reorder: e.reorder ?? defReorder,
                        packs: e.pack ? [e.pack] : [],
                        vat: e.vat ?? '',
                      });
                      if ((e.qty ?? 0) > 0) lines.push({ item: id, qty: e.qty!, cost: e.buy! });
                    }
                    n++;
                  }
                  if (lines.length && b.can('stock.move'))
                    await saveTx(b.orgId, b.today, { type: 'opening', wh, lines });
                  setRes(null);
                  setRows(null);
                  toast(t('imp.done', { n }));
                } finally {
                  setBusy(false);
                }
              }}
            >
              {t('imp.go', { n: ok.nNew + ok.nUpd })}
            </Btn>
            <Btn
              onClick={() => {
                setRes(null);
                setRows(null);
              }}
            >
              {t('cancel')}
            </Btn>
          </Row2>
        </>
      ) : null}
    </Box>
  );
}

export function Stock() {
  const b = useBooks();
  const t = useB();
  const [sub, setSub] = useSub<Sub>('items');
  let val = 0,
    low = 0;
  for (const i of b.book.items) {
    val += (b.R.qty[i.id] ?? 0) * (b.R.avg[i.id] ?? 0);
    if ((b.R.qty[i.id] ?? 0) <= i.reorder) low++;
  }
  const sorted = b.book.items
    .slice()
    .sort(
      (a, c) =>
        ((b.R.qty[a.id] ?? 0) <= a.reorder ? 0 : 1) - ((b.R.qty[c.id] ?? 0) <= c.reorder ? 0 : 1) ||
        a.name.localeCompare(c.name),
    );
  const tabs: [Sub, string][] = [
    ['items', t('stock.tabItems')],
    ...(b.can('items.manage') ? [['add', t('stock.tabAdd')] as [Sub, string]] : []),
    ...(b.can('stock.move') ? [['move', t('stock.tabMove')] as [Sub, string]] : []),
    ['vans', t('stock.tabVans')],
    ['locations', t('stock.tabLocations')],
    ...(b.can('items.manage') ? [['import', t('stock.tabImport')] as [Sub, string]] : []),
  ];
  return (
    <>
      <h1 className="font-display text-2xl font-bold">{t('nav.stock')}</h1>
      <Stats>
        <Stat k={t('home.stock')} v={fmt(val)} />
        <Stat k={t('stock.toReorder')} v={t('countItems', { n: low })} warn={low > 0} />
      </Stats>
      <Seg name="stsub" value={sub} onChange={setSub} options={tabs} />
      {sub === 'items' ? (
        <Box>
          {!sorted.length ? <Empty>{t('stock.none')}</Empty> : null}
          <div>
            {sorted.map((i) => (
              <ProductCard key={i.id + (b.versions.get('item:' + i.id) ?? 0)} i={i} />
            ))}
          </div>
        </Box>
      ) : null}
      {sub === 'add' ? <AddProduct /> : null}
      {sub === 'move' ? <MoveStock /> : null}
      {sub === 'vans' ? <Vans /> : null}
      {sub === 'locations' ? <Locations /> : null}
      {sub === 'import' ? <Import /> : null}
    </>
  );
}
