'use client'

import { useMemo, useState } from 'react'
import { BadgePercent, Receipt, ShieldAlert, TrendingUp, Wallet } from 'lucide-react'
import type { ModuleProps } from '@/lib/duka/types'
import { addDaysStr, fmt, monthStart, num, todayStr } from '@/lib/duka/engine'
import { analytics, controlsOf, dateOfTs, RISK_KINDS, riskChecks, type Controls } from '@/lib/duka/insights'
import { budgetVsActual } from '@/lib/duka/assets'
import { EXP, r2 } from '@/lib/duka/engine'
import { Kpi } from './dashboard'
import { Action, DataTable, Grid, Input, Panel, Select } from './operations'

const td = 'border-b p-3 tabular-nums'
const qty = (n: number) => n.toLocaleString('en-KE', { maximumFractionDigits: 2 })
const pct = (n: number) => (n * 100).toFixed(1) + '%'
const PERIODS = [
  ['7', 'Last 7 days'],
  ['30', 'Last 30 days'],
  ['90', 'Last 90 days'],
  ['month', 'This month'],
] as const
function rangeOf(p: string): [string, string] {
  const t = todayStr()
  return p === 'month' ? [monthStart(), t] : [addDaysStr(t, -(Number(p) - 1)), t]
}
function PeriodChips({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <div className="chips" role="group" aria-label="Period">
      {PERIODS.map(([id, label]) => (
        <button key={id} type="button" className={value === id ? 'active' : ''} aria-pressed={value === id} onClick={() => onChange(id)}>
          {label}
        </button>
      ))}
    </div>
  )
}
function Tabs({ tabs, value, onChange }: { tabs: [string, string][]; value: string; onChange: (v: string) => void }) {
  return (
    <div className="flex flex-wrap gap-2">
      {tabs.map(([id, label]) => (
        <Action key={id} aria-pressed={value === id} onClick={() => onChange(id)}>
          {label}
        </Action>
      ))}
    </div>
  )
}

/** Plain bar chart: one series, labels under each bar, value on hover and for screen readers. */
function Bars({ values, labels, peak }: { values: number[]; labels: string[]; peak?: boolean }) {
  const max = Math.max(...values, 0)
  const top = peak ? values.indexOf(max) : -1
  if (max <= 0) return <p className="muted">No sales in this period yet.</p>
  return (
    <div className="bars" role="img" aria-label={labels.map((l, i) => `${l}: ${fmt(values[i])}`).join(', ')}>
      {values.map((v, i) => (
        <div className="bar-col" key={i} title={`${labels[i]}: ${fmt(v)}`}>
          <div className={'bar' + (i === top ? ' peak' : '')} style={{ height: `${Math.max(v > 0 ? 3 : 0, (v / max) * 100)}%` }} />
          <span className="bar-label">{labels[i]}</span>
        </div>
      ))}
    </div>
  )
}

