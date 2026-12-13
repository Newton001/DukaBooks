'use client';
import type { Bom } from '@duka/ledger';
import { useState } from 'react';
import { saveRecord } from '@/lib/local/sync';
import {
  Box,
  Btn,
  ConfirmBtn,
  Empty,
  Err,
  Fold,
  In,
  Line,
  Muted,
  Row2,
  Row3,
  Sel,
  cents,
  fmt,
  num,
  qf,
  useB,
  useToast,
} from '../kit';
import { useBooks, type Books } from '../provider';
import { TxList, newId, useSaveTx, useWhOpts } from '../shared';

const bomCost = (b: Books, x: Bom) =>
  x.comps.reduce((a, c) => a + c.qty * (b.R.avg[c.item] ?? 0), 0) + x.labour + x.overhead;

/** Recipes (bills of materials) and production runs (prototype viewMake). */
export function Make() {
  const b = useBooks();
  const t = useB();
  const toast = useToast();
  const { save, busy } = useSaveTx();
  const whOpts = useWhOpts();
  const itemOpts = b.book.items.map((i) => [i.id, i.name] as [string, string]);
  const can = b.can('production.create');
  const [mkb, setMkb] = useState('');
  const [mkn, setMkn] = useState('1');
  const [mkw, setMkw] = useState(b.book.whs[0]!.id);
  const [mko, setMko] = useState('');
  const [mkl, setMkl] = useState('');
  const [mkh, setMkh] = useState('');
  const [err, setErr] = useState('');
  const [nb, setNb] = useState({
    out: itemOpts[0]?.[0] ?? '',
    qty: '',
    mat: itemOpts[0]?.[0] ?? '',
    mq: '',
    labour: '',
    overhead: '',
  });
  const [comps, setComps] = useState<{ item: string; qty: number }[]>([]);
  const [bErr, setBErr] = useState('');
  const item = (id: string) => b.book.items.find((i) => i.id === id);
  const bm = b.boms.find((x) => x.id === mkb) ?? b.boms[0];
  const n = num(mkn) || 1;
  return (
    <>
      <h1 className="font-display text-2xl font-bold">{t('nav.make')}</h1>
      <Box title={t('make.recipes')}>
        {!b.boms.length ? <Empty>{t('make.none')}</Empty> : null}
        {b.boms.map((x) => {
          const o = item(x.out);
          return (
            <details key={x.id} className="border-t border-line py-2 first:border-0">
              <summary className="flex min-h-10 cursor-pointer list-none items-center justify-between gap-2">
                <span>
                  {o?.name ?? '?'}{' '}
                  <span className="text-xs text-muted">
                    {t('make.perBatch', { n: qf(x.outQty) })}
                  </span>
                </span>
                <b>{t('make.each', { cost: fmt(bomCost(b, x) / x.outQty) })}</b>
              </summary>
              <div className="mt-2">
                {x.comps.map((c, i) => (
                  <Line key={i} value={`${qf(c.qty)} ${item(c.item)?.unit ?? ''}`}>
                    {item(c.item)?.name ?? '?'}
                  </Line>
                ))}
                <Line value={fmt(x.labour + x.overhead)}>{t('make.labourOverhead')}</Line>
                <Muted>{t('make.costHint')}</Muted>
                {can ? (
                  <ConfirmBtn
                    again={t('tapAgain')}
                    onConfirm={() => void saveRecord(b.orgId, 'bom', x, { deleted: true })}
                  >
                    {t('make.deleteRecipe')}
                  </ConfirmBtn>
                ) : null}
              </div>
            </details>
          );
        })}
      </Box>
      {bm && can ? (
        <Box title={t('make.record')}>
          <Sel
            id="mkb"
            label={t('make.recipe')}
            value={bm.id}
            onChange={(e) => setMkb(e.target.value)}
            options={b.boms.map((x) => [x.id, item(x.out)?.name ?? '?'])}
          />
          <Row2>
            <In
              id="mkn"
              label={t('make.batches')}
              inputMode="decimal"
              value={mkn}
              onChange={(e) => setMkn(e.target.value)}
            />
            <Sel
              id="mkw"
              label={t('location')}
              value={mkw}
              onChange={(e) => setMkw(e.target.value)}
              options={whOpts}
            />
          </Row2>
          <div>
            {bm.comps.map((c, i) => {
              const need = c.qty * n,
                have = b.R.stock[c.item]?.[mkw] ?? 0;
              return (
                <Line
                  key={i}
                  value={
                    <span className={need > have + 1e-9 ? 'text-bad' : ''}>
                      {qf(need)} {item(c.item)?.unit}{' '}
                      <span className="text-xs text-muted">
                        ({t('make.have', { qty: qf(have) })})
                      </span>
                    </span>
                  }
                >
                  {item(c.item)?.name}
                </Line>
              );
            })}
          </div>
          <Row3>
            <In
              id="mko"
              label={t('make.goodOutput')}
              inputMode="decimal"
              placeholder={qf(bm.outQty * n)}
              value={mko}
              onChange={(e) => setMko(e.target.value)}
            />
            <In
              id="mkl"
              label={t('make.labour')}
              inputMode="decimal"
              placeholder={qf((bm.labour * n) / 100)}
              value={mkl}
              onChange={(e) => setMkl(e.target.value)}
            />
            <In
              id="mkh"
              label={t('make.overhead')}
              inputMode="decimal"
              placeholder={qf((bm.overhead * n) / 100)}
              value={mkh}
              onChange={(e) => setMkh(e.target.value)}
            />
          </Row3>
          <Muted>{t('make.scrapHint')}</Muted>
          <Err>{err}</Err>
          <Btn
            kind="primary"
            disabled={busy}
            onClick={async () => {
              const out = mko === '' ? bm.outQty * n : num(mko);
              const lab = mkl === '' ? bm.labour * n : cents(mkl);
              const ov = mkh === '' ? bm.overhead * n : cents(mkh);
              if (!(out > 0)) return setErr(t('make.outputAbove0'));
              if (!(lab >= 0) || !(ov >= 0)) return setErr(t('make.noNegative'));
              const mats = bm.comps.map((c) => ({
                item: c.item,
                qty: Math.round(c.qty * n * 1000) / 1000,
              }));
              const r = await save(b.today, {
                type: 'produce',
                wh: mkw,
                bom: bm.id,
                out: bm.out,
                outQty: out,
                mats,
                labour: Math.round(lab),
                overhead: Math.round(ov),
              });
              if (!r.ok) return setErr(r.error);
              setErr('');
              setMko('');
              setMkl('');
              setMkh('');
              toast(t('make.done'));
            }}
          >
            {t('make.complete')}
          </Btn>
        </Box>
      ) : null}
      {can && itemOpts.length ? (
        <Fold title={t('make.addRecipe')}>
          <Sel
            id="bout"
            label={t('make.productMade')}
            value={nb.out}
            onChange={(e) => setNb({ ...nb, out: e.target.value })}
            options={itemOpts}
          />
          <In
            id="bqty"
            label={t('make.unitsPerBatch')}
            inputMode="decimal"
            value={nb.qty}
            onChange={(e) => setNb({ ...nb, qty: e.target.value })}
          />
          <Row3>
            <Sel
              id="bmat"
              label={t('make.material')}
              value={nb.mat}
              onChange={(e) => setNb({ ...nb, mat: e.target.value })}
              options={itemOpts}
            />
            <In
              id="bmq"
              label={t('qty')}
              inputMode="decimal"
              value={nb.mq}
              onChange={(e) => setNb({ ...nb, mq: e.target.value })}
            />
            <Btn
              className="self-end"
              onClick={() => {
                const q = num(nb.mq);
                if (!nb.mat || !(q > 0)) return setBErr(t('make.chooseMaterial'));
                setBErr('');
                setComps((c) => [...c, { item: nb.mat, qty: q }]);
                setNb({ ...nb, mq: '' });
              }}
            >
              {t('add')}
            </Btn>
          </Row3>
          {comps.map((c, i) => (
            <Line
              key={i}
              value={
                <Btn
                  size="sm"
                  kind="link"
                  onClick={() => setComps((x) => x.filter((_, j) => j !== i))}
                >
                  {t('remove')}
                </Btn>
              }
            >
              {item(c.item)?.name} × {qf(c.qty)} {item(c.item)?.unit}
            </Line>
          ))}
          <Row2>
            <In
              id="blab"
              label={t('make.labourPerBatch')}
              inputMode="decimal"
              placeholder="0"
              value={nb.labour}
              onChange={(e) => setNb({ ...nb, labour: e.target.value })}
            />
            <In
              id="bovh"
              label={t('make.overheadPerBatch')}
              inputMode="decimal"
              placeholder="0"
              value={nb.overhead}
              onChange={(e) => setNb({ ...nb, overhead: e.target.value })}
            />
          </Row2>
          <Err>{bErr}</Err>
          <Btn
            kind="primary"
            onClick={() => {
              const q = num(nb.qty);
              if (!nb.out || !(q > 0)) return setBErr(t('make.chooseProduct'));
              if (!comps.length) return setBErr(t('make.addMaterial'));
              if (comps.some((c) => c.item === nb.out)) return setBErr(t('err.SELF_MATERIAL'));
              const labour = nb.labour === '' ? 0 : cents(nb.labour),
                overhead = nb.overhead === '' ? 0 : cents(nb.overhead);
              if (!(labour >= 0) || !(overhead >= 0)) return setBErr(t('make.noNegative'));
              void saveRecord(b.orgId, 'bom', {
                id: newId(),
                out: nb.out,
                outQty: q,
                comps,
                labour,
                overhead,
              });
              setComps([]);
              setNb({ ...nb, qty: '', labour: '', overhead: '' });
              setBErr('');
              toast(t('make.recipeSaved'));
            }}
          >
            {t('make.saveRecipe')}
          </Btn>
        </Fold>
      ) : null}
      <Box title={t('make.recent')}>
        <TxList filter={(x) => x.type === 'produce'} limit={8} />
      </Box>
    </>
  );
}
