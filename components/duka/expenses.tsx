'use client'

import { useMemo, useState } from 'react'
import type { Book, ModuleProps, RecordData } from '@/lib/duka/types'
import { EXP, addDaysStr, addTx, balOf, fmt, lockCheck, num, payAcc, payOpts, plNums, r2, todayStr, uid } from '@/lib/duka/engine'
import { makeReport } from '@/lib/duka/reports'
import { exportPDF } from '@/lib/duka/exports'
import { EVERY } from '@/lib/duka/money'
import { assetsOf, dueDepreciation, dueExpenses, postDueExpenses } from '@/lib/duka/assets'
import { Action, DataTable, Grid, Input, Panel, Select } from './operations'

const td = 'border-b p-3 tabular-nums'
const catOpts = Object.entries(EXP).map(([k, v]: [string, any]) => [k, v[1]])
function useRun(busy: boolean) {
  const [error, E] = useState('')
  const [working, W] = useState(false)
  return {
    disabled: busy || working,
    error: error ? (
      <p role="alert" className="notice error">
        {error}
      </p>
    ) : null,
    run: async (fn: () => Promise<void>) => {
      E('')
      W(true)
      try {
        await fn()
      } catch (e) {
        E(e instanceof Error ? e.message : 'Could not save. Try again.')
      } finally {
        W(false)
      }
    },
  }
}
const cashOpts = (b: Book) => payOpts(b)

export function RecurringExpenses(p: ModuleProps) {
  const [cat, C] = useState('rent')
  const [amount, A] = useState('')
  const [pay, P] = useState('bank')
  const [every, V] = useState('month')
  const [next, N] = useState(todayStr())
  const [note, Note] = useState('')
  const a = useRun(p.busy)
  const list = p.book.recurringExp || []
  const due = dueExpenses(p.book)
  return (
    <div className="space-y-6">
      <Panel title="Recurring expenses">
        <p className="text-sm muted">Rent, salaries paid in cash, internet, licences: set them once and post them when they fall due.</p>
        {due.length > 0 && (
          <div className="notice">
            <span>{due.length} expense(s) due to post.</span>
            <Action
              disabled={a.disabled}
              onClick={() =>
                a.run(async () => {
                  let n = 0
                  await p.mutate((b) => {
                    n = postDueExpenses(b)
                  }, 'Recurring expenses posted')
                  p.notify(`${n} expense(s) posted.`)
                })
              }
            >
              Post due expenses
            </Action>
          </div>
        )}
        <Grid>
          <Select label="Expense category" value={cat} options={catOpts} onChange={(e: any) => C(e.target.value)} />
          <Input label="Amount (KES)" type="number" min="0" step="any" value={amount} onChange={(e: any) => A(e.target.value)} />
          <Select label="Paid from" value={pay} options={cashOpts(p.book)} onChange={(e: any) => P(e.target.value)} />
          <Select label="How often" value={every} options={EVERY} onChange={(e: any) => V(e.target.value)} />
          <Input label="Next date" type="date" value={next} onChange={(e: any) => N(e.target.value)} />
          <Input label="Note (optional)" value={note} placeholder="e.g. Shop rent, Safaricom Home" onChange={(e: any) => Note(e.target.value)} />
        </Grid>
        {a.error}
        <Action
          disabled={a.disabled}
          onClick={() =>
            a.run(async () => {
              if (!(num(amount) > 0)) throw Error('Enter the amount.')
              if (!next) throw Error('Choose the next date.')
              await p.mutate((b) => {
                if (!payOpts(b).some((x) => x[0] === pay)) throw Error('Choose a valid payment account.')
                b.recurringExp = [...(b.recurringExp || []), { id: uid(), cat, amount: r2(num(amount)), pay, every, next, note: note.trim(), active: true }]
              }, 'Recurring expense saved')
              A('')
              Note('')
            })
          }
        >
          Save recurring expense
        </Action>
      </Panel>
      {list.length > 0 && (
        <Panel title="Schedules">
          <DataTable head={['Expense', 'Amount', 'How often', 'Next', 'Paid from', '']}>
            {list.map((r: RecordData) => (
              <tr key={r.id}>
                <td className={td}>
                  {EXP[r.cat]?.[1]}
                  {r.note && <small className="block muted">{r.note}</small>}
                </td>
                <td className={td}>{fmt(r.amount)}</td>
                <td className={td}>{EVERY.find((x) => x[0] === r.every)?.[1]}</td>
                <td className={td}>{r.active === false ? 'Paused' : r.next}</td>
                <td className={td}>{payOpts(p.book).find((x) => x[0] === r.pay)?.[1] || r.pay}</td>
                <td className={td}>
                  <span className="flex gap-2">
                    <Action
                      disabled={a.disabled}
                      onClick={() =>
                        a.run(() =>
                          p.mutate((b) => {
                            const x = (b.recurringExp || []).find((y: RecordData) => y.id === r.id)
                            if (x) x.active = x.active === false
                          }, r.active === false ? 'Schedule resumed' : 'Schedule paused'),
                        )
                      }
                    >
                      {r.active === false ? 'Resume' : 'Pause'}
                    </Action>
                    <Action
                      disabled={a.disabled}
                      onClick={() =>
                        a.run(async () => {
                          if (!window.confirm('Delete this schedule? Expenses already posted stay in your books.')) return
                          await p.mutate((b) => {
                            b.recurringExp = (b.recurringExp || []).filter((y: RecordData) => y.id !== r.id)
                          }, 'Schedule deleted')
                        })
                      }
                    >
                      Delete
                    </Action>
                  </span>
                </td>
              </tr>
            ))}
          </DataTable>
        </Panel>
      )}
    </div>
  )
}

