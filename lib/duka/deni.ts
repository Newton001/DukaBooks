import type { Book, RecordData, Replay, Report } from './types'
import { addDaysStr, daysBetween, num, r2, todayStr } from './engine'
import { nextDate } from './money'

/* Deni: what customers owe on account. Balances come from the ledger replay
   (credit sales, credit notes, payments, opening balances); nothing here posts
   anything except payments recorded through the normal receipt transaction. */

export const DEFAULT_TERMS = 30
export type Debtor = {
  name: string
  phone: string
  balance: number
  overdue: number
  limit: number
  terms: number
  oldest: string
  lastPayment: string
  buckets: [number, number, number, number]
  status: 'current' | 'overdue' | 'overlimit'
  plan?: PlanState
}
export type PlanState = {
  plan: RecordData
  paid: number
  expected: number
  behind: number
  next: string
  done: boolean
}

const contactOf = (b: Book, name: string) => b.contacts.find((c) => c.name === name)
export const termsOf = (b: Book, name: string) => num(contactOf(b, name)?.terms) || DEFAULT_TERMS

/** Payments (and withholding) a customer made on or after a date. */
export function paidSince(b: Book, customer: string, from: string, today = todayStr()) {
  let s = 0
  for (const t of b.tx)
    if (!t.void && t.type === 'receipt' && t.customer === customer && t.date >= from && t.date <= today)
      s += num(t.amount) + num(t.wht)
  return r2(s)
}

/** Instalment dates for a plan, until the agreed amount is covered. */
export function planDates(p: RecordData): string[] {
  const out: string[] = []
  const amount = num(p.amount),
    each = num(p.installment)
  if (amount <= 0 || each <= 0) return out
  let d = p.start
  for (let covered = 0; covered < amount - 0.005 && out.length < 520; covered += each) {
    out.push(d)
    d = nextDate(d, p.every)
  }
  return out
}
export function planState(b: Book, p: RecordData, today = todayStr()): PlanState {
  const dates = planDates(p)
  const paid = Math.min(num(p.amount), paidSince(b, p.customer, p.start, today))
  const due = dates.filter((d) => d <= today).length
  const expected = r2(Math.min(num(p.amount), due * num(p.installment)))
  return {
    plan: p,
    paid,
    expected,
    behind: r2(Math.max(0, expected - paid)),
    next: dates.find((d) => d > today) || '',
    done: paid >= num(p.amount) - 0.005,
  }
}

export function debtors(b: Book, R: Replay, today = todayStr()): Debtor[] {
  const last: Record<string, string> = {}
  for (const t of b.tx)
    if (!t.void && t.type === 'receipt' && (!last[t.customer] || t.date > last[t.customer])) last[t.customer] = t.date
  const plans = (b.agreements || []).filter((p: any) => p.status === 'active')
  return Object.entries(R.deb)
    .filter(([, v]) => num(v) > 0.005)
    .map(([name, v]) => {
      const c = contactOf(b, name),
        terms = termsOf(b, name),
        limit = num(c?.limit),
        balance = r2(num(v))
      const buckets: [number, number, number, number] = [0, 0, 0, 0]
      let overdue = 0,
        oldest = ''
      for (const q of R.debQ[name] || []) {
        const amt = num(q.amt)
        if (amt <= 0) continue
        if (!oldest || q.date < oldest) oldest = q.date
        const late = daysBetween(addDaysStr(q.date, terms), today)
        if (late > 0) overdue += amt
        const age = daysBetween(q.date, today)
        buckets[age <= 30 ? 0 : age <= 60 ? 1 : age <= 90 ? 2 : 3] += amt
      }
      const plan = plans.find((p: any) => p.customer === name)
      const ps = plan ? planState(b, plan, today) : undefined
      // A customer keeping to an agreed plan is not counted as overdue.
      if (ps && !ps.behind) overdue = 0
      overdue = r2(Math.min(overdue, balance))
      return {
        name,
        phone: String(c?.phone || ''),
        balance,
        overdue,
        limit,
        terms,
        oldest,
        lastPayment: last[name] || '',
        buckets: buckets.map(r2) as Debtor['buckets'],
        status: limit > 0 && balance > limit + 0.005 ? 'overlimit' : overdue > 0 ? 'overdue' : 'current',
        plan: ps,
      } as Debtor
    })
    .sort((a, z) => z.overdue - a.overdue || z.balance - a.balance)
}

