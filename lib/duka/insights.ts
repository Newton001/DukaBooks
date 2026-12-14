import type { Book, RecordData, Replay } from './types'
import { addDaysStr, daysBetween, fromInc, itemById, num, priceOf, r2, todayStr, toInc } from './engine'

export type Controls = {
  staffMaxSale: number
  staffPay: string[]
  openHour: number
  closeHour: number
  discountPct: number
  backdateDays: number
  voidReason: boolean
}
export const DEFAULT_CONTROLS: Controls = {
  staffMaxSale: 0,
  staffPay: ['cash', 'mpesa'],
  openHour: 6,
  closeHour: 22,
  discountPct: 10,
  backdateDays: 2,
  voidReason: true,
}
export function controlsOf(b: Book): Controls {
  const c = b.settings?.controls || {}
  const n = (v: any, d: number, lo: number, hi: number) => {
    const x = Number(v)
    return Number.isFinite(x) && x >= lo && x <= hi ? x : d
  }
  return {
    staffMaxSale: n(c.staffMaxSale, 0, 0, 1e9),
    staffPay:
      Array.isArray(c.staffPay) && c.staffPay.every((p: any) => ['cash', 'mpesa'].includes(p))
        ? c.staffPay
        : DEFAULT_CONTROLS.staffPay,
    openHour: n(c.openHour, 6, 0, 23),
    closeHour: n(c.closeHour, 22, 1, 24),
    discountPct: n(c.discountPct, 10, 0, 100),
    backdateDays: n(c.backdateDays, 2, 0, 365),
    voidReason: c.voidReason !== false,
  }
}

const hourFmt = new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Nairobi', hour: '2-digit', hour12: false })
const dayFmt = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Africa/Nairobi',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
})
/** Hour of day (0–23) in Kenya time. */
export const hourOf = (ts: number) => Number(hourFmt.format(new Date(ts))) % 24
export const dateOfTs = (ts: number) => dayFmt.format(new Date(ts))

/** Labels for user ids, taken from the server's activity log. */
export function peopleOf(b: Book): Record<string, string> {
  const m: Record<string, string> = {}
  for (const e of Array.isArray(b.log) ? b.log : []) if (e?.by && e?.who) m[e.by] = e.who
  return m
}
const saleTotal = (R: Replay, t: RecordData) => num(R.der[t.id]?.total)
// Voided records are skipped by replay, so their value comes from the lines.
const rawTotal = (t: RecordData) =>
  r2(Array.isArray(t.lines) && t.lines.length ? t.lines.reduce((s: number, l: any) => s + num(l.qty) * num(l.price), 0) : num(t.amount))

export type Risk = {
  kind: string
  level: 'high' | 'medium'
  title: string
  detail: string
  date: string
  ref?: string
  amount?: number
  by?: string
}
export const RISK_KINDS: Record<string, string> = {
  void: 'Voided records',
  delete: 'Deleted records',
  short: 'Cash shortages',
  belowcost: 'Sold below cost',
  discount: 'Large discounts',
  backdate: 'Back-dated entries',
  afterhours: 'Sales outside hours',
  writeoff: 'Stock written off',
  refund: 'Refunds & credit notes',
  price: 'Price changes',
}