/** Petty cash is a payment account of its own: top it up, spend from it, count it. */
export function PettyCash(p: ModuleProps) {
  const petty = p.book.payaccs.find((x) => x.petty)
  const a = useRun(p.busy)
  const [amount, A] = useState('')
  const [from, F] = useState('cash')
  const [cat, C] = useState('other')
  const [spend, S] = useState('')
  const [note, N] = useState('')
  const [counted, K] = useState('')
  if (!petty)
    return (
      <Panel title="Petty cash">
        <p>Keep small office and shop spending (airtime, transport, cleaning) in a separate float, so it never mixes with till cash.</p>
        {a.error}
        <Action
          disabled={a.disabled}
          onClick={() =>
            a.run(() =>
              p.mutate((b) => {
                const used = new Set([...b.payaccs.map((x) => x.code), ...b.coa.map((x) => x.code), '1000', '1010', '1020', '1100', '1150', '1200', '1350', '1500', '1590'])
                let code = 1030
                while (used.has(String(code)) && code < 1099) code++
                b.payaccs.push({ id: 'petty', name: 'Petty cash', code: String(code), petty: true })
              }, 'Petty cash set up'),
            )
          }
        >
          Set up petty cash
        </Action>
      </Panel>
    )
  const balance = r2(balOf(p.R, petty.code))
  const moves = p.R.J.filter((e) => (e.lines || []).some((l: any) => l.acc === petty.code))
    .slice(-30)
    .reverse()
  return (
    <div className="space-y-6">
      <Panel title={`Petty cash · ${fmt(balance)}`}>
        <div className="grid grid-cols-1 gap-6 xl:grid-cols-3">
          <div className="space-y-3">
            <h3 className="font-semibold">Top up</h3>
            <Input label="Amount (KES)" type="number" min="0" step="any" value={amount} onChange={(e: any) => A(e.target.value)} />
            <Select label="From" value={from} options={payOpts(p.book).filter((x) => x[0] !== petty.id)} onChange={(e: any) => F(e.target.value)} />
            <Action
              disabled={a.disabled}
              onClick={() =>
                a.run(async () => {
                  const n = num(amount)
                  if (!(n > 0)) throw Error('Enter the amount.')
                  await p.mutate((b) => {
                    lockCheck(b, todayStr())
                    addTx(b, {
                      type: 'journal',
                      memo: 'Petty cash top-up',
                      lines: [
                        { acc: petty.code, dr: n, cr: 0 },
                        { acc: payAcc(b, from), dr: 0, cr: n },
                      ],
                    })
                  }, 'Petty cash topped up')
                  A('')
                })
              }
            >
              Top up petty cash
            </Action>
          </div>
          <div className="space-y-3">
            <h3 className="font-semibold">Spend</h3>
            <Select label="Expense category" value={cat} options={catOpts} onChange={(e: any) => C(e.target.value)} />
            <Input label="Amount (KES)" type="number" min="0" step="any" value={spend} onChange={(e: any) => S(e.target.value)} />
            <Input label="What for" value={note} placeholder="e.g. boda to supplier" onChange={(e: any) => N(e.target.value)} />
            <Action
              disabled={a.disabled}
              onClick={() =>
                a.run(async () => {
                  const n = num(spend)
                  if (!(n > 0)) throw Error('Enter the amount.')
                  if (!note.trim()) throw Error('Say what it was for.')
                  if (n > balance + 0.005 && !window.confirm('This is more than the petty cash balance. Record it anyway?')) return
                  await p.mutate((b) => {
                    lockCheck(b, todayStr())
                    addTx(b, { type: 'expense', cat, amount: n, pay: petty.id, note: note.trim(), tag: 'petty cash' })
                  }, 'Petty cash expense saved')
                  S('')
                  N('')
                })
              }
            >
              Record spending
            </Action>
          </div>
          <div className="space-y-3">
            <h3 className="font-semibold">Count</h3>
            <Input label="Cash in the petty cash box (KES)" type="number" min="0" step="any" value={counted} onChange={(e: any) => K(e.target.value)} />
            {counted !== '' && <p>Difference: {fmt(num(counted) - balance)}</p>}
            <Action
              disabled={a.disabled || counted === ''}
              onClick={() =>
                a.run(async () => {
                  const diff = r2(num(counted) - balance)
                  if (!diff) {
                    p.notify('Petty cash matches the books.')
                    K('')
                    return
                  }
                  if (!window.confirm(`Record a ${diff < 0 ? 'shortage' : 'surplus'} of ${fmt(Math.abs(diff))}?`)) return
                  await p.mutate((b) => {
                    lockCheck(b, todayStr())
                    addTx(b, { type: 'cashdiff', amount: diff, acc: petty.code, note: 'Petty cash count' })
                  }, 'Petty cash counted')
                  K('')
                })
              }
            >
              Save count
            </Action>
          </div>
        </div>
        {a.error}
      </Panel>
      <Panel title="Recent petty cash movements">
        {moves.length ? (
          <DataTable head={['Date', 'Reference', 'Details', 'In', 'Out']}>
            {moves.map((e, i) => {
              const l = e.lines.find((x: any) => x.acc === petty.code)
              return (
                <tr key={i}>
                  <td className={td}>{e.date}</td>
                  <td className={td}>{e.no}</td>
                  <td className={td}>{e.memo}</td>
                  <td className={td}>{num(l.dr) ? fmt(l.dr) : ''}</td>
                  <td className={td}>{num(l.cr) ? fmt(l.cr) : ''}</td>
                </tr>
              )
            })}
          </DataTable>
        ) : (
          <p className="muted">No movements yet. Top up to start.</p>
        )}
      </Panel>
    </div>
  )
}

