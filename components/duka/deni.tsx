'use client'

import { useMemo, useState } from 'react'
import { AlarmClock, HandCoins, MessageCircle, Users } from 'lucide-react'
import type { ModuleProps, RecordData } from '@/lib/duka/types'
import { addDaysStr, addTx, daysBetween, fmt, lockCheck, monthStart, num, payOpts, r2, todayStr, uid } from '@/lib/duka/engine'
import { debtors, intlPhone, planDates, planState, reminderText, statement, type Debtor } from '@/lib/duka/deni'
import { EVERY } from '@/lib/duka/money'
import { exportPDF, printReport } from '@/lib/duka/exports'
import { getLang } from '@/lib/duka/i18n'
import { Kpi } from './dashboard'
import { Action, DataTable, Grid, Input, Panel, Select } from './operations'
import { useIntegrations } from './integrations'
import { tenantRequest } from '@/lib/duka/tenant-client'

const td = 'border-b p-3 tabular-nums'
const STATUS: Record<Debtor['status'], [string, string]> = {
  current: ['Current', 'paid'],
  overdue: ['Overdue', 'pending'],
  overlimit: ['Over limit', 'risk-high'],
}
function ago(date: string) {
  if (!date) return 'Never'
  const d = daysBetween(date, todayStr())
  return d <= 0 ? 'Today' : d === 1 ? 'Yesterday' : `${d} days ago`
}
function useRun(busy: boolean) {
  const [error, E] = useState('')
  const [working, W] = useState(false)
  return {
    disabled: busy || working,
    error,
    clear: () => E(''),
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

export function Deni(p: ModuleProps) {
  const list = useMemo(() => debtors(p.book, p.R), [p.book, p.R])
  const [filter, F] = useState('all')
  const [q, Q] = useState('')
  const [open, O] = useState('')
  const owed = r2(list.reduce((s, d) => s + d.balance, 0)),
    overdue = r2(list.reduce((s, d) => s + d.overdue, 0))
  const collected = r2(
    p.book.tx
      .filter((t) => !t.void && t.type === 'receipt' && t.date >= monthStart())
      .reduce((s, t) => s + num(t.amount) + num(t.wht), 0),
  )
  const shown = list.filter(
    (d) =>
      (filter === 'all' ||
        (filter === 'overdue' && d.overdue > 0) ||
        (filter === 'overlimit' && d.status === 'overlimit') ||
        (filter === 'plan' && d.plan)) &&
      (!q || (d.name + ' ' + d.phone).toLowerCase().includes(q.toLowerCase())),
  )
  const buckets = [0, 1, 2, 3].map((i) => r2(list.reduce((s, d) => s + d.buckets[i], 0)))
  const selected = list.find((d) => d.name === open)
  return (
    <div className="space-y-6">
      <div className="kpi-grid">
        <Kpi icon={<HandCoins />} label="Customers owe" value={fmt(owed)} note={`${list.length} customer(s)`} />
        <Kpi icon={<AlarmClock />} label="Overdue" value={fmt(overdue)} note={`${list.filter((d) => d.overdue > 0).length} customer(s)`} />
        <Kpi icon={<Users />} label="On a repayment plan" value={String(list.filter((d) => d.plan).length)} />
        <Kpi icon={<MessageCircle />} label="Collected this month" value={fmt(collected)} />
      </div>
      {selected ? (
        <DebtorView {...p} d={selected} back={() => O('')} />
      ) : (
        <>
          <Panel title="Who owes you">
            <div className="flex flex-wrap items-end gap-4">
              <div className="chips" role="group" aria-label="Filter debts">
                {[
                  ['all', 'All'],
                  ['overdue', 'Overdue'],
                  ['overlimit', 'Over limit'],
                  ['plan', 'On a plan'],
                ].map(([id, label]) => (
                  <button key={id} type="button" className={filter === id ? 'active' : ''} onClick={() => F(id)}>
                    {label}
                  </button>
                ))}
              </div>
              <Input label="Search customers" value={q} onChange={(e: any) => Q(e.target.value)} />
              <BulkRemind {...p} list={list.filter((d) => d.overdue > 0 && intlPhone(d.phone))} />
            </div>
            {shown.length ? (
              <DataTable head={['Customer', 'Outstanding', 'Overdue', 'Last payment', 'Status', '']}>
                {shown.map((d) => (
                  <tr key={d.name}>
                    <td className={td}>
                      <button type="button" className="link-btn font-medium" onClick={() => O(d.name)} data-no-translate>
                        {d.name}
                      </button>
                      {d.phone && <small className="block muted">{d.phone}</small>}
                    </td>
                    <td className={td}>{fmt(d.balance)}</td>
                    <td className={td + (d.overdue ? ' text-[var(--danger)] font-semibold' : '')}>{d.overdue ? fmt(d.overdue) : '—'}</td>
                    <td className={td}>{ago(d.lastPayment)}</td>
                    <td className={td}>
                      <span className={'badge ' + STATUS[d.status][1]}>{STATUS[d.status][0]}</span>
                      {d.plan && (
                        <small className="block muted">{d.plan.behind ? `Plan: behind ${fmt(d.plan.behind)}` : 'Plan: on track'}</small>
                      )}
                    </td>
                    <td className={td}>
                      <Action onClick={() => O(d.name)}>Open</Action>
                    </td>
                  </tr>
                ))}
              </DataTable>
            ) : (
              <p className="muted">{list.length ? 'No customers match.' : 'Nobody owes you money right now. Credit sales and invoices appear here.'}</p>
            )}
          </Panel>
          <Panel title="Debt age">
            <DataTable head={['0–30 days', '31–60 days', '61–90 days', 'Over 90 days', 'Total']}>
              <tr>
                {[...buckets, owed].map((v, i) => (
                  <td key={i} className={td + (i === 3 && v ? ' text-[var(--danger)] font-semibold' : '')}>
                    {fmt(v)}
                  </td>
                ))}
              </tr>
            </DataTable>
            <p className="text-xs muted">
              Age counts from the sale date. A debt is overdue after the customer’s payment terms (30 days when none are set
              on the contact). Customers keeping to a repayment plan are not counted as overdue.
            </p>
          </Panel>
          <TillSetting {...p} />
        </>
      )}
    </div>
  )
}

function TillSetting(p: ModuleProps) {
  const [till, T] = useState(String(p.book.settings.mpesaTill || ''))
  const a = useRun(p.busy)
  return (
    <Panel title="Reminder settings">
      <Grid>
        <Input
          label="M-Pesa till or paybill shown in reminders (optional)"
          value={till}
          placeholder="e.g. 123456"
          onChange={(e: any) => T(e.target.value)}
        />
      </Grid>
      {a.error && <p role="alert" className="notice error">{a.error}</p>}
      <Action
        disabled={a.disabled || till === String(p.book.settings.mpesaTill || '')}
        onClick={() =>
          a.run(async () => {
            if (till && !/^[0-9 #/A-Za-z-]{3,30}$/.test(till)) throw Error('Enter a valid till or paybill number.')
            await p.mutate((b) => {
              b.settings.mpesaTill = till.trim()
            }, 'Reminder settings saved')
          })
        }
      >
        Save
      </Action>
    </Panel>
  )
}

function DebtorView(p: ModuleProps & { d: Debtor; back: () => void }) {
  const { d } = p
  const [from, From] = useState(addDaysStr(todayStr(), -89))
  const [to, To] = useState(todayStr())
  const rep = useMemo(() => statement(p.book, p.R, d.name, from, to), [p.book, p.R, d.name, from, to])
  const phone = intlPhone(d.phone)
  const msg = reminderText(p.book, d, getLang())
  const plans = (p.book.agreements || []).filter((x: any) => x.customer === d.name)
  const conn = useIntegrations(p.businessId)
  const [smsBusy, SmsBusy] = useState(false)
  const [smsNote, SmsNote] = useState('')
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-3">
        <Action onClick={p.back}>← Back to all debts</Action>
      </div>
      <Panel title={d.name}>
        <div className="kpi-grid">
          <div>
            <small className="muted">Outstanding</small>
            <strong className="block text-2xl">{fmt(d.balance)}</strong>
          </div>
          <div>
            <small className="muted">Overdue</small>
            <strong className={'block text-2xl' + (d.overdue ? ' text-[var(--danger)]' : '')}>{fmt(d.overdue)}</strong>
          </div>
          <div>
            <small className="muted">Credit limit</small>
            <strong className="block text-2xl">{d.limit ? fmt(d.limit) : 'No limit'}</strong>
          </div>
          <div>
            <small className="muted">Last payment</small>
            <strong className="block text-2xl">{ago(d.lastPayment)}</strong>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          {phone ? (
            <>
              <a className="btn rounded-lg border px-4 py-2 font-medium" href={`https://wa.me/${phone}?text=${encodeURIComponent(msg)}`} target="_blank" rel="noreferrer">
                Send WhatsApp reminder
              </a>
              <a className="btn rounded-lg border px-4 py-2 font-medium" href={`sms:+${phone}?body=${encodeURIComponent(msg)}`}>
                Send SMS reminder
              </a>
            </>
          ) : (
            <p className="text-sm muted">Add a phone number to this customer in Contacts to send reminders.</p>
          )}
          {phone && conn.sms !== 'off' && (
            <Action
              disabled={smsBusy}
              onClick={async () => {
                SmsBusy(true)
                SmsNote('')
                try {
                  const r = await tenantRequest('sms', p.businessId, { to: [phone], message: msg, kind: 'reminder' })
                  SmsNote(r.sent ? (r.sandbox ? 'Reminder sent to the SMS simulator.' : 'Reminder sent by SMS.') : 'Not delivered: ' + (r.failed?.[0] || ''))
                } catch (e) {
                  SmsNote(e instanceof Error ? e.message : 'SMS failed.')
                } finally {
                  SmsBusy(false)
                }
              }}
            >
              Send SMS now
            </Action>
          )}
          <Action onClick={() => printReport(p.book, rep)}>Print statement</Action>
          <Action onClick={() => exportPDF(p.book, rep)}>Download statement (PDF)</Action>
        </div>
        {smsNote && <p className="notice">{smsNote}</p>}
        <details>
          <summary className="cursor-pointer text-sm muted">Reminder message</summary>
          <p className="mt-2 rounded-lg border p-3 text-sm" data-no-translate>
            {msg}
          </p>
        </details>
      </Panel>
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
        <PaymentForm {...p} />
        <PlanForm {...p} existing={plans.find((x: any) => x.status === 'active')} />
      </div>
      {plans.length > 0 && <Plans {...p} plans={plans} />}
      <Panel title="Statement">
        <Grid>
          <Input label="From date" type="date" value={from} max={to} onChange={(e: any) => From(e.target.value)} />
          <Input label="To date" type="date" value={to} min={from} onChange={(e: any) => To(e.target.value)} />
        </Grid>
        <DataTable head={rep.cols.map((c) => c.t)}>
          {rep.rows.map((r, i) => (
            <tr key={i} className={r.k === 'total' ? 'font-semibold' : ''}>
              {r.c.map((v, j) => (
                <td key={j} className={td} data-no-translate={j === 1 || undefined}>
                  {typeof v === 'number' ? fmt(v) : v}
                </td>
              ))}
            </tr>
          ))}
        </DataTable>
      </Panel>
    </div>
  )
}

function PaymentForm(p: ModuleProps & { d: Debtor }) {
  const opts = payOpts(p.book).filter((o) => o[0] !== 'credit' && o[0] !== 'deposit' && o[0] !== 'split')
  const [amount, A] = useState('')
  const [pay, P] = useState(opts.find((o) => o[0] === 'mpesa')?.[0] || opts[0]?.[0] || 'cash')
  const [date, D] = useState(todayStr())
  const [note, N] = useState('')
  const a = useRun(p.busy)
  return (
    <Panel title="Record a payment">
      <Grid>
        <Input label="Amount (KES)" type="number" min="0" step="any" value={amount} onChange={(e: any) => A(e.target.value)} />
        <Select label="Paid by" value={pay} options={opts} onChange={(e: any) => P(e.target.value)} />
        <Input label="Date" type="date" value={date} max={todayStr()} onChange={(e: any) => D(e.target.value)} />
        <Input label="Note / reference" value={note} placeholder="e.g. M-Pesa code" onChange={(e: any) => N(e.target.value)} />
      </Grid>
      {a.error && <p role="alert" className="notice error">{a.error}</p>}
      <Action
        disabled={a.disabled}
        onClick={() =>
          a.run(async () => {
            const n = num(amount)
            if (!(n > 0)) throw Error('Enter the amount paid.')
            if (n > p.d.balance + 0.005 && !window.confirm('This is more than the balance. Record the extra as credit on their account?')) return
            await p.mutate((b) => {
              lockCheck(b, date)
              if (!payOpts(b).some((o) => o[0] === pay)) throw Error('Select a valid payment account.')
              addTx(b, { type: 'receipt', customer: p.d.name, amount: n, wht: 0, pay, note: note.trim(), allocations: {} }, date)
            }, 'Customer payment saved')
            A('')
            N('')
          })
        }
      >
        Save payment
      </Action>
    </Panel>
  )
}

function PlanForm(p: ModuleProps & { d: Debtor; existing?: RecordData }) {
  const [amount, A] = useState(String(p.d.balance))
  const [each, E] = useState('')
  const [every, V] = useState('week')
  const [start, S] = useState(addDaysStr(todayStr(), 7))
  const [note, N] = useState('')
  const a = useRun(p.busy)
  const preview = num(each) > 0 && num(amount) > 0 ? planDates({ amount: num(amount), installment: num(each), every, start }) : []
  if (p.existing)
    return (
      <Panel title="Repayment plan">
        <p>This customer already has an active plan. Cancel it below to agree a new one.</p>
      </Panel>
    )
  return (
    <Panel title="Agree a repayment plan">
      <p className="text-sm muted">
        Agree instalments with the customer. Payments recorded from the start date count towards the plan, and the reminder
        message follows it.
      </p>
      <Grid>
        <Input label="Amount to repay (KES)" type="number" min="0" step="any" value={amount} onChange={(e: any) => A(e.target.value)} />
        <Input label="Each instalment (KES)" type="number" min="0" step="any" value={each} onChange={(e: any) => E(e.target.value)} />
        <Select label="How often" value={every} options={EVERY.filter((x) => x[0] !== 'year')} onChange={(e: any) => V(e.target.value)} />
        <Input label="First instalment due" type="date" value={start} onChange={(e: any) => S(e.target.value)} />
        <Input label="Note (optional)" value={note} onChange={(e: any) => N(e.target.value)} />
      </Grid>
      {preview.length > 0 && (
        <p className="text-sm">
          {preview.length} instalment(s), last one due {preview[preview.length - 1]}.
        </p>
      )}
      {a.error && <p role="alert" className="notice error">{a.error}</p>}
      <Action
        disabled={a.disabled}
        onClick={() =>
          a.run(async () => {
            if (!(num(amount) > 0) || !(num(each) > 0)) throw Error('Enter the amount and the instalment.')
            if (num(each) > num(amount)) throw Error('The instalment is more than the amount to repay.')
            if (num(amount) > p.d.balance + 0.005) throw Error('The plan is more than what the customer owes.')
            if (preview.length > 260) throw Error('That plan is too long. Raise the instalment.')
            await p.mutate((b) => {
              b.agreements = Array.isArray(b.agreements) ? b.agreements : []
              if (b.agreements.some((x: any) => x.customer === p.d.name && x.status === 'active'))
                throw Error('This customer already has an active plan.')
              b.agreements.push({
                id: uid(),
                customer: p.d.name,
                amount: r2(num(amount)),
                installment: r2(num(each)),
                every,
                start,
                note: note.trim(),
                status: 'active',
                created: todayStr(),
              })
            }, 'Repayment plan agreed')
            E('')
            N('')
          })
        }
      >
        Agree plan
      </Action>
    </Panel>
  )
}

function Plans(p: ModuleProps & { plans: RecordData[] }) {
  const a = useRun(p.busy)
  const set = (id: string, status: string, msg: string) =>
    a.run(async () => {
      await p.mutate((b) => {
        const x = (b.agreements || []).find((x: any) => x.id === id)
        if (!x) throw Error('This plan no longer exists.')
        x.status = status
        x.closed = todayStr()
      }, msg)
    })
  return (
    <Panel title="Repayment plans">
      {a.error && <p role="alert" className="notice error">{a.error}</p>}
      <DataTable head={['Agreed', 'Plan', 'Paid so far', 'Should have paid', 'Next due', 'Status', '']}>
        {[...p.plans].reverse().map((x) => {
          const s = planState(p.book, x)
          return (
            <tr key={x.id}>
              <td className={td}>{x.created}</td>
              <td className={td}>
                {fmt(x.installment)} {EVERY.find((e) => e[0] === x.every)?.[1].toLowerCase()} · {fmt(x.amount)}
                {x.note && <small className="block muted" data-no-translate>{x.note}</small>}
              </td>
              <td className={td}>{fmt(s.paid)}</td>
              <td className={td}>{fmt(s.expected)}</td>
              <td className={td}>{x.status === 'active' && !s.done ? s.next || '—' : '—'}</td>
              <td className={td}>
                {x.status !== 'active' ? (
                  <span className="badge">{x.status === 'done' ? 'Completed' : 'Cancelled'}</span>
                ) : s.done ? (
                  <span className="badge paid">Fully paid</span>
                ) : s.behind ? (
                  <span className="badge pending">Behind {fmt(s.behind)}</span>
                ) : (
                  <span className="badge paid">On track</span>
                )}
              </td>
              <td className={td}>
                {x.status === 'active' &&
                  (s.done ? (
                    <Action disabled={a.disabled} onClick={() => set(x.id, 'done', 'Plan completed')}>
                      Mark completed
                    </Action>
                  ) : (
                    <Action
                      disabled={a.disabled}
                      onClick={() => window.confirm('Cancel this repayment plan? The debt itself stays.') && set(x.id, 'cancelled', 'Plan cancelled')}
                    >
                      Cancel plan
                    </Action>
                  ))}
              </td>
            </tr>
          )
        })}
      </DataTable>
    </Panel>
  )
}

/** One SMS per overdue customer with a phone number, each with their own balance. */
function BulkRemind(p: ModuleProps & { list: Debtor[] }) {
  const conn = useIntegrations(p.businessId)
  const [busy, B] = useState(false)
  const [note, N] = useState('')
  if (conn.sms === 'off' || !p.list.length) return null
  return (
    <div className="space-y-1">
      <Action
        disabled={busy}
        onClick={async () => {
          if (!window.confirm(`Send an SMS reminder to ${p.list.length} overdue customer(s)?`)) return
          B(true)
          N('')
          let sent = 0,
            failed = 0
          for (const d of p.list) {
            try {
              const r = await tenantRequest('sms', p.businessId, { to: [intlPhone(d.phone)], message: reminderText(p.book, d, getLang()), kind: 'reminder' })
              sent += r.sent
              failed += r.failed?.length || 0
            } catch {
              failed++
            }
          }
          N(`${sent} reminder(s) sent${failed ? `, ${failed} failed` : ''}.`)
          B(false)
        }}
      >
        {busy ? 'Sending…' : `SMS all overdue (${p.list.length})`}
      </Action>
      {note && <small className="block">{note}</small>}
    </div>
  )
}