export function riskChecks(b: Book, R: Replay, from: string, to: string): Risk[] {
  const c = controlsOf(b),
    who = peopleOf(b),
    out: Risk[] = []
  const name = (id?: string) => (id ? who[id] || 'Staff member' : 'Owner')
  const inside = (d: string) => d >= from && d <= to
  for (const t of b.tx) {
    if (t.void) {
      const d = t.voidTs ? dateOfTs(t.voidTs) : t.date
      if (inside(d))
        out.push({
          kind: 'void',
          level: t.type === 'sale' ? 'high' : 'medium',
          title: `${t.no} voided`,
          detail: t.voidReason ? `Reason: ${t.voidReason}` : 'No reason given',
          date: d,
          ref: t.no,
          amount: rawTotal(t),
          by: name(t.voidBy),
        })
      continue
    }
    if (!inside(t.date)) continue
    // Sample books and opening balances are dated in the past on purpose.
    if (t.ts && !b.sample && !['opening', 'openbal'].includes(t.type)) {
      const gap = daysBetween(t.date, dateOfTs(t.ts))
      if (gap > c.backdateDays)
        out.push({
          kind: 'backdate',
          level: gap > 14 ? 'high' : 'medium',
          title: `${t.no} dated ${gap} days before it was entered`,
          detail: `Entered ${dateOfTs(t.ts)}, dated ${t.date}`,
          date: t.date,
          ref: t.no,
          amount: saleTotal(R, t) || num(t.amount),
          by: name(t.created_by),
        })
    }
    if (t.type === 'sale') {
      if (t.ts) {
        const h = hourOf(t.ts)
        if (h < c.openHour || h >= c.closeHour)
          out.push({
            kind: 'afterhours',
            level: 'medium',
            title: `${t.no} rang up at ${String(h).padStart(2, '0')}:00`,
            detail: `Your hours are ${c.openHour}:00–${c.closeHour}:00`,
            date: t.date,
            ref: t.no,
            amount: saleTotal(R, t),
            by: name(t.created_by),
          })
      }
      for (const l of t.lines || []) {
        const it = itemById(b, l.item)
        if (!it) continue
        const price = num(l.price),
          cost = num(R.avg[l.item]),
          list = toInc(b, it, priceOf(it, t.tier))
        if (cost > 0 && fromInc(b, it, price) < cost - 0.005)
          out.push({
            kind: 'belowcost',
            level: 'high',
            title: `${it.name} sold below cost on ${t.no}`,
            detail: `Sold at ${r2(price)}, costs about ${r2(cost)}`,
            date: t.date,
            ref: t.no,
            amount: r2((cost - fromInc(b, it, price)) * num(l.qty)),
            by: name(t.created_by),
          })
        else if (list > 0 && price < list * (1 - c.discountPct / 100))
          out.push({
            kind: 'discount',
            level: 'medium',
            title: `${Math.round((1 - price / list) * 100)}% off ${it.name} on ${t.no}`,
            detail: `List ${r2(list)}, sold ${r2(price)} × ${num(l.qty)}`,
            date: t.date,
            ref: t.no,
            amount: r2((list - price) * num(l.qty)),
            by: name(t.created_by),
          })
      }
    }
    if (t.type === 'creditnote')
      out.push({
        kind: 'refund',
        level: 'medium',
        title: `Credit note ${t.no} for ${t.customer || 'Walk-in'}`,
        detail: t.note || 'Goods returned or refunded',
        date: t.date,
        ref: t.no,
        amount: saleTotal(R, t),
        by: name(t.created_by),
      })
    if (t.type === 'count') {
      const value = num(R.der[t.id]?.total)
      if (value < 0)
        out.push({
          kind: 'writeoff',
          level: value <= -5000 ? 'high' : 'medium',
          title: `Stocktake ${t.no} found stock missing`,
          detail: `${(t.lines || []).filter((l: any) => num(l.diff) < 0).length} product(s) short`,
          date: t.date,
          ref: t.no,
          amount: -value,
          by: name(t.created_by),
        })
    }
    if (t.type === 'adjust') {
      const it = itemById(b, t.item)
      const value = r2(num(t.qty) * num(R.moves.find((m) => m.no === t.no)?.cost))
      out.push({
        kind: 'writeoff',
        level: value >= 5000 ? 'high' : 'medium',
        title: `${num(t.qty)} ${it?.unit || ''} of ${it?.name || 'stock'} written off`,
        detail: `Reason: ${t.reason || 'loss'}`,
        date: t.date,
        ref: t.no,
        amount: value,
        by: name(t.created_by),
      })
    }
  }
  for (const s of b.shifts)
    if (s.closedAt && num(s.difference) < 0 && inside(s.closedDate || s.date))
      out.push({
        kind: 'short',
        level: num(s.difference) <= -1000 ? 'high' : 'medium',
        title: `Cash short on ${s.name || 'Till'}`,
        detail: `Expected ${r2(num(s.expected))}, counted ${r2(num(s.counted))}`,
        date: s.closedDate || s.date,
        amount: -num(s.difference),
      })
  for (const e of Array.isArray(b.log) ? b.log : []) {
    const d = dateOfTs(e.ts)
    if (!inside(d)) continue
    if (e.kind === 'delete')
      out.push({ kind: 'delete', level: 'high', title: e.what, detail: 'Removed from the books', date: d, ref: e.ref, by: e.who })
    if (e.kind === 'price')
      out.push({ kind: 'price', level: 'medium', title: e.what, detail: 'Price list changed', date: d, by: e.who })
  }
  return out.sort((a, z) => (a.level === z.level ? (a.date < z.date ? 1 : -1) : a.level === 'high' ? -1 : 1))
}

