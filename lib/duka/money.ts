import type { Book, RecordData, Replay } from '@/lib/duka/types'
import { addDaysStr, daysBetween, num, parse, r2, todayStr, ymd } from '@/lib/duka/engine'

/* Expiry lots. Stock is assumed to leave oldest-first, so what is still on hand
   belongs to the most recent receipts of each product. Receipts without an
   expiry date still take up their share of the stock on hand. */
export type Lot = { item: string; no: string; date: string; exp: string; lot: string; qty: number; days: number }
export function expiryLots(b: Book, R: Replay, today = todayStr()): Lot[] {
  const receipts: Record<string, RecordData[]> = {}
  for (const x of b.tx) {
    if (x.void || !['purchase', 'opening'].includes(x.type)) continue
    for (const l of x.lines || [])
      (receipts[l.item] ??= []).push({ no: x.no, date: x.date, qty: num(l.qty), exp: l.exp || '', lot: l.lot || '' })
  }
  const out: Lot[] = []
  for (const item of Object.keys(receipts)) {
    let left = Math.max(0, num(R.qty[item]))
    const list = receipts[item].sort((a, b) => (a.date < b.date ? 1 : -1))
    for (const r of list) {
      if (left <= 0) break
      const q = Math.min(left, r.qty)
      left -= q
      if (r.exp) out.push({ item, no: r.no, date: r.date, exp: r.exp, lot: r.lot, qty: r2(q), days: daysBetween(today, r.exp) })
    }
  }
  return out.sort((a, b) => (a.exp < b.exp ? -1 : 1))
}

/* Recurring invoices: a template raises a credit invoice on each due date. */
export const EVERY: [string, string][] = [
  ['week', 'Every week'],
  ['month', 'Every month'],
  ['quarter', 'Every 3 months'],
  ['year', 'Every year'],
]
export function nextDate(date: string, every: string) {
  if (every === 'week') return addDaysStr(date, 7)
  const d = parse(date)
  const months = every === 'quarter' ? 3 : every === 'year' ? 12 : 1
  const day = d.getDate()
  const n = new Date(d.getFullYear(), d.getMonth() + months, 1)
  const last = new Date(n.getFullYear(), n.getMonth() + 1, 0).getDate()
  n.setDate(Math.min(day, last))
  return ymd(n)
}
export const dueRecurring = (b: Book, today = todayStr()) =>
  (b.recurring || []).filter((r: RecordData) => r.active && r.next <= today && (!r.end || r.next <= r.end))

/* Bank reconciliation: each journal line on a money account has a stable key. */
export type RecLine = { key: string; date: string; no: string; memo: string; amount: number }
export function recLines(R: Replay, acc: string, upTo: string): RecLine[] {
  const out: RecLine[] = []
  for (const e of R.J) {
    if (e.date > upTo) continue
    e.lines.forEach((l: RecordData, i: number) => {
      if (l.acc === acc) out.push({ key: `${e.no}|${i}`, date: e.date, no: e.no, memo: e.memo, amount: r2(l.dr - l.cr) })
    })
  }
  return out
}
/* Keys already cleared by a finished reconciliation of this account. */
export const clearedKeys = (b: Book, acc: string) =>
  new Set<string>((b.recs || []).filter((r: RecordData) => r.acc === acc && r.done).flatMap((r: RecordData) => r.cleared))
