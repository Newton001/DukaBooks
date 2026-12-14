import type { Book, RecordData } from './types'
import { num, r2 } from './engine'

/* The activity log is written by the server only. On every save the server keeps
   the log it already holds, ignores whatever log the browser sent, and appends
   entries describing what changed. Staff and owners cannot edit or remove it. */
export type LogEntry = { ts: number; by: string; who: string; what: string; ref?: string; kind: string }

const LOG_CAP = 5000
const totalOf = (t: RecordData) =>
  r2(
    Array.isArray(t.lines) && t.lines.length
      ? t.lines.reduce((s: number, l: any) => s + num(l.qty) * num(l.price), 0)
      : num(t.amount),
  )
const money = (n: number) => 'KES ' + r2(n).toLocaleString('en-KE')
const NAMES: Record<string, string> = {
  sale: 'sale',
  creditnote: 'credit note',
  purchase: 'purchase',
  expense: 'expense',
  receipt: 'customer payment',
  supplierpay: 'supplier payment',
  adjust: 'stock adjustment',
  cashdiff: 'cash difference',
  journal: 'journal',
  transfer: 'stock transfer',
  drawings: 'drawings',
  capital: 'capital',
  payroll: 'payroll',
  laydep: 'Lipa Pole Pole deposit',
  layrefund: 'Lipa Pole Pole refund',
  loan: 'loan',
  loanpay: 'loan repayment',
  preturn: 'supplier return',
  count: 'stocktake',
  asset: 'asset purchase',
  depr: 'depreciation',
  assetsale: 'asset disposal',
  advance: 'salary advance',
}
const nameOf = (type: string) => NAMES[type] || type

export function diffBook(before: Book, after: Book): Omit<LogEntry, 'ts' | 'by' | 'who'>[] {
  const out: Omit<LogEntry, 'ts' | 'by' | 'who'>[] = []
  const old = new Map(before.tx.map((t) => [t.id, t]))
  const now = new Map(after.tx.map((t) => [t.id, t]))
  for (const t of after.tx) {
    const p = old.get(t.id)
    if (!p) {
      out.push({ kind: 'create', ref: t.no, what: `Recorded ${nameOf(t.type)} ${t.no} · ${money(totalOf(t))}` })
      continue
    }
    if (t.void && !p.void) {
      out.push({
        kind: 'void',
        ref: t.no,
        what: `Voided ${nameOf(t.type)} ${t.no} · ${money(totalOf(t))}${t.voidReason ? ` · reason: ${String(t.voidReason).slice(0, 140)}` : ''}`,
      })
      continue
    }
    const strip = (x: RecordData) => JSON.stringify({ ...x, void: undefined, voidTs: undefined, voidReason: undefined, voidBy: undefined })
    if (strip(t) !== strip(p)) out.push({ kind: 'edit', ref: t.no, what: `Changed ${nameOf(t.type)} ${t.no}` })
  }
  for (const p of before.tx)
    if (!now.has(p.id))
      out.push({ kind: 'delete', ref: p.no, what: `Deleted ${nameOf(p.type)} ${p.no} · ${money(totalOf(p))}` })

  const oldItems = new Map(before.items.map((i) => [i.id, i]))
  const newItems = new Map(after.items.map((i) => [i.id, i]))
  for (const i of after.items) {
    const p = oldItems.get(i.id)
    if (!p) out.push({ kind: 'item', what: `Added product ${i.name}` })
    else if (num(p.sell) !== num(i.sell))
      out.push({ kind: 'price', what: `Changed price of ${i.name} from ${money(num(p.sell))} to ${money(num(i.sell))}` })
    else if (num(p.cost) !== num(i.cost) && (p.cost != null || i.cost != null))
      out.push({ kind: 'item', what: `Changed cost of ${i.name}` })
  }
  for (const p of before.items) if (!newItems.has(p.id)) out.push({ kind: 'delete', what: `Removed product ${p.name}` })

  for (const s of after.shifts) {
    const p = before.shifts.find((x) => x.id === s.id)
    if (!p) out.push({ kind: 'shift', what: `Opened shift ${s.name || 'Till'} · float ${money(num(s.opening))}` })
    else if (s.closedAt && !p.closedAt)
      out.push({
        kind: num(s.difference) < 0 ? 'short' : 'shift',
        what: `Closed shift ${s.name || 'Till'} · counted ${money(num(s.counted))}, difference ${money(num(s.difference))}`,
      })
  }
  if (JSON.stringify(before.settings?.controls || {}) !== JSON.stringify(after.settings?.controls || {}))
    out.push({ kind: 'controls', what: 'Changed staff rules' })
  const { controls: _a, ...oldSettings } = before.settings || {}
  const { controls: _b, ...newSettings } = after.settings || {}
  if (JSON.stringify(oldSettings) !== JSON.stringify(newSettings)) out.push({ kind: 'settings', what: 'Changed business settings' })
  if (before.tx.length && !after.tx.length && before.tx.length > 5)
    out.push({ kind: 'delete', what: `Cleared all transactions (${before.tx.length})` })
  return out
}

/** Returns `after` with the server's log and stamps on new and voided records. */
export function stampBook(before: Book, after: Book, user: { id: string; label: string }, ts = Date.now()): Book {
  const known = new Map(before.tx.map((t) => [t.id, t]))
  for (const t of after.tx) {
    const p = known.get(t.id)
    if (!p) t.created_by = user.id
    else {
      t.created_by = p.created_by
      if (t.void && !p.void) t.voidBy = user.id
      else if (p.void) t.voidBy = p.voidBy
    }
  }
  let changes = diffBook(before, after)
  // A restore or import touches hundreds of records: log one line per kind instead.
  if (changes.length > 60) {
    const counts: Record<string, number> = {}
    changes.forEach((c) => (counts[c.kind] = (counts[c.kind] || 0) + 1))
    changes = [
      {
        kind: 'bulk',
        what:
          'Bulk change (restore or import): ' +
          Object.entries(counts)
            .map(([k, n]) => `${n} ${k}`)
            .join(', '),
      },
    ]
  }
  const entries = changes.map((e) => ({ ...e, ts, by: user.id, who: user.label }))
  const log = [...(Array.isArray(before.log) ? before.log : []), ...entries]
  after.log = log.slice(-LOG_CAP)
  return after
}

export function appendLog(b: Book, e: LogEntry) {
  b.log = [...(Array.isArray(b.log) ? b.log : []), e].slice(-LOG_CAP)
}