export type Analytics = ReturnType<typeof analytics>
export function analytics(b: Book, R: Replay, from: string, to: string, today = todayStr()) {
  const who = peopleOf(b)
  const sales = b.tx.filter((t) => !t.void && (t.type === 'sale' || t.type === 'creditnote') && t.date >= from && t.date <= to)
  const items: Record<string, { id: string; qty: number; revenue: number; cost: number; tickets: number }> = {}
  const hours = Array(24).fill(0),
    weekdays = Array(7).fill(0),
    days: Record<string, number> = {},
    staff: Record<string, { label: string; revenue: number; tickets: number }> = {},
    customers: Record<string, { revenue: number; tickets: number }> = {}
  let revenue = 0,
    cost = 0,
    tickets = 0
  for (const t of sales) {
    const sg = t.type === 'creditnote' ? -1 : 1,
      total = sg * saleTotal(R, t),
      cogs = sg * num(R.der[t.id]?.cogs)
    revenue += total
    cost += cogs
    if (sg === 1) tickets++
    const weights = (t.lines || []).map((l: any) => Math.max(0, num(l.qty) * num(R.avg[l.item]))),
      wsum = weights.reduce((a: number, w: number) => a + w, 0)
    const lineSum = (t.lines || []).reduce((a: number, l: any) => a + num(l.qty) * num(l.price), 0) || 1
    ;(t.lines || []).forEach((l: any, i: number) => {
      const row = (items[l.item] ??= { id: l.item, qty: 0, revenue: 0, cost: 0, tickets: 0 })
      row.qty += sg * num(l.qty)
      row.revenue += total * ((num(l.qty) * num(l.price)) / lineSum)
      row.cost += wsum ? cogs * (weights[i] / wsum) : 0
      if (sg === 1) row.tickets++
    })
    if (t.ts) hours[hourOf(t.ts)] += total
    weekdays[new Date(t.date + 'T00:00:00').getDay()] += total
    days[t.date] = (days[t.date] || 0) + total
    const sid = t.created_by || 'owner'
    const s = (staff[sid] ??= { label: t.created_by ? who[t.created_by] || 'Staff member' : 'Not recorded (before the activity log)', revenue: 0, tickets: 0 })
    s.revenue += total
    if (sg === 1) s.tickets++
    const cu = t.customer || 'Walk-in'
    const k = (customers[cu] ??= { revenue: 0, tickets: 0 })
    k.revenue += total
    if (sg === 1) k.tickets++
  }
  const products = Object.values(items)
    .map((r) => ({
      ...r,
      name: itemById(b, r.id)?.name || 'Removed product',
      revenue: r2(r.revenue),
      cost: r2(r.cost),
      profit: r2(r.revenue - r.cost),
      margin: r.revenue > 0 ? (r.revenue - r.cost) / r.revenue : 0,
    }))
    .sort((a, z) => z.revenue - a.revenue)

  // Stock cover uses the last 30 days whatever period is chosen, so it stays a forecast.
  const since = addDaysStr(today, -29),
    sold30: Record<string, number> = {},
    lastSold: Record<string, string> = {}
  for (const t of b.tx) {
    if (t.void || t.type !== 'sale') continue
    for (const l of t.lines || []) {
      if (t.date >= since && t.date <= today) sold30[l.item] = (sold30[l.item] || 0) + num(l.qty)
      if (!lastSold[l.item] || t.date > lastSold[l.item]) lastSold[l.item] = t.date
    }
  }
  const cover = b.items
    .filter((i) => !i.raw)
    .map((i) => {
      const onHand = num(R.qty[i.id]),
        rate = (sold30[i.id] || 0) / 30
      return {
        id: i.id,
        name: i.name,
        unit: i.unit,
        onHand,
        perDay: r2(rate),
        days: rate > 0 ? Math.floor(onHand / rate) : null,
        value: r2(Math.max(0, onHand) * num(R.avg[i.id])),
        lastSold: lastSold[i.id] || '',
        idle: lastSold[i.id] ? daysBetween(lastSold[i.id], today) : null,
      }
    })
  const runningOut = cover
    .filter((c) => c.days !== null && c.days <= 14)
    .sort((a, z) => (a.days as number) - (z.days as number))
  const slow = cover
    .filter((c) => c.onHand > 0 && (c.idle === null || c.idle >= 60))
    .sort((a, z) => z.value - a.value)

  return {
    revenue: r2(revenue),
    cost: r2(cost),
    profit: r2(revenue - cost),
    margin: revenue > 0 ? (revenue - cost) / revenue : 0,
    tickets,
    avgTicket: tickets ? r2(revenue / tickets) : 0,
    products,
    hours: hours.map(r2),
    weekdays: weekdays.map(r2),
    days,
    staff: Object.values(staff).sort((a, z) => z.revenue - a.revenue),
    customers: Object.entries(customers)
      .map(([name, v]) => ({ name, ...v }))
      .sort((a, z) => z.revenue - a.revenue),
    runningOut,
    slow,
  }
}
