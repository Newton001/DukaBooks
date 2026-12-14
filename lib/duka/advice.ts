import type { Book, Replay } from './types'
import { addDaysStr, fmt, monthStart, num, plNums, r2, todayStr } from './engine'
import { analytics, riskChecks } from './insights'
import { debtors } from './deni'
import { expiryLots, dueRecurring } from './money'
import { dueDepreciation, dueExpenses } from './assets'

/* Plain-language insights for the Home screen, computed from the books only.
   Each one says what happened and links to where to act on it. */
export type Advice = { tone: 'good' | 'warn' | 'info'; text: string; go: string }

const pct = (a: number, b: number) => (b > 0 ? Math.round(((a - b) / b) * 100) : null)

export function advice(b: Book, R: Replay, today = todayStr()): Advice[] {
  const out: Advice[] = []
  if (!b.tx.length) return out
  // This week vs the week before.
  const wk = analytics(b, R, addDaysStr(today, -6), today),
    prev = analytics(b, R, addDaysStr(today, -13), addDaysStr(today, -7))
  const change = pct(wk.revenue, prev.revenue)
  if (change !== null && Math.abs(change) >= 5) {
    const marginGap = Math.round((wk.margin - prev.margin) * 100)
    out.push({
      tone: change > 0 && marginGap >= -2 ? 'good' : 'warn',
      text:
        `Sales this week are ${change > 0 ? 'up' : 'down'} ${Math.abs(change)}% on last week (${fmt(wk.revenue)})` +
        (Math.abs(marginGap) >= 2 ? `, and your margin ${marginGap > 0 ? 'rose' : 'fell'} ${Math.abs(marginGap)} points.` : '.'),
      go: 'analytics',
    })
  }
  // This month vs the same days last month: profit.
  const ms = monthStart(),
    day = Number(today.slice(8, 10))
  const lastStart = (() => {
    const d = new Date(Number(ms.slice(0, 4)), Number(ms.slice(5, 7)) - 2, 1)
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`
  })()
  const lastSame = addDaysStr(lastStart, day - 1)
  const now = plNums(b, R, ms, today),
    then = plNums(b, R, lastStart, lastSame < ms ? lastSame : addDaysStr(ms, -1))
  if (then.sales > 0 && now.sales > 0) {
    const nm = now.sales ? now.gp / now.sales : 0,
      tm = then.sales ? then.gp / then.sales : 0
    const salesUp = pct(now.sales, then.sales) || 0
    const marginDrop = Math.round((tm - nm) * 100)
    if (salesUp > 0 && marginDrop >= 3)
      out.push({
        tone: 'warn',
        text: `Sales this month are up ${salesUp}%, but your gross margin is down ${marginDrop} points. Check discounts and buying prices.`,
        go: 'analytics',
      })
    if (now.net < 0)
      out.push({ tone: 'warn', text: `So far this month you are making a loss of ${fmt(-now.net)} after expenses.`, go: 'accounting' })
  }
  // Running out.
  for (const r of wk.runningOut.filter((x) => x.days !== null && x.days <= 3).slice(0, 3))
    out.push({
      tone: 'warn',
      text: r.days! <= 0 ? `${r.name} has run out.` : `At this pace ${r.name} runs out in ${r.days} day${r.days === 1 ? '' : 's'}.`,
      go: 'purchases',
    })
  // Debts.
  const d = debtors(b, R, today)
  const overdue = r2(d.reduce((s, x) => s + x.overdue, 0))
  if (overdue > 0)
    out.push({
      tone: 'warn',
      text: `${fmt(overdue)} in customer debts is overdue across ${d.filter((x) => x.overdue > 0).length} customer(s).`,
      go: 'deni',
    })
  // Best seller this week.
  if (wk.products[0]?.revenue > 0)
    out.push({ tone: 'good', text: `Best seller this week: ${wk.products[0].name} (${fmt(wk.products[0].revenue)}).`, go: 'analytics' })
  // Money stuck in slow stock.
  const stuck = wk.slow.reduce((s, x) => s + x.value, 0)
  if (stuck >= 1000)
    out.push({ tone: 'info', text: `${fmt(stuck)} is tied up in stock that has not sold for 60 days or more.`, go: 'analytics' })
  // Expiry.
  const exp = expiryLots(b, R, today).filter((l) => l.days <= 14)
  if (exp.length) out.push({ tone: 'warn', text: `${exp.length} batch(es) expire within two weeks or already have.`, go: 'stock' })
  // Risk.
  const high = riskChecks(b, R, addDaysStr(today, -6), today).filter((r) => r.level === 'high').length
  if (high) out.push({ tone: 'warn', text: `${high} high-risk item(s) this week: voids, shortages or sales below cost.`, go: 'controls' })
  // Things due.
  const due = dueExpenses(b, today).length + dueRecurring(b, today).length + dueDepreciation(b, today).length
  if (due) out.push({ tone: 'info', text: `${due} recurring entr${due === 1 ? 'y is' : 'ies are'} due to post.`, go: 'money' })
  // Budget.
  const budget = b.settings.budget
  if (budget && num(budget.sales) > 0) {
    const share = now.sales / num(budget.sales)
    const time = day / new Date(Number(today.slice(0, 4)), Number(today.slice(5, 7)), 0).getDate()
    if (share < time - 0.1)
      out.push({ tone: 'warn', text: `You are at ${Math.round(share * 100)}% of this month’s sales target with ${Math.round(time * 100)}% of the month gone.`, go: 'analytics' })
  }
  const order = { warn: 0, info: 1, good: 2 }
  return out.sort((a, z) => order[a.tone] - order[z.tone]).slice(0, 8)
}
