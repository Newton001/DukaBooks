'use client';
import {
  addDays,
  balanceOf,
  daysBetween,
  label,
  mname,
  plNums,
  ratioNums,
  runReport,
  PAYROLL_LIABILITIES,
} from '@duka/ledger';
import { Link } from '@/i18n/navigation';
import { Box, Btn, Line, Muted, Pill, Stat, Stats, fmt, qf, useB } from '../kit';
import { useBooks } from '../provider';
import { visibleIds, type Go } from '../route';

function monthStart(d: string) {
  return d.slice(0, 8) + '01';
}

export function Home({ go }: { go: Go }) {
  const b = useBooks();
  const t = useB();
  const { book, R, chart, today } = b;
  const ms = monthStart(today);
  const open = (id: Parameters<Go>[0], sub?: string) =>
    visibleIds(b).includes(id) ? () => go(id, sub) : undefined;

  // tiles (prototype dashData)
  let tod = 0,
    tn = 0,
    tg = 0;
  const days: Record<string, number> = {};
  for (let i = 29; i >= 0; i--) days[addDays(today, -i)] = 0;
  const top: Record<string, number> = {};
  for (const x of book.tx) {
    if (x.void || (x.type !== 'sale' && x.type !== 'creditnote')) continue;
    const sg = x.type === 'creditnote' ? -1 : 1;
    const d = R.der[x.id] ?? { total: 0, cogs: 0 };
    if (x.date === today) {
      tod += sg * d.total;
      if (sg > 0) tn++;
      tg += sg * (d.total - (d.cogs ?? 0));
    }
    if (days[x.date] != null) days[x.date]! += sg * d.total;
    if (x.date >= ms)
      for (const l of x.lines) top[l.item] = (top[l.item] ?? 0) + sg * l.qty * l.price;
  }
  const m = plNums(book, R, chart, ms, today);
  const cash = balanceOf(R, '1000');
  const mp = balanceOf(R, '1010');
  const allCash = chart.cashCodes().reduce((a, c) => a + balanceOf(R, c), 0);
  const bank = allCash - cash - mp;
  let owed = 0,
    over = 0,
    overN = 0;
  for (const k of Object.keys(R.deb)) {
    if (R.deb[k]! > 0) {
      owed += R.deb[k]!;
      const q = R.debQ[k];
      if (q?.length && daysBetween(q[0]!.date, today) > 30) {
        over += R.deb[k]!;
        overN++;
      }
    }
  }
  const owe = Object.values(R.cred).reduce((a, v) => a + Math.max(0, v), 0);
  const pay: Record<string, number> = {};
  for (const a of PAYROLL_LIABILITIES) pay[a] = -balanceOf(R, a);
  const payTot = Object.values(pay).reduce((a, v) => a + Math.max(0, v), 0);
  const low = book.items.filter((it) => !it.raw && (R.qty[it.id] ?? 0) <= it.reorder);
  const stockVal = book.items.reduce((a, it) => a + (R.qty[it.id] ?? 0) * (R.avg[it.id] ?? 0), 0);
  const notes = b.notes.filter((n) => !n.done && n.due && n.due <= today);
  const topList = Object.keys(top)
    .sort((a, c) => top[c]! - top[a]!)
    .slice(0, 5)
    .map((k) => [book.items.find((i) => i.id === k)?.name ?? k, top[k]!] as const);

  // due dates (prototype taxDue): last month's TOT or VAT, due the 20th
  const due: [string, number][] = [];
  const lm = addDays(ms, -1).slice(0, 7);
  const f = lm + '-01',
    to = addDays(ms, -1);
  if (book.settings.tax === 'tot' && book.settings.totRate != null) {
    let g = 0;
    for (const x of book.tx)
      if (!x.void && x.type === 'sale' && x.date >= f && x.date <= to) g += R.der[x.id]?.total ?? 0;
    due.push([
      t('home.totDue', { month: mname(lm), day: label(today.slice(0, 8) + '20') }),
      Math.round((g * book.settings.totRate) / 100),
    ]);
  }
  if (book.settings.tax === 'vat') {
    const v = runReport(book, 'tax', { from: f, to, timeZone: b.timeZone }, R) as {
      out?: number;
      inp?: number;
    };
    due.push([
      t('home.vatDue', { month: mname(lm), day: label(today.slice(0, 8) + '20') }),
      (v.out ?? 0) - (v.inp ?? 0),
    ]);
  }
  for (const a of PAYROLL_LIABILITIES) if (pay[a]! > 50) due.push([t(`home.payDue.${a}`), pay[a]!]);

  const health = ratioNums(book, R, chart, addDays(today, -89), today);
  const X = (v: number | null) => (v == null ? t('na') : (Math.round(v * 100) / 100).toFixed(2));

  const blank = !book.items.length && !b.emps.length && !book.tx.length;
  const steps: [string, boolean, () => void][] = [
    [
      t('home.step1'),
      !!(b.org.kra_pin || b.org.tax_regime !== 'none'),
      () => (location.href = location.pathname.replace(/\/home$/, '') + '/settings'),
    ],
    [t('home.step2'), book.payaccs.length > 0 || b.reps.length > 0, () => go('accounting', 'pay')],
    [t('home.step3'), book.items.length > 0, () => go('stock')],
    [t('home.step4'), b.contacts.length > 0, () => go('contacts')],
    [t('home.step5'), book.whs.length > 1, () => go('stock', 'locations')],
    [t('home.step6'), book.tx.some((x) => x.type === 'capital'), () => go('money', 'owner')],
  ];

  const vals = Object.keys(days)
    .sort()
    .map((k) => days[k]!);
  const mx = Math.max(...vals, 1);
  const bw = 300 / vals.length;
  const tot = vals.reduce((a, v) => a + v, 0);

  return (
    <>
      <header>
        <h1 className="font-display text-2xl font-bold">
          {t('home.welcome', { name: b.userName })}
        </h1>
        <p className="text-sm text-muted">
          {b.org.name} · {t(`role.${b.role}`)}
        </p>
      </header>
      {blank ? (
        <Box title={t('home.startHere')}>
          <Muted>{t('home.startIntro')}</Muted>
          <ol className="flex flex-col" data-testid="start-here">
            {steps.map(([s, done, act], i) => (
              <li
                key={i}
                className="flex items-center justify-between gap-3 border-t border-line py-2 first:border-0"
              >
                <span>
                  <b>{i + 1}.</b> {done ? <Pill kind="ok">{t('done')}</Pill> : null} {s}
                </span>
                <Btn size="sm" onClick={act}>
                  {t('open')}
                </Btn>
              </li>
            ))}
          </ol>
          {b.can('settings.manage') ? (
            <Muted>
              <Link href="/settings" className="underline">
                {t('home.businessDetails')}
              </Link>
            </Muted>
          ) : null}
        </Box>
      ) : null}
      <Stats>
        <Stat
          k={t('home.salesToday')}
          v={fmt(tod)}
          sub={t('home.salesTodaySub', { n: tn, profit: fmt(tg) })}
          onClick={open('reports', 'sales')}
        />
        <Stat
          k={t('home.monthProfit')}
          v={fmt(m.net)}
          warn={m.net < 0}
          sub={t('home.monthProfitSub', { sales: fmt(m.sales), exp: fmt(m.exp) })}
          onClick={open('reports', 'pl')}
        />
        <Stat
          k={t('home.money')}
          v={fmt(allCash)}
          sub={
            t('home.moneySub', { cash: fmt(cash), mpesa: fmt(mp) }) +
            (Math.abs(bank) >= 50 ? ' · ' + t('home.bankOther', { bank: fmt(bank) }) : '')
          }
          onClick={open('reports', 'bs')}
        />
        <Stat
          k={t('home.stock')}
          v={fmt(stockVal)}
          sub={t('home.toReorder', { n: low.length })}
          onClick={open('stock')}
        />
        <Stat
          k={t('home.owedToMe')}
          v={fmt(owed)}
          warn={overN > 0}
          sub={overN ? t('home.overdue', { n: overN, amount: fmt(over) }) : t('home.noneOverdue')}
          onClick={open('reports', 'ar')}
        />
        <Stat
          k={t('home.iOwe')}
          v={fmt(owe + payTot)}
          sub={
            t('home.iOweSub', { sup: fmt(owe) }) +
            (payTot ? ' · ' + t('home.payroll', { amount: fmt(payTot) }) : '')
          }
          onClick={open('reports', 'ap')}
        />
      </Stats>
      <Box title={t('home.last30')} right={<span className="text-sm text-muted">{fmt(tot)}</span>}>
        <svg
          viewBox="0 0 300 70"
          role="img"
          aria-label={t('home.chartLabel', { total: fmt(tot) })}
          className="block h-auto w-full"
        >
          {vals.map((v, i) => {
            const hh = Math.max(v > 0 ? 1.5 : 0, (v / mx) * 64);
            return (
              <rect
                key={i}
                x={i * bw + 1}
                y={68 - hh}
                width={bw - 2}
                height={hh}
                rx={1.5}
                className="fill-accent"
              />
            );
          })}
          <line x1="0" x2="300" y1="68.5" y2="68.5" className="stroke-line" />
        </svg>
      </Box>
      {topList.length ? (
        <Box title={t('home.topSellers')}>
          <div>
            {topList.map(([n, v]) => (
              <Line key={n} value={<b>{fmt(v)}</b>}>
                {n}
              </Line>
            ))}
          </div>
        </Box>
      ) : null}
      {due.length ? (
        <Box title={t('home.dueDates')}>
          <div>
            {due.map(([n, v]) => (
              <Line key={n} value={<b>{fmt(v)}</b>}>
                {n}
              </Line>
            ))}
          </div>
          <Muted>{t('home.confirmDates')}</Muted>
        </Box>
      ) : null}
      {low.length ? (
        <Box
          title={t('home.reorderSoon')}
          right={
            open('stock') ? (
              <Btn size="sm" onClick={() => go('stock')}>
                {t('nav.stock')}
              </Btn>
            ) : null
          }
        >
          <div>
            {low.slice(0, 6).map((it) => (
              <Line
                key={it.id}
                value={
                  <Pill kind="low">
                    {qf(R.qty[it.id] ?? 0)} {it.unit}
                  </Pill>
                }
              >
                {it.name}
              </Line>
            ))}
          </div>
        </Box>
      ) : null}
      {notes.length ? (
        <Box
          title={t('home.followUps')}
          right={
            open('notes') ? (
              <Btn size="sm" onClick={() => go('notes')}>
                {t('nav.notes')}
              </Btn>
            ) : null
          }
        >
          <div>
            {notes.slice(0, 5).map((n) => (
              <Line key={n.id} value={<span className="text-xs text-muted">{label(n.due)}</span>}>
                {n.text}
              </Line>
            ))}
          </div>
        </Box>
      ) : null}
      <Box
        title={t('home.health')}
        right={
          open('reports') ? (
            <Btn size="sm" onClick={() => go('reports', 'ratios')}>
              {t('home.allRatios')}
            </Btn>
          ) : null
        }
      >
        <div>
          <Line value={<b>{X(health.cur)}</b>}>{t('home.currentRatio')}</Line>
          <Line
            value={<b>{health.gm == null ? t('na') : Math.round(health.gm * 10) / 10 + '%'}</b>}
          >
            {t('home.grossMargin')}
          </Line>
          <Line
            value={<b>{health.dso == null ? t('na') : t('days', { n: Math.round(health.dso) })}</b>}
          >
            {t('home.debtorDays')}
          </Line>
          <Line
            value={<b>{health.dio == null ? t('na') : t('days', { n: Math.round(health.dio) })}</b>}
          >
            {t('home.stockDays')}
          </Line>
        </div>
      </Box>
    </>
  );
}