export function Analytics(p: ModuleProps) {
  const [tab, T] = useState('overview')
  return (
    <div className="space-y-6">
      <Tabs
        value={tab}
        onChange={T}
        tabs={[
          ['overview', 'Overview'],
          ['budget', 'Budget'],
        ]}
      />
      {tab === 'overview' ? <AnalyticsOverview {...p} /> : <Budget {...p} />}
    </div>
  )
}
function AnalyticsOverview(p: ModuleProps) {
  const [period, P] = useState('30')
  const [sort, S] = useState<'revenue' | 'profit' | 'qty' | 'margin'>('revenue')
  const [from, to] = rangeOf(period)
  const a = useMemo(() => analytics(p.book, p.R, from, to), [p.book, p.R, from, to])
  const dayKeys: string[] = []
  for (let d = from; d <= to; d = addDaysStr(d, 1)) dayKeys.push(d)
  const products = [...a.products].sort((x, y) =>
    sort === 'margin' ? x.margin - y.margin : sort === 'qty' ? y.qty - x.qty : y[sort] - x[sort],
  )
  const hourLabels = a.hours.map((_, h) => (h % 3 === 0 ? String(h).padStart(2, '0') : ''))
  const busiest = a.hours.indexOf(Math.max(...a.hours))
  const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
  return (
    <div className="space-y-6">
      <PeriodChips value={period} onChange={P} />
      <div className="kpi-grid">
        <Kpi icon={<TrendingUp />} label="Sales" value={fmt(a.revenue)} note={`${from} to ${to}`} />
        <Kpi icon={<Wallet />} label="Gross profit" value={fmt(a.profit)} note={pct(a.margin) + ' margin'} />
        <Kpi icon={<Receipt />} label="Sales made" value={String(a.tickets)} note="Receipts and invoices" />
        <Kpi icon={<BadgePercent />} label="Average sale" value={fmt(a.avgTicket)} />
      </div>
      <Panel title="Sales by day">
        <Bars
          values={dayKeys.map((d) => num(a.days[d]))}
          labels={dayKeys.map((d, i) => (dayKeys.length <= 14 || i % Math.ceil(dayKeys.length / 10) === 0 ? d.slice(8) : ''))}
        />
      </Panel>
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
        <Panel title="Busiest hours">
          <Bars values={a.hours} labels={hourLabels} peak />
          {a.revenue > 0 && (
            <p className="text-sm muted">
              Busiest hour: {String(busiest).padStart(2, '0')}:00–{String(busiest + 1).padStart(2, '0')}:00 (Kenya time). Plan
              staff and restocking around it.
            </p>
          )}
        </Panel>
        <Panel title="Busiest days of the week">
          <Bars values={a.weekdays} labels={days} peak />
        </Panel>
      </div>
      <Panel title="Products">
        <div className="flex flex-wrap items-end gap-4">
          <Select
            label="Sort by"
            value={sort}
            onChange={(e: any) => S(e.target.value)}
            options={[
              ['revenue', 'Best sellers (sales)'],
              ['profit', 'Most profit'],
              ['qty', 'Most units sold'],
              ['margin', 'Lowest margin first'],
            ]}
          />
        </div>
        {products.length ? (
          <DataTable head={['Product', 'Units', 'Sales', 'Cost', 'Profit', 'Margin']}>
            {products.slice(0, 25).map((r) => (
              <tr key={r.id}>
                <td className={td}>{r.name}</td>
                <td className={td}>{qty(r.qty)}</td>
                <td className={td}>{fmt(r.revenue)}</td>
                <td className={td}>{fmt(r.cost)}</td>
                <td className={td}>{fmt(r.profit)}</td>
                <td className={td + (r.margin < 0.1 ? ' text-[var(--danger)] font-semibold' : '')}>{pct(r.margin)}</td>
              </tr>
            ))}
          </DataTable>
        ) : (
          <p className="muted">No product sales in this period.</p>
        )}
        <p className="text-xs muted">Cost is the average stock cost when each sale was made.</p>
      </Panel>
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
        <Panel title="Running out soon">
          {a.runningOut.length ? (
            <DataTable head={['Product', 'In stock', 'Sells per day', 'Days left']}>
              {a.runningOut.slice(0, 15).map((r) => (
                <tr key={r.id}>
                  <td className={td}>{r.name}</td>
                  <td className={td}>
                    {qty(r.onHand)} {r.unit}
                  </td>
                  <td className={td}>{qty(r.perDay)}</td>
                  <td className={td + ((r.days as number) <= 3 ? ' text-[var(--danger)] font-semibold' : '')}>
                    {(r.days as number) <= 0 ? 'Out' : r.days}
                  </td>
                </tr>
              ))}
            </DataTable>
          ) : (
            <p className="muted">Nothing runs out in the next 14 days at the last 30 days’ pace.</p>
          )}
        </Panel>
        <Panel title="Slow movers (no sale in 60+ days)">
          {a.slow.length ? (
            <>
              <DataTable head={['Product', 'In stock', 'Cash tied up', 'Last sold']}>
                {a.slow.slice(0, 15).map((r) => (
                  <tr key={r.id}>
                    <td className={td}>{r.name}</td>
                    <td className={td}>
                      {qty(r.onHand)} {r.unit}
                    </td>
                    <td className={td}>{fmt(r.value)}</td>
                    <td className={td}>{r.lastSold || 'Never'}</td>
                  </tr>
                ))}
              </DataTable>
              <p className="text-sm muted">
                {fmt(a.slow.reduce((s, r) => s + r.value, 0))} is sitting on the shelf. Consider a promotion or stop
                reordering.
              </p>
            </>
          ) : (
            <p className="muted">Every product in stock has sold in the last 60 days.</p>
          )}
        </Panel>
      </div>
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
        <Panel title="Sales by person">
          {a.staff.length ? (
            <DataTable head={['Who', 'Sales made', 'Sales', 'Average']}>
              {a.staff.map((s) => (
                <tr key={s.label}>
                  <td className={td}>{s.label}</td>
                  <td className={td}>{s.tickets}</td>
                  <td className={td}>{fmt(s.revenue)}</td>
                  <td className={td}>{fmt(s.tickets ? s.revenue / s.tickets : 0)}</td>
                </tr>
              ))}
            </DataTable>
          ) : (
            <p className="muted">No sales in this period.</p>
          )}
        </Panel>
        <Panel title="Top customers">
          {a.customers.length ? (
            <DataTable head={['Customer', 'Purchases', 'Spent']}>
              {a.customers.slice(0, 10).map((c) => (
                <tr key={c.name}>
                  <td className={td}>{c.name}</td>
                  <td className={td}>{c.tickets}</td>
                  <td className={td}>{fmt(c.revenue)}</td>
                </tr>
              ))}
            </DataTable>
          ) : (
            <p className="muted">No sales in this period.</p>
          )}
        </Panel>
      </div>
    </div>
  )
}