export function FixedAssets(p: ModuleProps) {
  const assets = useMemo(() => assetsOf(p.book), [p.book])
  const due = useMemo(() => dueDepreciation(p.book), [p.book])
  const a = useRun(p.busy)
  const [name, Nm] = useState('')
  const [cost, C] = useState('')
  const [life, L] = useState('36')
  const [salvage, S] = useState('0')
  const [pay, P] = useState('bank')
  const [supplier, Su] = useState('')
  const [date, D] = useState(todayStr())
  const [sell, Sell] = useState<RecordData | null>(null)
  return (
    <div className="space-y-6">
      <Panel title="Fixed assets">
        <p className="text-sm muted">
          Fridges, shelves, a motorbike, a computer: things that last years are assets, not expenses. Their cost is spread over
          their useful life as monthly depreciation.
        </p>
        {due.length > 0 && (
          <div className="notice">
            <span>
              Depreciation for {due.length} month(s) is due · {fmt(due.reduce((s, m) => s + m.lines.reduce((t, l) => t + l.amount, 0), 0))}
            </span>
            <Action
              disabled={a.disabled}
              onClick={() =>
                a.run(() =>
                  p.mutate((b) => {
                    for (const m of dueDepreciation(b)) {
                      lockCheck(b, m.date)
                      addTx(b, { type: 'depr', month: m.month, lines: m.lines }, m.date)
                    }
                  }, 'Depreciation posted'),
                )
              }
            >
              Post depreciation
            </Action>
          </div>
        )}
        {assets.length > 0 && (
          <DataTable head={['Asset', 'Bought', 'Cost', 'Per month', 'Depreciated', 'Book value', '']}>
            {assets.map((x) => (
              <tr key={x.id}>
                <td className={td}>
                  {x.name}
                  <small className="block muted">
                    {x.no} · {x.life} months
                  </small>
                </td>
                <td className={td}>{x.date}</td>
                <td className={td}>{fmt(x.cost)}</td>
                <td className={td}>{fmt(x.monthly)}</td>
                <td className={td}>{fmt(x.accum)}</td>
                <td className={td}>{x.disposed ? 'Disposed ' + x.disposed : fmt(x.nbv)}</td>
                <td className={td}>{!x.disposed && <Action onClick={() => Sell({ ...x, amount: '', pay: 'cash' })}>Sell / scrap</Action>}</td>
              </tr>
            ))}
          </DataTable>
        )}
      </Panel>
      {sell && (
        <Panel title={`Sell or scrap: ${sell.name}`}>
          <p className="text-sm muted">
            Book value {fmt(sell.nbv)}. Post any depreciation that is due first. Selling for more than book value is a gain, less is a loss.
          </p>
          <Grid>
            <Input label="Sold for (KES, 0 if scrapped)" type="number" min="0" step="any" value={sell.amount} onChange={(e: any) => Sell({ ...sell, amount: e.target.value })} />
            <Select label="Money received into" value={sell.pay} options={payOpts(p.book)} onChange={(e: any) => Sell({ ...sell, pay: e.target.value })} />
          </Grid>
          {a.error}
          <div className="flex gap-2">
            <Action
              disabled={a.disabled}
              onClick={() =>
                a.run(async () => {
                  if (num(sell.amount) < 0) throw Error('The amount cannot be negative.')
                  await p.mutate((b) => {
                    lockCheck(b, todayStr())
                    const x = assetsOf(b).find((y) => y.id === sell.id)
                    if (!x || x.disposed) throw Error('This asset is already disposed.')
                    addTx(b, { type: 'assetsale', asset: x.id, name: x.name, cost: x.cost, accum: x.accum, amount: r2(num(sell.amount)), pay: sell.pay })
                  }, 'Asset disposed')
                  Sell(null)
                })
              }
            >
              Record sale / disposal
            </Action>
            <Action onClick={() => Sell(null)}>Cancel</Action>
          </div>
        </Panel>
      )}
      <Panel title="Add an asset">
        <Grid>
          <Input label="What is it" value={name} placeholder="e.g. Display fridge" onChange={(e: any) => Nm(e.target.value)} />
          <Input label="Cost (KES)" type="number" min="0" step="any" value={cost} onChange={(e: any) => C(e.target.value)} />
          <Input label="Date bought" type="date" value={date} max={todayStr()} onChange={(e: any) => D(e.target.value)} />
          <Input label="Useful life (months)" type="number" min="1" step="1" value={life} onChange={(e: any) => L(e.target.value)} />
          <Input label="Value at the end (KES)" type="number" min="0" step="any" value={salvage} onChange={(e: any) => S(e.target.value)} />
          <Select label="Paid from" value={pay} options={payOpts(p.book, 'Supplier credit (pay later)')} onChange={(e: any) => P(e.target.value)} />
          {pay === 'credit' && <Input label="Supplier" value={supplier} onChange={(e: any) => Su(e.target.value)} />}
        </Grid>
        {a.error}
        <Action
          disabled={a.disabled}
          onClick={() =>
            a.run(async () => {
              if (!name.trim()) throw Error('Say what the asset is.')
              if (!(num(cost) > 0)) throw Error('Enter the cost.')
              if (!(num(life) >= 1)) throw Error('Useful life must be at least one month.')
              if (num(salvage) < 0 || num(salvage) >= num(cost)) throw Error('The end value must be less than the cost.')
              if (pay === 'credit' && !supplier.trim()) throw Error('Enter the supplier name.')
              await p.mutate((b) => {
                lockCheck(b, date)
                addTx(
                  b,
                  { type: 'asset', name: name.trim(), amount: r2(num(cost)), life: Math.round(num(life)), salvage: r2(num(salvage)), pay, ...(pay === 'credit' ? { supplier: supplier.trim() } : {}) },
                  date,
                )
              }, 'Asset added')
              Nm('')
              C('')
            })
          }
        >
          Add asset
        </Action>
      </Panel>
    </div>
  )
}

