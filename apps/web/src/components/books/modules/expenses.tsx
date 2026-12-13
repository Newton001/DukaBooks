'use client';
import { useState } from 'react';
import { Box, Btn, Err, In, Row2, Seg, Sel, cents, useB, useToast } from '../kit';
import { useBooks } from '../provider';
import { EXPENSE_KEYS, TxList, usePayOpts, useSaveTx } from '../shared';

/** Record an expense with an optional tag (vehicle, branch, project) and supplier CU number. */
export function Expenses() {
  const b = useBooks();
  const t = useB();
  const toast = useToast();
  const { save, busy } = useSaveTx();
  const payOpts = usePayOpts();
  const [cat, setCat] = useState<(typeof EXPENSE_KEYS)[number]>('rent');
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [cu, setCu] = useState('');
  const [tag, setTag] = useState('');
  const [pay, setPay] = useState('cash');
  const [date, setDate] = useState(b.today);
  const [err, setErr] = useState('');
  return (
    <>
      <h1 className="font-display text-2xl font-bold">{t('nav.expenses')}</h1>
      {b.can('expenses.create') ? (
        <Box title={t('exp.record')}>
          <Sel
            id="ecat"
            label={t('exp.type')}
            value={cat}
            options={EXPENSE_KEYS.map((k) => [k, t(`exp.${k}`)])}
            onChange={(e) => setCat(e.target.value as typeof cat)}
          />
          <Row2>
            <In
              id="eamt"
              label={t('amount')}
              inputMode="decimal"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
            />
            <In
              id="enote"
              label={t('note')}
              placeholder={t('optional')}
              maxLength={140}
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </Row2>
          <Row2>
            <In
              id="ecu"
              label={t('exp.cu')}
              maxLength={40}
              value={cu}
              onChange={(e) => setCu(e.target.value)}
            />
            <In
              id="etag"
              label={t('exp.tag')}
              maxLength={40}
              value={tag}
              onChange={(e) => setTag(e.target.value)}
            />
          </Row2>
          <Row2>
            <Seg
              name="epay"
              label={t('exp.paidFrom')}
              value={pay}
              options={payOpts}
              onChange={setPay}
            />
            <In
              id="edate"
              type="date"
              label={t('date')}
              value={date}
              onChange={(e) => setDate(e.target.value)}
            />
          </Row2>
          <Err>{err}</Err>
          <Btn
            kind="primary"
            disabled={busy}
            onClick={async () => {
              setErr('');
              const a = cents(amount);
              if (!(a > 0)) return setErr(t('err.amount'));
              const r = await save(date, {
                type: 'expense',
                cat,
                amount: a,
                pay,
                ...(note.trim() ? { note: note.trim() } : {}),
                ...(cu.trim() ? { vcu: cu.trim() } : {}),
                ...(tag.trim() ? { tag: tag.trim() } : {}),
              });
              if (!r.ok) return setErr(r.error);
              setAmount('');
              setNote('');
              setCu('');
              setTag('');
              toast(t('saved'));
            }}
          >
            {t('exp.save')}
          </Btn>
        </Box>
      ) : null}
      <Box title={t('exp.recent')}>
        <TxList filter={(x) => x.type === 'expense'} limit={30} />
      </Box>
    </>
  );
}