export function OwnerControls(p: ModuleProps) {
  const [tab, T] = useState('risk')
  return (
    <div className="space-y-6">
      <Tabs
        value={tab}
        onChange={T}
        tabs={[
          ['risk', 'Risk alerts'],
          ['log', 'Activity log'],
          ['rules', 'Staff rules'],
        ]}
      />
      {tab === 'risk' && <RiskAlerts {...p} />}
      {tab === 'log' && <ActivityLog {...p} />}
      {tab === 'rules' && <StaffRules {...p} />}
    </div>
  )
}

function RiskAlerts(p: ModuleProps) {
  const [period, P] = useState('30')
  const [kind, K] = useState('')
  const [from, to] = rangeOf(period)
  const all = useMemo(() => riskChecks(p.book, p.R, from, to), [p.book, p.R, from, to])
  const counts: Record<string, { n: number; amount: number }> = {}
  for (const r of all) {
    const c = (counts[r.kind] ??= { n: 0, amount: 0 })
    c.n++
    c.amount += num(r.amount)
  }
  const shown = kind ? all.filter((r) => r.kind === kind) : all
  const high = all.filter((r) => r.level === 'high').length
  return (
    <div className="space-y-6">
      <PeriodChips value={period} onChange={P} />
      <Panel title={all.length ? `${all.length} things to check${high ? ` · ${high} high` : ''}` : 'All clear'}>
        {!all.length && <p>No voids, shortages, below-cost sales, big discounts or back-dated entries in this period.</p>}
        {!!all.length && (
          <div className="chips" role="group" aria-label="Filter alerts">
            <button type="button" className={!kind ? 'active' : ''} onClick={() => K('')}>
              All ({all.length})
            </button>
            {Object.entries(RISK_KINDS)
              .filter(([k]) => counts[k])
              .map(([k, label]) => (
                <button key={k} type="button" className={kind === k ? 'active' : ''} onClick={() => K(k)}>
                  {label} ({counts[k].n})
                </button>
              ))}
          </div>
        )}
        {!!shown.length && (
          <DataTable head={['', 'What happened', 'Date', 'By', 'Amount']}>
            {shown.slice(0, 200).map((r, i) => (
              <tr key={i}>
                <td className={td}>
                  <span className={'badge ' + (r.level === 'high' ? 'risk-high' : 'pending')}>
                    {r.level === 'high' ? 'High' : 'Check'}
                  </span>
                </td>
                <td className={td}>
                  <strong className="font-medium">{r.title}</strong>
                  <small className="block muted">{r.detail}</small>
                </td>
                <td className={td}>{r.date}</td>
                <td className={td}>{r.by || '—'}</td>
                <td className={td}>{r.amount ? fmt(r.amount) : '—'}</td>
              </tr>
            ))}
          </DataTable>
        )}
        <p className="text-xs muted">
          Thresholds come from Staff rules. An alert is not proof of wrongdoing: check the record and ask the person
          involved.
        </p>
      </Panel>
    </div>
  )
}

function ActivityLog(p: ModuleProps) {
  const [q, Q] = useState('')
  const [person, Person] = useState('')
  const [limit, L] = useState(100)
  const log = (Array.isArray(p.book.log) ? p.book.log : []) as any[]
  const people = [...new Set(log.map((e) => e.who).filter(Boolean))]
  const rows = log
    .filter((e) => (!person || e.who === person) && (!q || (e.what + ' ' + (e.ref || '')).toLowerCase().includes(q.toLowerCase())))
    .reverse()
  return (
    <Panel title="Activity log">
      <p className="text-sm muted">
        Every saved change and every till sale, with who made it. The server writes this log; it cannot be edited from the
        app.
      </p>
      <Grid>
        <Input label="Search" value={q} placeholder="e.g. S0012, voided, price" onChange={(e: any) => Q(e.target.value)} />
        <Select
          label="Person"
          value={person}
          onChange={(e: any) => Person(e.target.value)}
          options={[['', 'Everyone'], ...people.map((x) => [x, x])]}
        />
      </Grid>
      {rows.length ? (
        <DataTable head={['When', 'Who', 'What']}>
          {rows.slice(0, limit).map((e, i) => (
            <tr key={i}>
              <td className={td}>
                {dateOfTs(e.ts)}
                <small className="block muted">
                  {new Date(e.ts).toLocaleTimeString('en-KE', { timeZone: 'Africa/Nairobi', hour: '2-digit', minute: '2-digit' })}
                </small>
              </td>
              <td className={td}>{e.who}</td>
              <td className={td + (['void', 'delete', 'short'].includes(e.kind) ? ' text-[var(--danger)]' : '')}>{e.what}</td>
            </tr>
          ))}
        </DataTable>
      ) : (
        <p className="muted">{log.length ? 'No entries match.' : 'The log starts with your next saved change or till sale.'}</p>
      )}
      {rows.length > limit && <Action onClick={() => L(limit + 200)}>Show more</Action>}
    </Panel>
  )
}

