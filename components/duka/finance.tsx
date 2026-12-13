'use client'

import { useEffect, useRef, useState } from 'react'
import { X } from 'lucide-react'
import type { Book, ModuleProps, RecordData } from '@/lib/duka/types'
import {
  accounts,
  addDaysStr,
  addTx,
  cashCodes,
  fmt2,
  itemById,
  lockCheck,
  num,
  payAcc,
  payOpts,
  r2,
  replay,
  todayStr,
  uid,
  validateStock,
} from '@/lib/duka/engine'
import { clearedKeys, dueRecurring, EVERY, expiryLots, nextDate, recLines } from '@/lib/duka/money'
import { Action, checkLines, DataTable, Grid, Input, Lines, Panel, Select, type Line } from './operations'

const td = 'border-b p-3 tabular-nums'
const linesTotal = (lines: RecordData[]) => r2(lines.reduce((a, l) => a + num(l.qty) * num(l.price), 0))

function useRun(p: ModuleProps) {
  const [error, E] = useState('')
  const [working, W] = useState(false)
  return {
    disabled: p.busy || working,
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
function positive(n: number, label = 'Amount') {
  if (!Number.isFinite(n) || n <= 0) throw Error(label + ' must be above zero.')
}
function checkPay(b: Book, pay: string) {
  if (!payOpts(b).some((x) => x[0] === pay)) throw Error('Choose a valid payment account.')
}
function PaySelect({ book, value, onChange, label = 'Payment account' }: { book: Book; value: string; onChange: (v: string) => void; label?: string }) {
  return <Select label={label} value={value} options={payOpts(book)} onChange={(e: any) => onChange(e.target.value)} />
}
function Customers({ book, id }: { book: Book; id: string }) {
  return (
    <datalist id={id}>
      {book.contacts
        .filter((c) => c.role !== 'supplier')
        .map((c) => (
          <option key={c.id} value={c.name} />
        ))}
    </datalist>
  )
}
const named = (s: string) => {
  const n = s.trim()
  if (!n || n.toLowerCase() === 'walk-in') throw Error('Enter a named customer.')
  return n
}

/* ---------------- Lipa Pole Pole (lay-by) ---------------- */
export function Laybys(p: ModuleProps) {
  const { book, R, mutate } = p
  const a = useRun(p)
  const [customer, C] = useState('')
  const [lines, L] = useState<Line[]>([])
  const [deposit, Dep] = useState('')
  const [pay, P] = useState('cash')
  const [due, Due] = useState(addDaysStr(todayStr(), 30))
  const [wh, W] = useState(book.whs[0]?.id || '')
  const [act, Act] = useState<{ id: string; kind: 'pay' | 'cancel' } | null>(null)
  const [amount, A] = useState('')
  const [fee, Fee] = useState('')
  const kind = act?.kind
  const open = (book.laybys || []).filter((l: RecordData) => l.status === 'open')
  const closed = (book.laybys || []).filter((l: RecordData) => l.status !== 'open').slice(-10).reverse()
  const paid = (id: string) => r2(num(R.layPaid[id]))
  const reserved: Record<string, number> = {}
  open.forEach((l: RecordData) => l.lines.forEach((x: RecordData) => (reserved[x.item] = (reserved[x.item] || 0) + num(x.qty))))
  const total = linesTotal(lines)

  return (
    <div className="space-y-6">
      {a.error}
      <Panel title="Start a Lipa Pole Pole plan">
        <p className="muted text-sm">
          The customer picks goods and pays in instalments. Deposits are held as a liability until they collect the goods,
          and the sale is recorded on collection.
        </p>
        <Grid>
          <Input label="Customer" list="layby-customers" value={customer} onChange={(e: any) => C(e.target.value)} />
          <Customers book={book} id="layby-customers" />
          <Input label="Collect by" type="date" value={due} onChange={(e: any) => Due(e.target.value)} />
          <Select label="Stock location" value={wh} options={book.whs.map((w) => [w.id, w.name])} onChange={(e: any) => W(e.target.value)} />
          <Input label="First deposit (KES)" type="number" min="0" step="any" value={deposit} onChange={(e: any) => Dep(e.target.value)} />
          <PaySelect book={book} value={pay} onChange={P} label="Deposit paid by" />
        </Grid>
        <Lines book={book} lines={lines} setLines={L} />
        <p className="text-lg font-semibold">Plan total {fmt2(total)}</p>
        <Action
          className="btn primary rounded-lg px-4 py-2 font-medium disabled:opacity-50"
          disabled={a.disabled}
          onClick={() =>
            a.run(async () => {
              await mutate((b) => {
                const name = named(customer)
                checkLines(b, lines)
                checkPay(b, pay)
                if (!b.whs.some((w) => w.id === wh)) throw Error('Choose a valid stock location.')
                const dep = num(deposit)
                if (dep < 0) throw Error('Deposit cannot be negative.')
                if (dep > linesTotal(lines) + 0.005) throw Error('The deposit is more than the plan total.')
                if (due < todayStr()) throw Error('The collection date has passed.')
                const id = uid()
                b.laybys.push({
                  id,
                  no: 'LB' + String((b.laybys.length || 0) + 1).padStart(4, '0'),
                  customer: name,
                  lines: structuredClone(lines),
                  total: linesTotal(lines),
                  wh,
                  due,
                  date: todayStr(),
                  ts: Date.now(),
                  status: 'open',
                })
                if (dep > 0) addTx(b, { type: 'laydep', layby: id, customer: name, amount: dep, pay })
              }, 'Lipa Pole Pole plan started')
              L([])
              Dep('')
              C('')
            })
          }
        >
          Start plan
        </Action>
      </Panel>

      <Panel title="Open plans">
        <DataTable head={['Plan', 'Customer', 'Goods', 'Total', 'Paid', 'Balance', 'Collect by', 'Actions']}>
          {open.map((l: RecordData) => {
            const bal = r2(l.total - paid(l.id))
            const late = l.due < todayStr()
            return (
              <tr key={l.id}>
                <td className={td}>{l.no}</td>
                <td className={td}>{l.customer}</td>
                <td className={td}>
                  {l.lines.map((x: RecordData) => `${itemById(book, x.item)?.name || x.item} × ${x.qty}`).join(', ')}
                </td>
                <td className={td}>{fmt2(l.total)}</td>
                <td className={td}>{fmt2(paid(l.id))}</td>
                <td className={td}>
                  <span className={'badge ' + (bal <= 0.005 ? 'paid' : 'pending')}>{bal <= 0.005 ? 'Fully paid' : fmt2(bal)}</span>
                </td>
                <td className={td}>
                  {l.due}
                  {late && <small className="block warning">Past date</small>}
                </td>
                <td className={td}>
                  <div className="flex flex-wrap gap-2">
                    {bal > 0.005 && (
                      <Action onClick={() => (Act({ id: l.id, kind: 'pay' }), A(String(bal)))}>Add payment</Action>
                    )}
                    {bal <= 0.005 && (
                      <Action
                        disabled={a.disabled}
                        onClick={() =>
                          a.run(async () => {
                            await mutate((b) => {
                              const x = b.laybys.find((y: RecordData) => y.id === l.id)
                              if (!x || x.status !== 'open') throw Error('This plan is no longer open.')
                              const R2 = replay(b)
                              if (num(R2.layPaid[x.id]) + 0.005 < x.total) throw Error('This plan is not fully paid.')
                              validateStock(b, x.lines, x.wh)
                              const sale = addTx(b, {
                                type: 'sale',
                                customer: x.customer,
                                lines: structuredClone(x.lines),
                                wh: x.wh,
                                pay: 'deposit',
                                layby: x.id,
                                note: 'Lipa Pole Pole ' + x.no,
                              })
                              Object.assign(x, { status: 'collected', saleId: sale.id, closedAt: Date.now() })
                            }, 'Goods collected and sale recorded')
                          })
                        }
                      >
                        Hand over goods
                      </Action>
                    )}
                    <Action onClick={() => (Act({ id: l.id, kind: 'cancel' }), A(String(paid(l.id))), Fee(''))}>Cancel</Action>
                  </div>
                  {act?.id === l.id && (
                    <div className="mt-3 grid gap-2 sm:grid-cols-3">
                      <Input
                        label={kind === 'pay' ? 'Payment (KES)' : 'Refund to customer (KES)'}
                        type="number"
                        min="0"
                        step="any"
                        value={amount}
                        onChange={(e: any) => A(e.target.value)}
                      />
                      {kind === 'cancel' && (
                        <Input label="Kept as fee (KES)" type="number" min="0" step="any" value={fee} onChange={(e: any) => Fee(e.target.value)} />
                      )}
                      <PaySelect book={book} value={pay} onChange={P} label={kind === 'pay' ? 'Paid by' : 'Refund from'} />
                      <div className="flex gap-2 self-end">
                        <Action
                          disabled={a.disabled}
                          onClick={() =>
                            a.run(async () => {
                              await mutate(
                                (b) => {
                                  const x = b.laybys.find((y: RecordData) => y.id === l.id)
                                  if (!x || x.status !== 'open') throw Error('This plan is no longer open.')
                                  checkPay(b, pay)
                                  const have = num(replay(b).layPaid[x.id])
                                  if (kind === 'pay') {
                                    positive(num(amount))
                                    if (num(amount) > x.total - have + 0.005) throw Error('This is more than the balance.')
                                    addTx(b, { type: 'laydep', layby: x.id, customer: x.customer, amount: num(amount), pay })
                                  } else {
                                    if (num(amount) < 0 || num(fee) < 0) throw Error('Amounts cannot be negative.')
                                    if (Math.abs(num(amount) + num(fee) - have) > 0.005)
                                      throw Error(`Refund and fee must add up to the ${fmt2(have)} paid.`)
                                    if (have > 0) addTx(b, { type: 'layrefund', layby: x.id, customer: x.customer, amount: num(amount), fee: num(fee), pay })
                                    Object.assign(x, { status: 'cancelled', closedAt: Date.now() })
                                  }
                                },
                                kind === 'pay' ? 'Payment recorded' : 'Plan cancelled',
                              )
                              Act(null)
                            })
                          }
                        >
                          {kind === 'pay' ? 'Save payment' : 'Cancel plan'}
                        </Action>
                        <Action onClick={() => Act(null)}>Close</Action>
                      </div>
                    </div>
                  )}
                </td>
              </tr>
            )
          })}
        </DataTable>
        {!open.length && <p className="muted">No open plans.</p>}
        {Object.keys(reserved).length > 0 && (
          <p className="muted text-sm">
            Set aside for customers:{' '}
            {Object.entries(reserved)
              .map(([id, q]) => `${itemById(book, id)?.name || id} × ${q}`)
              .join(', ')}
            . Keep these out of normal sales.
          </p>
        )}
      </Panel>
      {closed.length > 0 && (
        <Panel title="Recently closed plans">
          <DataTable head={['Plan', 'Customer', 'Total', 'Outcome']}>
            {closed.map((l: RecordData) => (
              <tr key={l.id}>
                <td className={td}>{l.no}</td>
                <td className={td}>{l.customer}</td>
                <td className={td}>{fmt2(l.total)}</td>
                <td className={td}>{l.status === 'collected' ? 'Collected' : 'Cancelled'}</td>
              </tr>
            ))}
          </DataTable>
        </Panel>
      )}
    </div>
  )
}

/* ---------------- Recurring invoices ---------------- */
export function raiseRecurring(b: Book, today = todayStr()) {
  let made = 0
  for (const r of dueRecurring(b, today)) {
    let guard = 0
    while (r.next <= today && (!r.end || r.next <= r.end) && guard++ < 24) {
      validateStock(b, r.lines, r.wh)
      addTx(
        b,
        {
          type: 'sale',
          customer: r.customer,
          lines: structuredClone(r.lines),
          wh: r.wh,
          pay: 'credit',
          inv: true,
          due: addDaysStr(r.next, num(r.terms)),
          recurring: r.id,
          note: r.note || '',
        },
        r.next,
      )
      r.last = r.next
      r.next = nextDate(r.next, r.every)
      made++
    }
    if (r.end && r.next > r.end) r.active = false
  }
  return made
}
export function Recurring(p: ModuleProps) {
  const { book, mutate } = p
  const a = useRun(p)
  const [customer, C] = useState('')
  const [lines, L] = useState<Line[]>([])
  const [every, Every] = useState('month')
  const [start, Start] = useState(todayStr())
  const [end, End] = useState('')
  const [terms, Terms] = useState('14')
  const [wh, W] = useState(book.whs[0]?.id || '')
  const [note, N] = useState('')
  const list: RecordData[] = book.recurring || []
  const due = dueRecurring(book)
  return (
    <div className="space-y-6">
      {a.error}
      {due.length > 0 && (
        <div className="notice flex flex-wrap items-center justify-between gap-3">
          <span>
            {due.length} recurring invoice{due.length === 1 ? ' is' : 's are'} due.
          </span>
          <Action
            disabled={a.disabled}
            onClick={() =>
              a.run(async () => {
                let n = 0
                await mutate((b) => {
                  n = raiseRecurring(b)
                }, 'Recurring invoices raised')
                p.notify(`${n} invoice${n === 1 ? '' : 's'} raised`)
              })
            }
          >
            Raise due invoices
          </Action>
        </div>
      )}
      <Panel title="New recurring invoice">
        <p className="muted text-sm">For rent, subscriptions, school or contract supplies: an invoice is raised for the customer on each date.</p>
        <Grid>
          <Input label="Customer" list="rec-customers" value={customer} onChange={(e: any) => C(e.target.value)} />
          <Customers book={book} id="rec-customers" />
          <Select label="How often" value={every} options={EVERY} onChange={(e: any) => Every(e.target.value)} />
          <Input label="First invoice date" type="date" value={start} onChange={(e: any) => Start(e.target.value)} />
          <Input label="Last invoice date (optional)" type="date" value={end} onChange={(e: any) => End(e.target.value)} />
          <Input label="Payment due after (days)" type="number" min="0" value={terms} onChange={(e: any) => Terms(e.target.value)} />
          <Select label="Stock location" value={wh} options={book.whs.map((w) => [w.id, w.name])} onChange={(e: any) => W(e.target.value)} />
          <Input label="Note on invoice" value={note} onChange={(e: any) => N(e.target.value)} />
        </Grid>
        <Lines book={book} lines={lines} setLines={L} />
        <p className="text-lg font-semibold">Each invoice {fmt2(linesTotal(lines))}</p>
        <Action
          className="btn primary rounded-lg px-4 py-2 font-medium disabled:opacity-50"
          disabled={a.disabled}
          onClick={() =>
            a.run(async () => {
              await mutate((b) => {
                const name = named(customer)
                checkLines(b, lines)
                if (!/^\d{4}-\d{2}-\d{2}$/.test(start)) throw Error('Choose the first invoice date.')
                if (end && end < start) throw Error('The last date is before the first.')
                if (num(terms) < 0) throw Error('Payment days cannot be negative.')
                lockCheck(b, start)
                b.recurring.push({
                  id: uid(),
                  customer: name,
                  lines: structuredClone(lines),
                  every,
                  next: start,
                  end,
                  terms: num(terms),
                  wh,
                  note,
                  active: true,
                  ts: Date.now(),
                })
              }, 'Recurring invoice saved')
              L([])
              C('')
              N('')
            })
          }
        >
          Save schedule
        </Action>
      </Panel>
      <Panel title="Schedules">
        <DataTable head={['Customer', 'Amount', 'How often', 'Next invoice', 'Status', 'Actions']}>
          {list.map((r) => (
            <tr key={r.id}>
              <td className={td}>{r.customer}</td>
              <td className={td}>{fmt2(linesTotal(r.lines))}</td>
              <td className={td}>{EVERY.find((e) => e[0] === r.every)?.[1]}</td>
              <td className={td}>{r.active ? r.next : '—'}</td>
              <td className={td}>
                <span className={'badge ' + (r.active ? 'paid' : 'pending')}>{r.active ? 'Active' : r.end && r.next > r.end ? 'Finished' : 'Paused'}</span>
              </td>
              <td className={td}>
                <div className="flex flex-wrap gap-2">
                  <Action
                    disabled={a.disabled}
                    onClick={() =>
                      a.run(() =>
                        mutate((b) => {
                          const x = b.recurring.find((y: RecordData) => y.id === r.id)
                          if (x) x.active = !x.active
                        }, r.active ? 'Schedule paused' : 'Schedule resumed'),
                      )
                    }
                  >
                    {r.active ? 'Pause' : 'Resume'}
                  </Action>
                  <Action
                    disabled={a.disabled}
                    onClick={() =>
                      a.run(async () => {
                        if (!window.confirm('Delete this schedule? Invoices already raised stay in your books.')) return
                        await mutate((b) => {
                          b.recurring = b.recurring.filter((y: RecordData) => y.id !== r.id)
                        }, 'Schedule deleted')
                      })
                    }
                  >
                    Delete
                  </Action>
                </div>
              </td>
            </tr>
          ))}
        </DataTable>
        {!list.length && <p className="muted">No schedules yet.</p>}
      </Panel>
    </div>
  )
}

/* ---------------- Loans ---------------- */
export function Loans(p: ModuleProps) {
  const { book, R, mutate } = p
  const a = useRun(p)
  const [lender, Lender] = useState('')
  const [amount, A] = useState('')
  const [pay, P] = useState('bank')
  const [date, D] = useState(todayStr())
  const [rate, Rate] = useState('')
  const [months, Months] = useState('')
  const [repay, Repay] = useState<string | null>(null)
  const [principal, Pr] = useState('')
  const [interest, Int] = useState('')
  const loans = book.tx.filter((x) => !x.void && x.type === 'loan')
  const payments = (id: string) => book.tx.filter((x) => !x.void && x.type === 'loanpay' && x.loan === id)
  const owed = loans.reduce((s, l) => s + num(R.loans[l.id]), 0)
  return (
    <div className="space-y-6">
      {a.error}
      <Panel title="Record a loan">
        <p className="muted text-sm">Bank loans, SACCO and chama loans, M-Shwari, KCB M-Pesa or supplier finance. Repayments split into principal and interest.</p>
        <Grid>
          <Input label="Lender" value={lender} onChange={(e: any) => Lender(e.target.value)} placeholder="e.g. KCB, Stima SACCO" />
          <Input label="Amount borrowed (KES)" type="number" min="0" step="any" value={amount} onChange={(e: any) => A(e.target.value)} />
          <PaySelect book={book} value={pay} onChange={P} label="Received into" />
          <Input label="Date received" type="date" value={date} onChange={(e: any) => D(e.target.value)} />
          <Input label="Interest rate (% a year, for reference)" type="number" min="0" step="any" value={rate} onChange={(e: any) => Rate(e.target.value)} />
          <Input label="Term (months)" type="number" min="0" value={months} onChange={(e: any) => Months(e.target.value)} />
        </Grid>
        <Action
          className="btn primary rounded-lg px-4 py-2 font-medium disabled:opacity-50"
          disabled={a.disabled}
          onClick={() =>
            a.run(async () => {
              await mutate((b) => {
                if (!lender.trim()) throw Error('Enter the lender.')
                positive(num(amount))
                checkPay(b, pay)
                addTx(b, { type: 'loan', lender: lender.trim(), amount: num(amount), pay, rate: num(rate), months: num(months) }, date)
              }, 'Loan recorded')
              A('')
              Lender('')
            })
          }
        >
          Save loan
        </Action>
      </Panel>
      <Panel title={`Loans · ${fmt2(owed)} owed`}>
        <DataTable head={['Lender', 'Received', 'Borrowed', 'Repaid', 'Interest paid', 'Balance', 'Actions']}>
          {loans.map((l) => {
            const ps = payments(l.id)
            const bal = r2(num(R.loans[l.id]))
            return (
              <tr key={l.id}>
                <td className={td}>
                  {l.lender}
                  {l.rate ? <small className="block muted">{l.rate}% a year{l.months ? ` · ${l.months} months` : ''}</small> : null}
                </td>
                <td className={td}>{l.date}</td>
                <td className={td}>{fmt2(l.amount)}</td>
                <td className={td}>{fmt2(ps.reduce((s, x) => s + num(x.principal), 0))}</td>
                <td className={td}>{fmt2(ps.reduce((s, x) => s + num(x.interest), 0))}</td>
                <td className={td}>
                  <span className={'badge ' + (bal <= 0.005 ? 'paid' : 'pending')}>{bal <= 0.005 ? 'Cleared' : fmt2(bal)}</span>
                </td>
                <td className={td}>
                  {bal > 0.005 && (
                    <Action
                      onClick={() => {
                        Repay(l.id)
                        Pr('')
                        const monthly = (num(l.rate) / 100 / 12) * bal
                        Int(monthly ? String(r2(monthly)) : '')
                      }}
                    >
                      Repay
                    </Action>
                  )}
                  {repay === l.id && (
                    <div className="mt-3 grid gap-2 sm:grid-cols-3">
                      <Input label="Principal (KES)" type="number" min="0" step="any" value={principal} onChange={(e: any) => Pr(e.target.value)} />
                      <Input label="Interest (KES)" type="number" min="0" step="any" value={interest} onChange={(e: any) => Int(e.target.value)} />
                      <PaySelect book={book} value={pay} onChange={P} label="Paid from" />
                      <div className="flex gap-2">
                        <Action
                          disabled={a.disabled}
                          onClick={() =>
                            a.run(async () => {
                              await mutate((b) => {
                                const pr = num(principal),
                                  int = num(interest)
                                if (pr < 0 || int < 0) throw Error('Amounts cannot be negative.')
                                positive(pr + int, 'Repayment')
                                checkPay(b, pay)
                                if (pr > num(replay(b).loans[l.id]) + 0.005) throw Error('Principal is more than the balance.')
                                addTx(b, { type: 'loanpay', loan: l.id, lender: l.lender, principal: pr, interest: int, pay })
                              }, 'Repayment recorded')
                              Repay(null)
                            })
                          }
                        >
                          Save repayment
                        </Action>
                        <Action onClick={() => Repay(null)}>Close</Action>
                      </div>
                    </div>
                  )}
                </td>
              </tr>
            )
          })}
        </DataTable>
        {!loans.length && <p className="muted">No loans recorded.</p>}
      </Panel>
    </div>
  )
}

/* ---------------- Bank and M-Pesa reconciliation ---------------- */
export function Reconcile(p: ModuleProps) {
  const { book, R, mutate } = p
  const a = useRun(p)
  const names = accounts(book)
  const [acc, Acc] = useState(payAcc(book, 'bank') || '1020')
  const draft = (book.recs || []).find((r: RecordData) => r.acc === acc && !r.done)
  const [date, D] = useState<string>(draft?.date || todayStr())
  const [balance, B] = useState<string>(draft ? String(draft.balance) : '')
  const [ticked, Tick] = useState<Set<string>>(new Set(draft?.cleared || []))
  const done = clearedKeys(book, acc)
  const all = recLines(R, acc, date)
  const open = all.filter((l) => !done.has(l.key))
  const clearedBefore = all.filter((l) => done.has(l.key)).reduce((s, l) => s + l.amount, 0)
  const clearedNow = open.filter((l) => ticked.has(l.key)).reduce((s, l) => s + l.amount, 0)
  const cleared = r2(clearedBefore + clearedNow)
  const bookBal = r2(all.reduce((s, l) => s + l.amount, 0))
  const diff = r2(num(balance) - cleared)
  const history = (book.recs || []).filter((r: RecordData) => r.acc === acc && r.done).slice(-6).reverse()
  function pick(next: string) {
    Acc(next)
    const d = (book.recs || []).find((r: RecordData) => r.acc === next && !r.done)
    D(d?.date || todayStr())
    B(d ? String(d.balance) : '')
    Tick(new Set(d?.cleared || []))
  }
  async function save(finish: boolean) {
    await a.run(async () => {
      if (balance === '' || !Number.isFinite(num(balance))) throw Error('Enter the closing balance on the statement.')
      if (finish && Math.abs(diff) > 0.005) throw Error('The difference must be zero before you finish.')
      await mutate(
        (b) => {
          b.recs = (b.recs || []).filter((r: RecordData) => !(r.acc === acc && !r.done))
          b.recs.push({
            id: uid(),
            acc,
            date,
            balance: num(balance),
            cleared: [...ticked].filter((k) => open.some((l) => l.key === k)),
            done: finish,
            ts: Date.now(),
          })
        },
        finish ? 'Reconciliation finished' : 'Progress saved',
      )
      if (finish) {
        Tick(new Set())
        B('')
      }
    })
  }
  return (
    <div className="space-y-6">
      {a.error}
      <Panel title="Reconcile a statement">
        <p className="muted text-sm">Tick each entry that appears on your bank or M-Pesa statement. When what you ticked matches the statement balance, the account is reconciled.</p>
        <Grid>
          <Select label="Account" value={acc} options={cashCodes(book).map((c) => [c, names[c] || c])} onChange={(e: any) => pick(e.target.value)} />
          <Input label="Statement date" type="date" value={date} onChange={(e: any) => D(e.target.value)} />
          <Input label="Closing balance on statement (KES)" type="number" step="any" value={balance} onChange={(e: any) => B(e.target.value)} />
        </Grid>
        <div className="kpi-row grid gap-3 sm:grid-cols-3">
          <div className="change-box">
            <span className="field-label">Balance in your books</span>
            <strong>{fmt2(bookBal)}</strong>
          </div>
          <div className="change-box">
            <span className="field-label">Ticked (cleared) balance</span>
            <strong>{fmt2(cleared)}</strong>
          </div>
          <div className="change-box">
            <span className="field-label">Difference</span>
            <strong className={Math.abs(diff) > 0.005 && balance !== '' ? 'warning' : ''}>{balance === '' ? '—' : fmt2(diff)}</strong>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Action onClick={() => Tick(new Set(open.map((l) => l.key)))}>Tick all</Action>
          <Action onClick={() => Tick(new Set())}>Untick all</Action>
        </div>
        <DataTable head={['', 'Date', 'Reference', 'Description', 'Money in', 'Money out']}>
          {open.map((l) => (
            <tr key={l.key}>
              <td className={td}>
                <input
                  type="checkbox"
                  aria-label={`Cleared ${l.no}`}
                  checked={ticked.has(l.key)}
                  onChange={(e) => {
                    const n = new Set(ticked)
                    if (e.target.checked) n.add(l.key)
                    else n.delete(l.key)
                    Tick(n)
                  }}
                />
              </td>
              <td className={td}>{l.date}</td>
              <td className={td}>{l.no}</td>
              <td className={td}>{l.memo}</td>
              <td className={td}>{l.amount > 0 ? fmt2(l.amount) : ''}</td>
              <td className={td}>{l.amount < 0 ? fmt2(-l.amount) : ''}</td>
            </tr>
          ))}
        </DataTable>
        {!open.length && <p className="muted">Nothing left to reconcile up to this date.</p>}
        <div className="flex flex-wrap gap-2">
          <Action disabled={a.disabled} onClick={() => save(false)}>
            Save progress
          </Action>
          <Action
            className="btn primary rounded-lg px-4 py-2 font-medium disabled:opacity-50"
            disabled={a.disabled || balance === '' || Math.abs(diff) > 0.005}
            onClick={() => save(true)}
          >
            Finish reconciliation
          </Action>
        </div>
      </Panel>
      {history.length > 0 && (
        <Panel title="Past reconciliations">
          <DataTable head={['Statement date', 'Closing balance', 'Entries cleared', 'Done on']}>
            {history.map((r: RecordData) => (
              <tr key={r.id}>
                <td className={td}>{r.date}</td>
                <td className={td}>{fmt2(r.balance)}</td>
                <td className={td}>{r.cleared.length}</td>
                <td className={td}>{new Date(r.ts).toLocaleDateString('en-KE')}</td>
              </tr>
            ))}
          </DataTable>
        </Panel>
      )}
    </div>
  )
}

/* ---------------- Expiry ---------------- */
export function Expiry(p: ModuleProps) {
  const { book, R } = p
  const [within, Within] = useState('90')
  const lots = expiryLots(book, R).filter((l) => within === 'all' || l.days <= num(within))
  const avg = (id: string) => num(R.avg[id])
  return (
    <Panel title="Expiry dates">
      <p className="muted text-sm">
        Add an expiry date (and batch number) to each line when you buy stock. Stock on hand is matched to the newest
        deliveries first, since the oldest is sold first.
      </p>
      <Select
        label="Show"
        value={within}
        options={[
          ['30', 'Expired or expiring within 30 days'],
          ['90', 'Expired or expiring within 90 days'],
          ['all', 'All dated stock'],
        ]}
        onChange={(e: any) => Within(e.target.value)}
      />
      <DataTable head={['Product', 'Batch', 'Received', 'Expires', 'Quantity', 'Value at cost', 'Status']}>
        {lots.map((l, i) => {
          const it = itemById(book, l.item)
          return (
            <tr key={l.no + l.item + i}>
              <td className={td}>{it?.name || l.item}</td>
              <td className={td}>{l.lot || '—'}</td>
              <td className={td}>
                {l.date} <small className="muted">{l.no}</small>
              </td>
              <td className={td}>{l.exp}</td>
              <td className={td}>
                {l.qty} {it?.unit}
              </td>
              <td className={td}>{fmt2(l.qty * avg(l.item))}</td>
              <td className={td}>
                <span className={'badge ' + (l.days > 30 ? 'paid' : 'pending')}>
                  {l.days < 0 ? `Expired ${-l.days} days ago` : l.days === 0 ? 'Expires today' : `${l.days} days left`}
                </span>
              </td>
            </tr>
          )
        })}
      </DataTable>
      {!lots.length && <p className="muted">No stock is expiring in this window.</p>}
      <p className="muted text-sm">Write off expired stock under Transfer &amp; write-off with the reason “expired”.</p>
    </Panel>
  )
}

/* ---------------- Camera barcode scanning ---------------- */
declare global {
  interface Window {
    BarcodeDetector?: any
  }
}
export function CameraScan({ onCode, onClose }: { onCode: (code: string) => void; onClose: () => void }) {
  const video = useRef<HTMLVideoElement>(null)
  const found = useRef(onCode)
  useEffect(() => {
    found.current = onCode
  })
  const [error, E] = useState('')
  const supported = typeof window !== 'undefined' && !!window.BarcodeDetector
  useEffect(() => {
    if (!supported) return
    let stream: MediaStream | null = null
    let stop = false
    let timer = 0
    const detector = new window.BarcodeDetector({
      formats: ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'code_39', 'qr_code'],
    })
    navigator.mediaDevices
      .getUserMedia({ video: { facingMode: 'environment' }, audio: false })
      .then(async (s) => {
        stream = s
        if (stop || !video.current) return s.getTracks().forEach((t) => t.stop())
        video.current.srcObject = s
        await video.current.play()
        const tick = async () => {
          if (stop || !video.current) return
          try {
            const codes = await detector.detect(video.current)
            if (codes[0]?.rawValue) {
              navigator.vibrate?.(80)
              found.current(codes[0].rawValue)
              return
            }
          } catch {}
          timer = window.setTimeout(tick, 250)
        }
        tick()
      })
      .catch(() => E('Camera access was refused. Allow the camera for this site and try again.'))
    return () => {
      stop = true
      clearTimeout(timer)
      stream?.getTracks().forEach((t) => t.stop())
    }
  }, [supported])
  return (
    <div className="scan-modal" role="dialog" aria-label="Scan a barcode with the camera">
      <div className="scan-box card">
        <div className="flex items-center justify-between">
          <strong>Point the camera at a barcode</strong>
          <button className="icon-btn" aria-label="Close scanner" onClick={onClose}>
            <X size={20} />
          </button>
        </div>
        {supported && !error ? (
          <div className="scan-view">
            <video ref={video} playsInline muted />
            <span className="scan-line" aria-hidden />
          </div>
        ) : (
          <p className="notice">
            {error ||
              'This browser cannot read barcodes with the camera. Use Chrome on Android, or a USB or Bluetooth scanner with the search box.'}
          </p>
        )}
      </div>
    </div>
  )
}
