'use client'

import { useState } from 'react'
import {
  Banknote,
  Boxes,
  CreditCard,
  FileText,
  Plus,
  ShoppingCart,
  Smartphone,
  Users,
  Wallet,
} from 'lucide-react'
import type { ModuleProps, RecordData } from '@/lib/duka/types'
import { addDaysStr, fmt, monthStart, num, payOpts, plNums, todayStr } from '@/lib/duka/engine'
import { invoiceBalances } from './sales'
import { Action, Panel } from './operations'
import { BUSINESS_TYPES, modulesFor } from '@/lib/duka/business-types'
import { advice } from '@/lib/duka/advice'

type Period = 'today' | 'week' | 'month'
const PERIODS: [Period, string][] = [
  ['today', 'Today'],
  ['week', 'Last 7 days'],
  ['month', 'This month'],
]
// Payment method groups for the donut, darkest first (matches the reference palette).
const METHODS = [
  { id: 'mpesa', label: 'M-Pesa', color: 'var(--chart-a)' },
  { id: 'cash', label: 'Cash', color: 'var(--chart-b)' },
  { id: 'credit', label: 'Credit', color: 'var(--chart-c)' },
  { id: 'other', label: 'Bank & other', color: 'var(--chart-d)' },
]

const short = (n: number) =>
  n >= 1_000_000 ? (n / 1_000_000).toFixed(1) + 'M' : n >= 10_000 ? Math.round(n / 1000) + 'k' : n.toLocaleString('en-KE')

function rangeOf(period: Period): [string, string] {
  const t = todayStr()
  return period === 'today' ? [t, t] : period === 'week' ? [addDaysStr(t, -6), t] : [monthStart(), t]
}

function methodOf(pay: string) {
  return pay === 'mpesa' || pay === 'cash' || pay === 'credit' ? pay : 'other'
}