function StaffRules(p: ModuleProps) {
  const saved = controlsOf(p.book)
  const [c, C] = useState<Controls>(saved)
  const [error, E] = useState('')
  const [working, W] = useState(false)
  const set = (k: keyof Controls, v: any) => C({ ...c, [k]: v })
  const changed = JSON.stringify(c) !== JSON.stringify(saved)
  async function save() {
    E('')
    try {
      if (!c.staffPay.length) throw Error('Allow staff at least one payment method.')
      if (c.openHour >= c.closeHour) throw Error('Opening hour must be before closing hour.')
      if (c.staffMaxSale < 0 || c.discountPct < 0 || c.discountPct > 100 || c.backdateDays < 0)
        throw Error('Check the numbers: they cannot be negative.')
      W(true)
      await p.mutate((b) => {
        b.settings.controls = { ...c }
      }, 'Staff rules saved')
    } catch (e) {
      E(e instanceof Error ? e.message : 'Could not save.')
    } finally {
      W(false)
    }
  }
  const hours = Array.from({ length: 25 }, (_, h) => [String(h), String(h).padStart(2, '0') + ':00'])
  return (
    <div className="space-y-6">
      <Panel title="What staff can do at the till">
        <p className="text-sm muted">
          Staff use the cashier screen. They can only ring up sales at your list prices: they cannot give discounts, void,
          refund, change prices or see your books. The server enforces these rules on every sale.
        </p>
        <Grid>
          <Input
            label="Largest sale staff can make alone (KES, 0 = no limit)"
            type="number"
            min="0"
            step="any"
            value={c.staffMaxSale}
            onChange={(e: any) => set('staffMaxSale', Math.max(0, num(e.target.value)))}
          />
          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">Payment methods staff can record</legend>
            {[
              ['cash', 'Cash'],
              ['mpesa', 'M-Pesa'],
            ].map(([id, label]) => (
              <label key={id} className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={c.staffPay.includes(id)}
                  onChange={(e) =>
                    set('staffPay', e.target.checked ? [...c.staffPay, id] : c.staffPay.filter((x) => x !== id))
                  }
                />
                {label}
              </label>
            ))}
          </fieldset>
        </Grid>
      </Panel>
      <Panel title="Risk alert thresholds">
        <Grid>
          <Select label="Shop opens" value={String(c.openHour)} options={hours.slice(0, 24)} onChange={(e: any) => set('openHour', Number(e.target.value))} />
          <Select label="Shop closes" value={String(c.closeHour)} options={hours.slice(1)} onChange={(e: any) => set('closeHour', Number(e.target.value))} />
          <Input
            label="Flag discounts bigger than (%)"
            type="number"
            min="0"
            max="100"
            value={c.discountPct}
            onChange={(e: any) => set('discountPct', num(e.target.value))}
          />
          <Input
            label="Flag entries back-dated more than (days)"
            type="number"
            min="0"
            value={c.backdateDays}
            onChange={(e: any) => set('backdateDays', Math.floor(num(e.target.value)))}
          />
        </Grid>
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={c.voidReason} onChange={(e) => set('voidReason', e.target.checked)} />
          Ask for a reason whenever a record is voided
        </label>
      </Panel>
      {error && (
        <p role="alert" className="notice error">
          {error}
        </p>
      )}
      <div className="flex gap-2">
        <Action disabled={!changed || working || p.busy} onClick={save}>
          Save rules
        </Action>
        {changed && <Action onClick={() => C(saved)}>Undo changes</Action>}
      </div>
      <p className="flex items-center gap-2 text-sm muted">
        <ShieldAlert size={16} aria-hidden /> Changes to these rules are recorded in the activity log.
      </p>
    </div>
  )
}