/** Year-end close: checks, the year's results, then the year is locked and recorded.
    Profit stays in the books as retained earnings, shown separately on the balance sheet. */
export function YearEnd(p: ModuleProps) {
  const closed = ((p.book.yearEnds || []) as RecordData[]).slice().sort((a, z) => (a.end < z.end ? -1 : 1))
  const lastEnd = closed.at(-1)?.end as string | undefined
  const thisYear = Number(todayStr().slice(0, 4))
  const [end, E] = useState(lastEnd ? `${Number(lastEnd.slice(0, 4)) + 1}${lastEnd.slice(4)}` : `${thisYear - 1}-12-31`)
  const a = useRun(p.busy)
  const start = lastEnd ? addDaysStr(lastEnd, 1) : addDaysStr(end, -364)
  const pl = plNums(p.book, p.R, start, end)
  const depr = dueDepreciation(p.book).filter((m) => m.date <= end).length
  const exp = dueExpenses(p.book, end).length
  const counted = p.book.tx.some((t) => !t.void && t.type === 'count' && t.date <= end && t.date >= addDaysStr(end, -45))
  const reconciled = (p.book.recs || []).some((r: RecordData) => r.done && String(r.date || '') >= addDaysStr(end, -45))
  const checks: [boolean, string][] = [
    [!depr, depr ? `Depreciation for ${depr} month(s) up to the year end is not posted (Banking → Fixed assets).` : 'Depreciation is posted.'],
    [!exp, exp ? `${exp} recurring expense(s) dated before the year end are not posted (Banking → Recurring expenses).` : 'Recurring expenses are posted.'],
    [counted, counted ? 'A stocktake was posted near the year end.' : 'No stocktake near the year end. Counting stock first makes the profit figure reliable (Inventory → Stocktake).'],
    [reconciled, reconciled ? 'Bank or M-Pesa was reconciled near the year end.' : 'No bank or M-Pesa reconciliation near the year end (Banking → Reconcile).'],
  ]
  const future = end >= todayStr()
  return (
    <Panel title="Close the financial year">
      <p className="text-sm muted">
        Closing a year locks every entry up to the year end so the figures you report cannot change, and records the year’s
        result. The profit stays in the business as retained earnings.
      </p>
      <Grid>
        <Input label="Year end date" type="date" value={end} max={todayStr()} onChange={(e: any) => E(e.target.value)} />
      </Grid>
      <DataTable head={['', 'Before you close']}>
        {checks.map(([ok, text], i) => (
          <tr key={i}>
            <td className={td}>{ok ? '✓' : '!'}</td>
            <td className={td + (ok ? '' : ' text-[var(--warn)]')}>{text}</td>
          </tr>
        ))}
      </DataTable>
      <DataTable head={[`${start} to ${end}`, 'KES']}>
        {[
          ['Sales', pl.sales],
          ['Cost of sales', pl.cogs],
          ['Gross profit', pl.gp],
          ['Other income', pl.oinc],
          ['Expenses', pl.exp],
          ['Net profit', pl.net],
        ].map(([k, v]) => (
          <tr key={k as string} className={k === 'Net profit' ? 'font-semibold' : ''}>
            <td className={td}>{k}</td>
            <td className={td}>{fmt(v as number)}</td>
          </tr>
        ))}
      </DataTable>
      {a.error}
      <div className="flex flex-wrap gap-2">
        <Action onClick={() => exportPDF(p.book, makeReport(p.book, 'pl', { from: start, to: end }, p.R))}>Profit and loss (PDF)</Action>
        <Action onClick={() => exportPDF(p.book, makeReport(p.book, 'bs', { asAt: end }, p.R))}>Balance sheet (PDF)</Action>
        <Action
          disabled={a.disabled || future || (!!lastEnd && end <= lastEnd)}
          onClick={() =>
            a.run(async () => {
              if (!window.confirm(`Close the year to ${end}? Entries on or before this date will be locked.${checks.some((c) => !c[0]) ? ' Some checks above are not done.' : ''}`)) return
              await p.mutate((b) => {
                b.yearEnds = [...(b.yearEnds || []), { id: uid(), start, end, net: r2(pl.net), sales: r2(pl.sales), closedAt: Date.now() }]
                if (!b.settings.lock || b.settings.lock < end) b.settings.lock = end
              }, 'Year closed')
            })
          }
        >
          Close the year to {end}
        </Action>
      </div>
      {closed.length > 0 && (
        <DataTable head={['Year', 'Sales', 'Net profit', 'Closed on', '']}>
          {closed
            .slice()
            .reverse()
            .map((y, i) => (
              <tr key={y.id}>
                <td className={td}>
                  {y.start} to {y.end}
                </td>
                <td className={td}>{fmt(y.sales)}</td>
                <td className={td}>{fmt(y.net)}</td>
                <td className={td}>{new Date(y.closedAt).toLocaleDateString('en-KE')}</td>
                <td className={td}>
                  {i === 0 && (
                    <Action
                      disabled={a.disabled}
                      onClick={() =>
                        a.run(async () => {
                          if (!window.confirm('Reopen this year? Its entries can be changed again.')) return
                          await p.mutate((b) => {
                            b.yearEnds = (b.yearEnds || []).filter((x: RecordData) => x.id !== y.id)
                            const prev = (b.yearEnds || []).map((x: RecordData) => x.end).sort().at(-1)
                            b.settings.lock = prev || ''
                          }, 'Year reopened')
                        })
                      }
                    >
                      Reopen
                    </Action>
                  )}
                </td>
              </tr>
            ))}
        </DataTable>
      )}
    </Panel>
  )
}