export function Overview(p: ModuleProps & { lowStock: boolean }) {
  const { book: b, R } = p
  const [period, setPeriod] = useState<Period>('today')
  const [from, to] = rangeOf(period)
  const sales = b.tx.filter((t) => !t.void && t.type === 'sale')
  const totalOf = (t: RecordData) => num(R.der[t.id]?.total)
  const inRange = sales.filter((t) => t.date >= from && t.date <= to)
  const salesTotal = inRange.reduce((s, t) => s + totalOf(t), 0)
  const expenses = plNums(b, R, from, to).exp
  const owed = Object.values(R.deb).reduce((s: number, n: any) => s + Math.max(0, num(n)), 0)
  const low = b.items.filter((i) => !i.raw && num(R.qty[i.id]) <= num(i.reorder))
  const periodLabel = PERIODS.find((x) => x[0] === period)![1].toLowerCase()

  const byMethod = METHODS.map((m) => ({
    ...m,
    // A split sale counts each part under its own method.
    value: inRange.reduce(
      (s, t) =>
        s +
        (t.pay === 'split'
          ? (t.splits || []).filter((x: RecordData) => methodOf(x.pay) === m.id).reduce((a: number, x: RecordData) => a + num(x.amount), 0)
          : methodOf(t.pay) === m.id
            ? totalOf(t)
            : 0),
      0,
    ),
  }))
  const balances = invoiceBalances(b)
  const labels = Object.fromEntries(payOpts(b, 'Credit'))
  const recent = [...sales].sort((x, y) => (y.date + y.ts > x.date + x.ts ? 1 : -1)).slice(0, 6)

  return (
    <div className="space-y-6">
      <div className="page-heading">
        <h1>Overview</h1>
        <div className="flex items-center gap-3">
          <select
            className="period-select"
            aria-label="Period"
            value={period}
            onChange={(e) => setPeriod(e.target.value as Period)}
          >
            {PERIODS.map(([id, label]) => (
              <option key={id} value={id}>
                {label}
              </option>
            ))}
          </select>
          <button className="primary with-icon" onClick={() => p.go('pos')}>
            <Plus size={18} aria-hidden /> New sale
          </button>
        </div>
      </div>

      <div className="kpi-grid">
        <Kpi icon={<ShoppingCart />} label={`Sales ${periodLabel}`} value={fmt(salesTotal)} />
        <Kpi icon={<FileText />} label="Expenses" value={fmt(expenses)} />
        <Kpi icon={<Users />} label="Customers owe" value={fmt(owed)} onClick={() => p.go('deni')} />
        <Kpi
          icon={<Boxes />}
          label="Low stock"
          value={p.lowStock ? `${low.length} item${low.length === 1 ? '' : 's'}` : '—'}
          note={p.lowStock ? undefined : 'Included in the Duka plan'}
          onClick={() => p.go('stock')}
        />
      </div>

      <Insights {...p} />
      {!b.items.length && !b.settings.businessType && <TypePicker {...p} />}
      {!b.items.length && (
        <Panel title="Make this workspace yours">
          <p>
            Start with your products and opening balances. Your account begins with blank books; sample data is
            never added automatically.
          </p>
          <div className="flex flex-wrap gap-3">
            <Action onClick={() => p.go('stock')}>Add your first product</Action>
            <Action onClick={() => p.go('settings')}>Business setup / import backup</Action>
          </div>
        </Panel>
      )}

      <div className="overview-charts">
        <section className="card chart-card">
          <h2>Sales last 7 days</h2>
          <SalesLine sales={sales} totalOf={totalOf} />
        </section>
        <section className="card chart-card">
          <h2>Payment methods</h2>
          <Donut parts={byMethod} total={salesTotal} caption={`Sales ${periodLabel}`} />
        </section>
      </div>

      <section className="card table-card">
        <div className="table-card-head">
          <h2>Recent sales</h2>
          <button className="link" onClick={() => p.go('sales')}>
            View all
          </button>
        </div>
        <div className="overflow-x-auto">
          <table className="data">
            <thead>
              <tr>
                <th>Receipt</th>
                <th>Customer</th>
                <th>Time</th>
                <th>Method</th>
                <th>Status</th>
                <th className="num">Amount</th>
              </tr>
            </thead>
            <tbody>
              {recent.map((t) => {
                const pending = t.pay === 'credit' && num(balances[t.id]) > 0.005
                return (
                  <tr key={t.id}>
                    <td>{t.no}</td>
                    <td>{t.customer || 'Walk-in'}</td>
                    <td>
                      {t.date === todayStr() && t.ts
                        ? new Date(t.ts).toLocaleTimeString('en-KE', { hour: 'numeric', minute: '2-digit' })
                        : t.date}
                    </td>
                    <td>
                      <span className="method">
                        <MethodIcon pay={t.pay} />
                        {t.pay === 'split' ? 'Split' : t.pay === 'deposit' ? 'Lipa Pole Pole' : labels[t.pay] || t.pay}
                      </span>
                    </td>
                    <td>
                      <span className={'badge ' + (pending ? 'pending' : 'paid')}>{pending ? 'Pending' : 'Paid'}</span>
                    </td>
                    <td className="num strong">{fmt(totalOf(t))}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
          {!recent.length && <p className="muted p-5">Your first sale will appear here.</p>}
        </div>
      </section>

      <div className="dashboard-columns">
        <Panel title="Top selling products">
          <TopProducts {...p} />
        </Panel>
        <Panel title="Needs your attention">
          {p.lowStock &&
            low.map((i) => (
              <div className="health-row" key={i.id}>
                <span>{i.name}</span>
                <span className="warning">
                  {num(R.qty[i.id])} {i.unit} left
                </span>
              </div>
            ))}
          {p.lowStock && !low.length && <p className="muted">No low-stock alerts right now.</p>}
          {!p.lowStock && (
            <p className="muted">Low-stock alerts are included with Duka. Stock quantities remain in Inventory.</p>
          )}
          {b.notes
            .filter((n) => !n.done && n.due && n.due <= todayStr())
            .map((n) => (
              <div className="health-row" key={n.id}>
                <span>{n.text || n.note}</span>
                <span className="muted">{n.due}</span>
              </div>
            ))}
          <Action onClick={() => p.go('notes')}>View reminders</Action>
        </Panel>
      </div>
    </div>
  )
}

export function Kpi(props: { icon: React.ReactNode; label: string; value: string; note?: string; onClick?: () => void }) {
  const body = (
    <>
      <span className="kpi-icon" aria-hidden>
        {props.icon}
      </span>
      <span>
        <span className="kpi-label">{props.label}</span>
        <strong className="kpi-value">{props.value}</strong>
        {props.note && <small className="muted">{props.note}</small>}
      </span>
    </>
  )
  return props.onClick ? (
    <button type="button" className="card kpi" onClick={props.onClick}>
      {body}
    </button>
  ) : (
    <section className="card kpi">{body}</section>
  )
}

export function MethodIcon({ pay }: { pay: string }) {
  const m = methodOf(pay)
  const Icon = m === 'mpesa' ? Smartphone : m === 'cash' ? Banknote : m === 'credit' ? CreditCard : Wallet
  return <Icon size={16} aria-hidden />
}

function SalesLine({ sales, totalOf }: { sales: RecordData[]; totalOf: (t: RecordData) => number }) {
  const days = Array.from({ length: 7 }, (_, i) => addDaysStr(todayStr(), i - 6))
  const values = days.map((d) => sales.filter((t) => t.date === d).reduce((s, t) => s + totalOf(t), 0))
  const top = Math.max(...values, 1)
  // Round the axis up to a tidy step so gridlines carry readable numbers.
  const step = Math.pow(10, Math.floor(Math.log10(top)))
  const max = Math.ceil(top / step) * step
  const W = 640,
    H = 240,
    L = 56,
    B = 40,
    T = 12,
    Rt = 34
  const x = (i: number) => L + (i * (W - L - Rt)) / 6
  const y = (v: number) => T + (1 - v / max) * (H - T - B)
  const pts = values.map((v, i) => `${x(i)},${y(v)}`).join(' ')
  const ticks = Array.from({ length: 5 }, (_, i) => (max * i) / 4)
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="line-chart" role="img" aria-label="Sales over the last 7 days">
      {ticks.map((t) => (
        <g key={t}>
          <line x1={L} x2={W - Rt} y1={y(t)} y2={y(t)} className="grid" />
          <text x={L - 8} y={y(t) + 4} textAnchor="end" className="axis">
            {short(t)}
          </text>
        </g>
      ))}
      <polygon points={`${x(0)},${y(0)} ${pts} ${x(6)},${y(0)}`} className="area" />
      <polyline points={pts} className="stroke" />
      {values.map((v, i) => (
        <g key={days[i]}>
          <circle cx={x(i)} cy={y(v)} r={5} className="dot">
            <title>{`${days[i]}: ${fmt(v)}`}</title>
          </circle>
          <text x={x(i)} y={H - 22} textAnchor="middle" className="axis">
            {new Date(days[i] + 'T00:00').toLocaleDateString('en-KE', { weekday: 'short' })}
          </text>
          <text x={x(i)} y={H - 6} textAnchor="middle" className="axis">
            {new Date(days[i] + 'T00:00').toLocaleDateString('en-KE', { day: 'numeric', month: 'short' })}
          </text>
        </g>
      ))}
    </svg>
  )
}

function Donut(props: {
  parts: { id: string; label: string; color: string; value: number }[]
  total: number
  caption: string
}) {
  const r = 70,
    c = 2 * Math.PI * r
  let offset = 0
  return (
    <div className="donut-wrap">
      <svg viewBox="0 0 200 200" className="donut" role="img" aria-label="Sales by payment method">
        <circle cx="100" cy="100" r={r} className="donut-track" />
        {props.total > 0 &&
          props.parts.map((part) => {
            const len = (part.value / props.total) * c
            const el = (
              <circle
                key={part.id}
                cx="100"
                cy="100"
                r={r}
                fill="none"
                stroke={part.color}
                strokeWidth="34"
                strokeDasharray={`${len} ${c - len}`}
                strokeDashoffset={-offset}
                transform="rotate(-90 100 100)"
              />
            )
            offset += len
            return el
          })}
        <text x="100" y="92" textAnchor="middle" className="donut-cur">
          KES
        </text>
        <text x="100" y="116" textAnchor="middle" className="donut-total">
          {short(Math.round(props.total))}
        </text>
        <text x="100" y="136" textAnchor="middle" className="donut-cap">
          {props.caption}
        </text>
      </svg>
      <ul className="legend">
        {props.parts.map((part) => (
          <li key={part.id}>
            <span className="swatch" style={{ background: part.color }} />
            <span>{part.label}</span>
            <span className="muted">{props.total ? Math.round((100 * part.value) / props.total) : 0}%</span>
            <strong>{fmt(part.value)}</strong>
          </li>
        ))}
      </ul>
    </div>
  )
}

function TopProducts(p: ModuleProps) {
  const totals: Record<string, number> = {}
  for (const t of p.book.tx)
    if (!t.void && t.type === 'sale')
      for (const l of t.lines || []) totals[l.item] = (totals[l.item] || 0) + num(l.qty) * num(l.price)
  const tops = p.book.items
    .map((i) => ({ ...i, total: totals[i.id] || 0 }))
    .filter((i) => i.total > 0)
    .sort((a, b) => b.total - a.total)
    .slice(0, 5)
  if (!tops.length) return <p className="muted">Your bestsellers will appear after your first sales.</p>
  return (
    <>
      {tops.map((i, j) => (
        <div className="health-row" key={i.id}>
          <span>
            <small className="mr-4 opacity-50">0{j + 1}</small>
            {i.name}
          </span>
          <strong>{fmt(i.total)}</strong>
        </div>
      ))}
    </>
  )
}

/** First-run choice: shows only the modules this kind of business usually needs. */
function TypePicker(p: ModuleProps) {
  const [error, E] = useState('')
  return (
    <Panel title="What kind of business is this?">
      <p className="muted">We’ll show the tools your kind of business needs and hide the rest. Change it any time in Settings.</p>
      {error && (
        <p role="alert" className="notice error">
          {error}
        </p>
      )}
      <div className="type-grid">
        {BUSINESS_TYPES.map((t) => (
          <button
            key={t.id}
            type="button"
            className="type-card"
            disabled={p.busy}
            onClick={async () => {
              E('')
              try {
                await p.mutate((b) => {
                  b.settings.businessType = t.id
                  b.settings.modules = modulesFor(t.id)
                }, t.name + ' set up')
              } catch (e) {
                E(e instanceof Error ? e.message : 'Could not save.')
              }
            }}
          >
            <strong>{t.name}</strong>
            <small className="muted">{t.blurb}</small>
          </button>
        ))}
      </div>
    </Panel>
  )
}

/** What the numbers say, in plain words, each linking to where to act. */
function Insights(p: ModuleProps) {
  const list = advice(p.book, p.R)
  if (!list.length) return null
  return (
    <section className="card insights" aria-label="Insights">
      <h2>What your numbers say</h2>
      <ul>
        {list.map((a, i) => (
          <li key={i} className={a.tone}>
            <button type="button" onClick={() => p.go(a.go)}>
              {a.text}
            </button>
          </li>
        ))}
      </ul>
    </section>
  )
}