/** Customer statement: every movement on their account with a running balance. */
export function statement(b: Book, R: Replay, customer: string, from: string, to: string): Report {
  const moves: { date: string; no: string; what: string; dr: number; cr: number; ts: number }[] = []
  for (const t of b.tx) {
    if (t.void) continue
    const total = num(R.der[t.id]?.total)
    if (t.type === 'sale' && t.pay === 'credit' && t.customer === customer)
      moves.push({ date: t.date, no: t.no, what: t.inv ? 'Invoice' : 'Credit sale', dr: total, cr: 0, ts: t.ts })
    else if (t.type === 'creditnote' && t.pay === 'credit' && t.customer === customer)
      moves.push({ date: t.date, no: t.no, what: 'Credit note (return)', dr: 0, cr: total, ts: t.ts })
    else if (t.type === 'receipt' && t.customer === customer)
      moves.push({
        date: t.date,
        no: t.no,
        what: 'Payment received' + (num(t.wht) ? ' (incl. withholding)' : ''),
        dr: 0,
        cr: num(t.amount) + num(t.wht),
        ts: t.ts,
      })
    else if (t.type === 'openbal' && t.party === 'customer' && t.name === customer)
      moves.push({ date: t.date, no: t.no, what: 'Opening balance', dr: num(t.amount), cr: 0, ts: t.ts })
  }
  moves.sort((a, z) => (a.date === z.date ? a.ts - z.ts : a.date < z.date ? -1 : 1))
  let bal = 0
  for (const m of moves) if (m.date < from) bal += m.dr - m.cr
  const rows: Report['rows'] = [{ c: [from, '', 'Balance brought forward', '', '', r2(bal)] }]
  let dr = 0,
    cr = 0
  for (const m of moves) {
    if (m.date < from || m.date > to) continue
    bal += m.dr - m.cr
    dr += m.dr
    cr += m.cr
    rows.push({ c: [m.date, m.no, m.what, m.dr ? r2(m.dr) : '', m.cr ? r2(m.cr) : '', r2(bal)] })
  }
  rows.push({ k: 'total', c: [to, '', 'Balance due', r2(dr), r2(cr), r2(bal)] })
  const c = contactOf(b, customer)
  return {
    title: 'Customer statement',
    sub: `${customer}${c?.phone ? ' · ' + c.phone : ''} · ${from} to ${to} · KES`,
    cols: [
      { t: 'Date' },
      { t: 'Reference' },
      { t: 'Details' },
      { t: 'Charged', a: 'right' },
      { t: 'Paid', a: 'right' },
      { t: 'Balance', a: 'right' },
    ],
    rows,
    notes: [`Amount due as at ${to}: KES ${r2(bal).toLocaleString('en-KE')}.`],
  }
}

/** Kenyan number in international form for wa.me / sms links, or '' if it doesn't look like one. */
export function intlPhone(raw: string) {
  const d = String(raw || '').replace(/\D/g, '')
  if (/^254[17]\d{8}$/.test(d)) return d
  if (/^0[17]\d{8}$/.test(d)) return '254' + d.slice(1)
  if (/^[17]\d{8}$/.test(d)) return '254' + d
  return d.length >= 10 ? d : ''
}
export function reminderText(b: Book, d: Debtor, lang: string) {
  const amount = 'KES ' + d.balance.toLocaleString('en-KE')
  const pay = b.settings.mpesaTill
    ? lang === 'en'
      ? ` You can pay via M-Pesa till ${b.settings.mpesaTill}.`
      : ` Unaweza kulipa kupitia M-Pesa till ${b.settings.mpesaTill}.`
    : ''
  if (d.plan && !d.plan.done) {
    const due = d.plan.behind || num(d.plan.plan.installment)
    return lang === 'en'
      ? `Hello ${d.name}, this is ${b.shop}. A friendly reminder: your next instalment of KES ${due.toLocaleString('en-KE')} is due${d.plan.behind ? ' now' : ' on ' + d.plan.next}. Balance: ${amount}.${pay} Thank you!`
      : `Habari ${d.name}, ni ${b.shop}. Tunakukumbusha kwa heshima: awamu yako ya KES ${due.toLocaleString('en-KE')} inadaiwa${d.plan.behind ? ' sasa' : ' tarehe ' + d.plan.next}. Salio: ${amount}.${pay} Asante!`
  }
  return lang === 'en'
    ? `Hello ${d.name}, this is ${b.shop}. A friendly reminder that your balance with us is ${amount}${d.overdue ? `, of which KES ${d.overdue.toLocaleString('en-KE')} is overdue` : ''}.${pay} Thank you!`
    : `Habari ${d.name}, ni ${b.shop}. Tunakukumbusha kwa heshima kwamba deni lako kwetu ni ${amount}${d.overdue ? `, na KES ${d.overdue.toLocaleString('en-KE')} limepitwa na muda` : ''}.${pay} Asante!`
}
