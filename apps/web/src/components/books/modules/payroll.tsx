'use client';
import {
  addDays,
  balanceOf,
  c2,
  mname,
  payRows,
  payrollRates,
  type PayrollLine,
  type PayrollRateCode,
  type TxOf,
} from '@duka/ledger';
import { useState } from 'react';
import { rateOn } from '@/lib/books/protocol';
import {
  Box,
  Btn,
  Empty,
  Err,
  Fold,
  In,
  Line,
  Muted,
  Row2,
  Seg,
  Sel,
  cents,
  fmt,
  useB,
  useToast,
} from '../kit';
import { useBooks } from '../provider';
import { usePayOpts, useSaveTx } from '../shared';

const CODES: PayrollRateCode[] = ['PAYE_BANDS', 'PAYE_RELIEF', 'NSSF', 'SHIF', 'HOUSING_LEVY'];
const LIABS = ['2150', '2110', '2120', '2130', '2140'] as const;

function monthEnd(ym: string): string {
  const [y, m] = ym.split('-').map(Number) as [number, number];
  return addDays(`${m === 12 ? y + 1 : y}-${String(m === 12 ? 1 : m + 1).padStart(2, '0')}-01`, -1);
}

export function Payroll() {
  const b = useBooks();
  const t = useB();
  const toast = useToast();
  const { save, busy } = useSaveTx();
  const payOpts = usePayOpts();
  const [month, setMonth] = useState(b.today.slice(0, 7));
  const [err, setErr] = useState('');
  const runs = b.book.tx.filter((x): x is TxOf<'payroll'> => !x.void && x.type === 'payroll');
  const posted = runs.find((x) => x.month === month);
  const on = monthEnd(month);
  const values = Object.fromEntries(CODES.map((c) => [c, rateOn(b.rates, c, on)]));
  const { rates, missing } = payrollRates(values);
  const rows: PayrollLine[] = posted ? posted.lines : rates ? payRows(b.emps, rates) : [];
  const T = { gross: 0, nssf: 0, shif: 0, hl: 0, paye: 0, net: 0, ernssf: 0, erhl: 0 };
  for (const r of rows) for (const k of Object.keys(T) as (keyof typeof T)[]) T[k] += r[k];

  const due = LIABS.filter((a) => -balanceOf(b.R, a) >= 1);
  const [pacc, setPacc] = useState<string>(due[0] ?? '2150');
  const [pamt, setPamt] = useState('');
  const [ppay, setPpay] = useState('mpesa');
  const [rmErr, setRmErr] = useState('');
  const [slr, setSlr] = useState('');
  const [sle, setSle] = useState('');
  const run = runs.find((x) => x.id === slr) ?? runs[runs.length - 1];
  const slip = run?.lines.find((l) => l.emp === sle) ?? run?.lines[0];
  const acc = due.includes(pacc as (typeof LIABS)[number]) ? pacc : due[0];

  return (
    <>
      <h1 className="font-display text-2xl font-bold">{t('nav.payroll')}</h1>
      <Box title={t('payr.run')}>
        <In
          id="pmonth"
          type="month"
          label={t('payr.month')}
          value={month}
          onChange={(e) => setMonth(e.target.value || b.today.slice(0, 7))}
        />
        {!b.emps.length ? (
          <Empty>{t('payr.addEmployees')}</Empty>
        ) : !posted && missing.length ? (
          <p role="alert" className="rounded-lg border border-warn p-3 text-sm">
            {t('payr.ratesMissing', {
              codes: missing.map((c) => t(`payr.code.${c}`)).join(', '),
              date: on,
            })}
          </p>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[560px] text-sm" data-testid="payroll-table">
                <thead>
                  <tr className="text-right text-xs text-muted">
                    <th className="text-left">{t('payr.employee')}</th>
                    <th>{t('payr.gross')}</th>
                    <th>NSSF</th>
                    <th>SHIF</th>
                    <th>{t('payr.housing')}</th>
                    <th>PAYE</th>
                    <th>{t('payr.net')}</th>
                  </tr>
                </thead>
                <tbody>
                  {[
                    ...rows.map((r) => ({ ...r, key: r.emp ?? r.name })),
                    { key: 'T', name: t('total'), ...T },
                  ].map((r) => (
                    <tr
                      key={r.key}
                      className={`border-t border-line text-right ${r.key === 'T' ? 'font-bold' : ''}`}
                    >
                      <td className="py-1 text-left">{r.name}</td>
                      <td>{c2(r.gross)}</td>
                      <td>{c2(r.nssf)}</td>
                      <td>{c2(r.shif)}</td>
                      <td>{c2(r.hl)}</td>
                      <td>{c2(r.paye)}</td>
                      <td>{c2(r.net)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Muted>
              {t('payr.employerCost', {
                nssf: fmt(T.ernssf),
                hl: fmt(T.erhl),
                total: fmt(T.gross + T.ernssf + T.erhl),
              })}
            </Muted>
            {posted ? (
              <p role="status" className="rounded-lg bg-soft p-3 text-sm">
                {t('payr.posted', { no: posted.no })}
              </p>
            ) : b.can('payroll.run') ? (
              <>
                <Err>{err}</Err>
                <Btn
                  kind="primary"
                  disabled={busy}
                  onClick={async () => {
                    if (!rows.length) return setErr(t('payr.noPay'));
                    const r = await save(b.today, { type: 'payroll', month, lines: rows });
                    if (!r.ok) return setErr(r.error);
                    setErr('');
                    toast(t('payr.postedOk'));
                  }}
                >
                  {t('payr.approve', { month: mname(month) })}
                </Btn>
              </>
            ) : null}
          </>
        )}
      </Box>
      {due.length && acc && b.can('payments.create') ? (
        <Box title={t('payr.payOut')}>
          <Muted>{t('payr.payOutHint')}</Muted>
          <div>
            {due.map((a) => (
              <Line key={a} value={<b>{fmt(-balanceOf(b.R, a))}</b>}>
                {t(`payr.liab.${a}`)}
              </Line>
            ))}
          </div>
          <Sel
            id="pacc"
            label={t('payr.paying')}
            value={acc}
            onChange={(e) => setPacc(e.target.value)}
            options={due.map((a) => [a, `${t(`payr.liab.${a}`)} (${fmt(-balanceOf(b.R, a))})`])}
          />
          <Row2>
            <In
              id="pramt"
              label={t('amount')}
              inputMode="decimal"
              placeholder={c2(-balanceOf(b.R, acc))}
              value={pamt}
              onChange={(e) => setPamt(e.target.value)}
            />
            <Seg
              name="prpay"
              label={t('exp.paidFrom')}
              value={ppay}
              onChange={setPpay}
              options={payOpts}
            />
          </Row2>
          <Muted>{t('payr.dueHint')}</Muted>
          <Err>{rmErr}</Err>
          <Btn
            kind="primary"
            disabled={busy}
            onClick={async () => {
              const bal = -balanceOf(b.R, acc);
              const a = pamt === '' ? bal : cents(pamt);
              if (!(a > 0)) return setRmErr(t('err.amount'));
              if (a > bal + 0.5) return setRmErr(t('err.NOT_OWED', { owed: fmt(bal) }));
              const r = await save(
                b.today,
                acc === '2150'
                  ? { type: 'salarypay', amount: a, pay: ppay }
                  : { type: 'remit', acc, amount: a, pay: ppay },
              );
              if (!r.ok) return setRmErr(r.error);
              setRmErr('');
              setPamt('');
              toast(t('payr.paidOk'));
            }}
          >
            {t('payr.record')}
          </Btn>
        </Box>
      ) : null}
      {run && slip ? (
        <Box title={t('payr.payslip')}>
          <Row2>
            <Sel
              id="slr"
              label={t('payr.month')}
              value={run.id}
              onChange={(e) => setSlr(e.target.value)}
              options={runs.map((x) => [x.id, mname(x.month)])}
            />
            <Sel
              id="sle"
              label={t('payr.employee')}
              value={slip.emp ?? ''}
              onChange={(e) => setSle(e.target.value)}
              options={run.lines.map((l) => [l.emp ?? l.name, l.name])}
            />
          </Row2>
          <div>
            <Line value={<b>KSh {c2(slip.gross)}</b>}>{t('payr.grossPay')}</Line>
            <Line value={`-${c2(slip.nssf)}`}>NSSF</Line>
            <Line value={`-${c2(slip.shif)}`}>SHIF</Line>
            <Line value={`-${c2(slip.hl)}`}>{t('payr.housing')}</Line>
            {slip.taxable != null ? (
              <Line value={c2(slip.taxable)}>{t('payr.taxable')}</Line>
            ) : null}
            <Line value={`-${c2(slip.paye)}`}>PAYE</Line>
            <Line total value={<b>KSh {c2(slip.net)}</b>}>
              {t('payr.net')}
            </Line>
          </div>
        </Box>
      ) : null}
      <Fold title={t('payr.ratesUsed')}>
        {CODES.map((c) => {
          const row = b.rates.find(
            (r) => r.code === c && r.valid_from <= on && (r.valid_to == null || r.valid_to >= on),
          );
          return (
            <Line
              key={c}
              value={
                row ? (
                  <a
                    href={row.source_url}
                    target="_blank"
                    rel="noreferrer"
                    className="text-xs underline"
                  >
                    {t('payr.source')}
                  </a>
                ) : (
                  <span className="text-xs text-bad">{t('payr.notConfirmed')}</span>
                )
              }
            >
              <b>{t(`payr.code.${c}`)}</b>
              {row ? (
                <span className="block text-xs text-muted">
                  {t('payr.verified', {
                    title: row.source_title,
                    date: row.verified_on,
                    from: row.valid_from,
                  })}
                </span>
              ) : null}
            </Line>
          );
        })}
        <Muted>{t('payr.ratesNote')}</Muted>
      </Fold>
    </>
  );
}
