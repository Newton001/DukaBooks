import type { Book, RecordData, Replay } from './types'
import { EXP, addTx, lockCheck, num, r2, todayStr } from './engine'
import { nextDate } from './money'

/* Fixed assets, straight-line depreciation, recurring expenses and the monthly budget. */

export type Asset = {
  id: string
  no: string
  name: string
  date: string
  cost: number
  salvage: number
  life: number
  monthly: number
  accum: number
  nbv: number
  disposed?: string
}
const monthOf = (d: string) => d.slice(0, 7)
const nextMonth = (m: string) => {
  const [y, mo] = m.split('-').map(Number)
  return mo === 12 ? `${y + 1}-01` : `${y}-${String(mo + 1).padStart(2, '0')}`
}
export const monthEnd = (m: string) => {
  const [y, mo] = m.split('-').map(Number)
  return `${m}-${String(new Date(y, mo, 0).getDate()).padStart(2, '0')}`
}

export function assetsOf(b: Book): Asset[] {
  const acc: Record<string, number> = {},
    gone: Record<string, string> = {}
  for (const t of b.tx) {
    if (t.void) continue
    if (t.type === 'depr') for (const l of t.lines || []) acc[l.asset] = (acc[l.asset] || 0) + num(l.amount)
    if (t.type === 'assetsale') gone[t.asset] = t.date
  }
  return b.tx
    .filter((t) => !t.void && t.type === 'asset')
    .map((t) => {
      const cost = num(t.amount),
        salvage = Math.min(cost, num(t.salvage)),
        life = Math.max(1, Math.round(num(t.life) || 1))
      const a = r2(acc[t.id] || 0)
      return {
        id: t.id,
        no: t.no,
        name: String(t.name || 'Asset'),
        date: t.date,
        cost,
        salvage,
        life,
        monthly: r2((cost - salvage) / life),
        accum: a,
        nbv: r2(cost - a),
        disposed: gone[t.id],
      }
    })
}

/** Depreciation still to post, one entry per month up to the last full month.
    An asset starts depreciating the month after it is bought. */
export function dueDepreciation(b: Book, today = todayStr()) {
  const posted = new Set(b.tx.filter((t) => !t.void && t.type === 'depr').map((t) => t.month))
  const assets = assetsOf(b)
  if (!assets.length) return []
  const last = prevMonth(monthOf(today))
  const run: Record<string, number> = Object.fromEntries(assets.map((a) => [a.id, a.accum]))
  const out: { month: string; date: string; lines: { asset: string; amount: number }[] }[] = []
  let m = nextMonth(assets.reduce((x, a) => (monthOf(a.date) < x ? monthOf(a.date) : x), monthOf(assets[0].date)))
  for (let guard = 0; m <= last && guard < 600; guard++, m = nextMonth(m)) {
    if (posted.has(m)) continue
    const lines = assets
      .filter((a) => monthOf(a.date) < m && (!a.disposed || monthOf(a.disposed) > m))
      .map((a) => {
        const room = r2(a.cost - a.salvage - run[a.id])
        const amount = r2(Math.max(0, Math.min(a.monthly, room)))
        run[a.id] = r2(run[a.id] + amount)
        return { asset: a.id, amount }
      })
      .filter((l) => l.amount > 0)
    if (lines.length) out.push({ month: m, date: monthEnd(m), lines })
  }
  return out
}
function prevMonth(m: string) {
  const [y, mo] = m.split('-').map(Number)
  return mo === 1 ? `${y - 1}-12` : `${y}-${String(mo - 1).padStart(2, '0')}`
}

/** Recurring expenses whose next date has come. */
export const dueExpenses = (b: Book, today = todayStr()) =>
  (b.recurringExp || []).filter((r: RecordData) => r.active !== false && r.next && r.next <= today && (!r.until || r.next <= r.until))
export { nextDate }

/** Actual vs budget for one month. Budget lives in settings.budget = { sales, exp: { cat: amount } }. */
export function budgetVsActual(b: Book, R: Replay, month: string) {
  const from = month + '-01',
    to = monthEnd(month)
  const J = R.J.filter((e) => e.date >= from && e.date <= to)
  const bal = (acc: string) => J.reduce((s, e) => s + (e.lines || []).filter((l: any) => l.acc === acc).reduce((t: number, l: any) => t + num(l.dr) - num(l.cr), 0), 0)
  const budget = b.settings.budget || {}
  let sales = -bal('4000')
  for (const c of b.cats) if (c.inc && c.inc !== '4000') sales -= bal(c.inc)
  const rows = Object.entries(EXP).map(([cat, v]: [string, any]) => ({
    cat,
    name: v[1] as string,
    budget: num(budget.exp?.[cat]),
    actual: r2(bal(v[0])),
  }))
  return {
    from,
    to,
    sales: { budget: num(budget.sales), actual: r2(sales) },
    rows,
    totalBudget: r2(rows.reduce((s, r) => s + r.budget, 0)),
    totalActual: r2(rows.reduce((s, r) => s + r.actual, 0)),
  }
}

/** Posts every recurring expense that has come due (catching up missed dates, at most 24 each). */
export function postDueExpenses(b: Book, today = todayStr()) {
  let n = 0
  for (const r of b.recurringExp || []) {
    let guard = 0
    while (r.active !== false && r.next && r.next <= today && (!r.until || r.next <= r.until) && guard++ < 24) {
      lockCheck(b, r.next)
      addTx(b, { type: 'expense', cat: r.cat, amount: num(r.amount), pay: r.pay, note: r.note || EXP[r.cat]?.[1], tag: r.tag || '', recurring: r.id }, r.next)
      r.last = r.next
      r.next = nextDate(r.next, r.every)
      n++
    }
  }
  return n
}


/** Salary advances still owed by each employee (paid out, not yet recovered through payroll). */
export function advanceBalances(b: Book): Record<string, number> {
  const out: Record<string, number> = {}
  for (const t of b.tx) {
    if (t.void) continue
    if (t.type === 'advance') out[t.emp] = r2((out[t.emp] || 0) + num(t.amount))
    if (t.type === 'payroll') for (const l of t.lines || []) if (num(l.adv)) out[l.emp] = r2((out[l.emp] || 0) - num(l.adv))
  }
  return out
}
/** A payroll line with any outstanding advance recovered from net pay (never more than net pay). */
export function withAdvance<T extends { emp: string; net: number }>(line: T, owed: Record<string, number>): T & { adv: number } {
  const adv = r2(Math.max(0, Math.min(num(owed[line.emp]), line.net)))
  return { ...line, adv, net: r2(line.net - adv) }
}

/** Variant combinations from option lists, e.g. [['S','M'],['Red','Blue']] → ['S / Red', 'S / Blue', ...]. */
export function combos(lists: string[][]): string[] {
  const clean = lists.map((l) => l.map((x) => x.trim()).filter(Boolean)).filter((l) => l.length)
  return clean.reduce<string[]>((acc, list) => (acc.length ? acc.flatMap((a) => list.map((x) => a + ' / ' + x)) : list.slice()), [])
}
