'use client';
import { useState } from 'react';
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
  Stat,
  Stats,
  cents,
  fmt,
  useB,
  useToast,
} from '../kit';
import { useBooks } from '../provider';
import { useSub } from '../route';
import { TxList, ageOf, usePayOpts, useSaveTx } from '../shared';
import { Creditors } from './purchases';
import { ReceiptForm } from './sales';

type Sub = 'debtors' | 'creditors' | 'owner' | 'entries';

function Debtors() {
  const b = useBooks();
  const t = useB();
  const names = Object.keys(b.R.deb)
    .filter((k) => b.R.deb[k]! >= 1)
    .sort((a, c) => b.R.deb[c]! - b.R.deb[a]!);
  const tot = names.reduce((a, k) => a + b.R.deb[k]!, 0);
  return (
    <>
      <Stats>
        <Stat k={t('home.owedToMe')} v={fmt(tot)} />
      </Stats>
      <Box>
        {!names.length ? <Empty>{t('money.noDebtors')}</Empty> : null}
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
      <ReceiptForm />
    </>
  );
}

/** Money the owner puts in (capital) or takes out (drawings). */
function Owner() {
  const b = useBooks();
  const t = useB();
  const toast = useToast();
  const { save, busy } = useSaveTx();
  const payOpts = usePayOpts();
  const [type, setType] = useState<'capital' | 'drawings'>('capital');
  const [amount, setAmount] = useState('');
  const [pay, setPay] = useState('cash');
  const [date, setDate] = useState(b.today);
  const [err, setErr] = useState('');
  if (!b.can('owner.money'))
    return (
      <Box>
        <Muted>{t('noPermission')}</Muted>
      </Box>
    );
  return (
    <Box title={t('money.owner')}>
      <Muted>{t('money.ownerHint')}</Muted>
      <Seg
        name="oty"
        value={type}
        onChange={setType}
        options={[
          ['capital', t('money.putIn')],
          ['drawings', t('money.takeOut')],
        ]}
      />
      <Row2>
        <In
          id="oam"
          label={t('amount')}
          inputMode="decimal"
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
        />
        <Seg
          name="opy"
          label={t('money.through')}
          value={pay}
          options={payOpts}
          onChange={setPay}
        />
      </Row2>
      <In
        id="odate"
        type="date"
        label={t('date')}
        value={date}
        onChange={(e) => setDate(e.target.value)}
      />
      <Err>{err}</Err>
      <Btn
        kind="primary"
        disabled={busy}
        onClick={async () => {
          setErr('');
          const a = cents(amount);
          if (!(a > 0)) return setErr(t('err.amount'));
          const r = await save(date, { type, amount: a, pay });
          if (!r.ok) return setErr(r.error);
          setAmount('');
          toast(t('saved'));
        }}
      >
        {t('save')}
      </Btn>
    </Box>
  );
}

export function Money() {
  const t = useB();
  const [sub, setSub] = useSub<Sub>('debtors');
  return (
    <>
      <h1 className="font-display text-2xl font-bold">{t('nav.money')}</h1>
      <Seg
        name="msub"
        value={sub}
        onChange={setSub}
        options={[
          ['debtors', t('money.debtors')],
          ['creditors', t('money.creditors')],
          ['owner', t('money.ownerTab')],
          ['entries', t('money.entries')],
        ]}
      />
      {sub === 'debtors' ? <Debtors /> : null}
      {sub === 'creditors' ? <Creditors /> : null}
      {sub === 'owner' ? <Owner /> : null}
      {sub === 'entries' ? (
        <Box title={t('money.recentEntries')}>
          <Muted>{t('money.voidHint')}</Muted>
          <TxList limit={50} />
        </Box>
      ) : null}
    </>
  );
}