function Budget(p: ModuleProps) {
  const [month, M] = useState(todayStr().slice(0, 7))
  const saved = p.book.settings.budget || {}
  const [sales, S] = useState(String(saved.sales || ''))
  const [exp, X] = useState<Record<string, string>>(() =>
    Object.fromEntries(Object.keys(EXP).map((k) => [k, saved.exp?.[k] ? String(saved.exp[k]) : ''])),
  )
  const [error, E] = useState('')
  const v = useMemo(() => budgetVsActual(p.book, p.R, month), [p.book, p.R, month])
  const bar = (actual: number, budget: number, income = false) => {
    if (!budget) return <span className="muted">No budget</span>
    const share = actual / budget
    const bad = income ? share < 1 : share > 1
    return (
      <span className="budget-bar" title={pct(share)}>
        <span className={bad ? 'over' : ''} style={{ width: Math.min(100, share * 100) + '%' }} />
        <small>{pct(share)}</small>
      </span>
    )
  }
  const profitBudget = r2(num(saved.sales) - v.totalBudget)
  return (
    <div className="space-y-6">
      <Panel title="Budget vs actual">
        <Grid>
          <Input label="Month" type="month" value={month} onChange={(e: any) => M(e.target.value || todayStr().slice(0, 7))} />
        </Grid>
        <DataTable head={['', 'Budget', 'Actual', 'Difference', 'Progress']}>
          <tr className="font-semibold">
            <td className={td}>Sales</td>
            <td className={td}>{v.sales.budget ? fmt(v.sales.budget) : '—'}</td>
            <td className={td}>{fmt(v.sales.actual)}</td>
            <td className={td}>{v.sales.budget ? fmt(v.sales.actual - v.sales.budget) : '—'}</td>
            <td className={td}>{bar(v.sales.actual, v.sales.budget, true)}</td>
          </tr>
          {v.rows
            .filter((r) => r.budget || r.actual)
            .map((r) => (
              <tr key={r.cat}>
                <td className={td}>{r.name}</td>
                <td className={td}>{r.budget ? fmt(r.budget) : '—'}</td>
                <td className={td}>{fmt(r.actual)}</td>
                <td className={td + (r.budget && r.actual > r.budget ? ' text-[var(--danger)] font-semibold' : '')}>
                  {r.budget ? fmt(r.budget - r.actual) : '—'}
                </td>
                <td className={td}>{bar(r.actual, r.budget)}</td>
              </tr>
            ))}
          <tr className="font-semibold">
            <td className={td}>All expenses</td>
            <td className={td}>{v.totalBudget ? fmt(v.totalBudget) : '—'}</td>
            <td className={td}>{fmt(v.totalActual)}</td>
            <td className={td}>{v.totalBudget ? fmt(v.totalBudget - v.totalActual) : '—'}</td>
            <td className={td}>{bar(v.totalActual, v.totalBudget)}</td>
          </tr>
        </DataTable>
        <p className="text-xs muted">
          Expense lines here are the standard expense categories; payroll, stock losses and depreciation are not budgeted here.
          {saved.sales ? ` Planned sales less budgeted expenses: ${fmt(profitBudget)}.` : ''}
        </p>
      </Panel>
      <Panel title="Set the monthly budget">
        <p className="text-sm muted">The same budget applies to every month.</p>
        <Grid>
          <Input label="Sales target (KES)" type="number" min="0" step="any" value={sales} onChange={(e: any) => S(e.target.value)} />
          {Object.entries(EXP).map(([k, x]: [string, any]) => (
            <Input key={k} label={x[1] + ' (KES)'} type="number" min="0" step="any" value={exp[k]} onChange={(e: any) => X({ ...exp, [k]: e.target.value })} />
          ))}
        </Grid>
        {error && (
          <p role="alert" className="notice error">
            {error}
          </p>
        )}
        <Action
          disabled={p.busy}
          onClick={async () => {
            E('')
            try {
              if ([sales, ...Object.values(exp)].some((v) => v !== '' && !(Number(v) >= 0))) throw Error('Budget amounts cannot be negative.')
              await p.mutate((b) => {
                b.settings.budget = {
                  sales: r2(num(sales)),
                  exp: Object.fromEntries(Object.entries(exp).filter(([, v]) => num(v) > 0).map(([k, v]) => [k, r2(num(v))])),
                }
              }, 'Budget saved')
            } catch (e) {
              E(e instanceof Error ? e.message : 'Could not save.')
            }
          }}
        >
          Save budget
        </Action>
      </Panel>
    </div>
  )
}
