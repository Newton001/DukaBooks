'use client'

import { useMemo, useState } from 'react'
import type { Book, ModuleProps, RecordData, Report } from '@/lib/duka/types'
import {
  addDaysStr,
  addTx,
  fmt,
  itemById,
  lockCheck,
  num,
  payOpts,
  r2,
  todayStr,
  uid,
  validateStock,
  whName,
} from '@/lib/duka/engine'
import { intlPhone } from '@/lib/duka/deni'
import { exportPDF, printReport } from '@/lib/duka/exports'
import { Action, checkLines, DataTable, Grid, Input, Lines, Panel, Select, type Line } from './operations'

const td = 'border-b p-3 tabular-nums'
const qtyFmt = (n: number) => n.toLocaleString('en-KE', { maximumFractionDigits: 3 })
const STATUS: Record<string, [string, string]> = {
  open: ['Ordered', 'pending'],
  part: ['Part received', 'pending'],
  received: ['Received', 'paid'],
  cancelled: ['Cancelled', ''],
}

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
function Tabs({ tabs, value, onChange }: { tabs: [string, string][]; value: string; onChange: (v: string) => void }) {
  return (
    <div className="flex flex-wrap gap-2">
      {tabs.map(([id, label]) => (
        <Action key={id} aria-pressed={value === id} onClick={() => onChange(id)}>
          {label}
        </Action>
      ))}
    </div>
  )
}
function SupplierInput({ book, value, onChange }: { book: Book; value: string; onChange: (v: string) => void }) {
  return (
    <>
      <Input label="Supplier" list="po-suppliers" value={value} onChange={(e: any) => onChange(e.target.value)} />
      <datalist id="po-suppliers">
        {book.contacts
          .filter((c) => c.role !== 'customer')
          .map((c) => (
            <option key={c.id} value={c.name} />
          ))}
      </datalist>
    </>
  )
}
const remaining = (po: RecordData, i: number) => r2(Math.max(0, num(po.lines[i].qty) - num(po.received?.[i])))
const poTotal = (po: RecordData) => r2(po.lines.reduce((s: number, l: any) => s + num(l.qty) * num(l.cost), 0))

/** Reorder suggestions: products at or below their reorder level, or running out within two weeks. */
export function reorderList(b: Book, R: RecordData, today = todayStr()) {
  const since = addDaysStr(today, -29),
    sold: Record<string, number> = {}
  for (const t of b.tx)
    if (!t.void && t.type === 'sale' && t.date >= since && t.date <= today)
      for (const l of t.lines || []) sold[l.item] = (sold[l.item] || 0) + num(l.qty)
  const onOrder: Record<string, number> = {}
  for (const po of b.porders || [])
    if (po.status === 'open' || po.status === 'part')
      po.lines.forEach((l: any, i: number) => (onOrder[l.item] = (onOrder[l.item] || 0) + remaining(po, i)))
  return b.items
    .filter((i) => !i.raw)
    .map((i) => {
      const onHand = num(R.qty[i.id]),
        perDay = (sold[i.id] || 0) / 30,
        reorder = num(i.reorder),
        days = perDay > 0 ? Math.floor(onHand / perDay) : null
      // Enough for about four weeks of sales plus the reorder buffer, less what is on hand or already ordered.
      const want = Math.ceil(perDay * 28 + reorder - onHand - (onOrder[i.id] || 0))
      return { item: i, onHand, perDay, days, reorder, onOrder: onOrder[i.id] || 0, suggest: Math.max(0, want) }
    })
    .filter((x) => x.suggest > 0 && (x.onHand <= x.reorder || (x.days !== null && x.days <= 14)))
    .sort((a, z) => (a.days ?? 9999) - (z.days ?? 9999))
}

export function Purchases(p: ModuleProps) {
  const [tab, T] = useState('orders')
  const [draft, Draft] = useState<Line[] | null>(null)
  return (
    <div className="space-y-6">
      <Tabs
        value={tab}
        onChange={T}
        tabs={[
          ['orders', 'Purchase orders'],
          ['reorder', 'What to reorder'],
          ['returns', 'Supplier returns'],
        ]}
      />
      {tab === 'orders' && <Orders {...p} draft={draft} clearDraft={() => Draft(null)} />}
      {tab === 'reorder' && (
        <Reorder
          {...p}
          order={(lines) => {
            Draft(lines)
            T('orders')
          }}
        />
      )}
      {tab === 'returns' && <Returns {...p} />}
    </div>
  )
}

function Orders(p: ModuleProps & { draft: Line[] | null; clearDraft: () => void }) {
  const [open, O] = useState('')
  const [creating, C] = useState(!!p.draft)
  const list = [...(p.book.porders || [])].reverse()
  const po = list.find((x) => x.id === open)
  // Keyed on what has arrived, so the receiving form resets to the remaining quantities after each delivery.
  if (po) return <OrderView key={po.id + JSON.stringify(po.received)} {...p} po={po} back={() => O('')} />
  if (creating || p.draft)
    return (
      <NewOrder
        {...p}
        done={(id) => {
          C(false)
          p.clearDraft()
          if (id) O(id)
        }}
      />
    )
  return (
    <Panel title="Purchase orders">
      <div className="flex flex-wrap gap-2">
        <Action onClick={() => C(true)}>+ New purchase order</Action>
      </div>
      {list.length ? (
        <DataTable head={['Order', 'Supplier', 'Ordered', 'Expected', 'Total', 'Status', '']}>
          {list.map((x) => (
            <tr key={x.id}>
              <td className={td}>{x.no}</td>
              <td className={td} data-no-translate>
                {x.supplier}
              </td>
              <td className={td}>{x.date}</td>
              <td className={td}>{x.expected || '—'}</td>
              <td className={td}>{fmt(poTotal(x))}</td>
              <td className={td}>
                <span className={'badge ' + (STATUS[x.status]?.[1] || '')}>{STATUS[x.status]?.[0] || x.status}</span>
              </td>
              <td className={td}>
                <Action onClick={() => O(x.id)}>Open</Action>
              </td>
            </tr>
          ))}
        </DataTable>
      ) : (
        <p className="muted">
          No purchase orders yet. Order from a supplier, then receive the goods when they arrive: stock and what you owe the
          supplier update only on receipt.
        </p>
      )}
    </Panel>
  )
}

function NewOrder(p: ModuleProps & { done: (id?: string) => void; draft: Line[] | null }) {
  const [supplier, S] = useState('')
  const [expected, X] = useState(addDaysStr(todayStr(), 3))
  const [wh, W] = useState(p.book.whs[0]?.id || '')
  const [note, N] = useState('')
  const [lines, L] = useState<Line[]>(p.draft || [])
  const a = useRun(p.busy)
  return (
    <Panel title="New purchase order">
      <Grid>
        <SupplierInput book={p.book} value={supplier} onChange={S} />
        <Input label="Expected delivery" type="date" value={expected} onChange={(e: any) => X(e.target.value)} />
        <Select label="Deliver to" value={wh} options={p.book.whs.map((w) => [w.id, w.name])} onChange={(e: any) => W(e.target.value)} />
        <Input label="Note to supplier (optional)" value={note} onChange={(e: any) => N(e.target.value)} />
      </Grid>
      <Lines book={p.book} lines={lines} setLines={L} cost />
      <p className="text-lg font-semibold">Total {fmt(lines.reduce((s, l) => s + num(l.qty) * num(l.cost), 0))}</p>
      {a.error}
      <div className="flex flex-wrap gap-2">
        <Action
          disabled={a.disabled}
          onClick={() =>
            a.run(async () => {
              if (!supplier.trim()) throw Error('Enter the supplier name.')
              let id = ''
              await p.mutate((b) => {
                checkLines(b, lines)
                if (!b.whs.some((w) => w.id === wh)) throw Error('Select a valid stock location.')
                b.porders = Array.isArray(b.porders) ? b.porders : []
                b.poSeq = num(b.poSeq) + 1
                id = uid()
                b.porders.push({
                  id,
                  no: 'PO' + String(b.poSeq).padStart(4, '0'),
                  supplier: supplier.trim(),
                  date: todayStr(),
                  expected,
                  wh,
                  note: note.trim(),
                  lines: lines.map((l) => ({ item: l.item, qty: num(l.qty), cost: num(l.cost) })),
                  received: {},
                  receipts: [],
                  status: 'open',
                })
              }, 'Purchase order saved')
              p.done(id)
            })
          }
        >
          Save purchase order
        </Action>
        <Action onClick={() => p.done()}>Cancel</Action>
      </div>
    </Panel>
  )
}

function orderReport(b: Book, po: RecordData): Report {
  return {
    title: 'Purchase order ' + po.no,
    sub: `${po.supplier} · ordered ${po.date}${po.expected ? ' · expected ' + po.expected : ''} · deliver to ${whName(b, po.wh)} · KES`,
    cols: [{ t: 'Product' }, { t: 'Quantity', a: 'right' }, { t: 'Unit cost', a: 'right' }, { t: 'Total', a: 'right' }],
    rows: [
      ...po.lines.map((l: any) => ({
        c: [itemById(b, l.item)?.name || 'Product', l.qty + ' ' + (itemById(b, l.item)?.unit || ''), r2(l.cost), r2(l.qty * l.cost)],
      })),
      { k: 'total', c: ['Total', '', '', poTotal(po)] },
    ],
    notes: po.note ? [po.note] : [],
  }
}

function OrderView(p: ModuleProps & { po: RecordData; back: () => void }) {
  const { po } = p
  const [got, G] = useState<RecordData>(() => Object.fromEntries(po.lines.map((_: any, i: number) => [i, remaining(po, i)])))
  const [extra, X] = useState<RecordData>({})
  const [pay, P] = useState('credit')
  const [ref, Ref] = useState('')
  const [cu, CU] = useState('')
  const [date, D] = useState(todayStr())
  const a = useRun(p.busy)
  const live = po.status === 'open' || po.status === 'part'
  const supplier = p.book.contacts.find((c) => c.name === po.supplier)
  const phone = intlPhone(String(supplier?.phone || ''))
  const message =
    `Hello ${po.supplier}, this is ${p.book.shop}. Purchase order ${po.no}:\n` +
    po.lines.map((l: any) => `- ${itemById(p.book, l.item)?.name}: ${l.qty} ${itemById(p.book, l.item)?.unit || ''}`).join('\n') +
    (po.expected ? `\nPlease deliver by ${po.expected}.` : '') +
    (po.note ? `\n${po.note}` : '') +
    '\nThank you.'
  const value = po.lines.reduce((s: number, l: any, i: number) => s + num(got[i]) * num(l.cost), 0)
  return (
    <div className="space-y-6">
      <Action onClick={p.back}>← Back to purchase orders</Action>
      <Panel title={`${po.no} · ${po.supplier}`}>
        <p className="muted">
          Ordered {po.date}
          {po.expected ? ` · expected ${po.expected}` : ''} · {whName(p.book, po.wh)} ·{' '}
          <span className={'badge ' + (STATUS[po.status]?.[1] || '')}>{STATUS[po.status]?.[0]}</span>
        </p>
        <DataTable head={['Product', 'Ordered', 'Received', 'Still to come', 'Unit cost', ...(live ? ['Receiving now'] : [])]}>
          {po.lines.map((l: any, i: number) => (
            <tr key={i}>
              <td className={td}>{itemById(p.book, l.item)?.name}</td>
              <td className={td}>{qtyFmt(l.qty)}</td>
              <td className={td}>{qtyFmt(num(po.received?.[i]))}</td>
              <td className={td}>{qtyFmt(remaining(po, i))}</td>
              <td className={td}>{fmt(l.cost)}</td>
              {live && (
                <td className={td}>
                  <input
                    aria-label={`Receiving now · ${itemById(p.book, l.item)?.name}`}
                    className="input w-28 rounded-lg border bg-transparent px-2 py-1"
                    type="number"
                    min="0"
                    step="any"
                    value={got[i] ?? ''}
                    onChange={(e) => G({ ...got, [i]: e.target.value })}
                  />
                  {itemById(p.book, l.item) && (
                    <span className="mt-1 flex gap-1">
                      <input
                        aria-label="Expiry date"
                        title="Expiry date (optional)"
                        className="input w-36 rounded-lg border bg-transparent px-2 py-1 text-xs"
                        type="date"
                        value={extra[i]?.exp || ''}
                        onChange={(e) => X({ ...extra, [i]: { ...extra[i], exp: e.target.value } })}
                      />
                      <input
                        aria-label="Batch no."
                        placeholder="Batch"
                        className="input w-20 rounded-lg border bg-transparent px-2 py-1 text-xs"
                        value={extra[i]?.lot || ''}
                        onChange={(e) => X({ ...extra, [i]: { ...extra[i], lot: e.target.value } })}
                      />
                    </span>
                  )}
                </td>
              )}
            </tr>
          ))}
        </DataTable>
        <div className="flex flex-wrap gap-2">
          {phone && (
            <a className="btn rounded-lg border px-4 py-2 font-medium" href={`https://wa.me/${phone}?text=${encodeURIComponent(message)}`} target="_blank" rel="noreferrer">
              Send to supplier on WhatsApp
            </a>
          )}
          <Action onClick={() => printReport(p.book, orderReport(p.book, po))}>Print order</Action>
          <Action onClick={() => exportPDF(p.book, orderReport(p.book, po))}>Download order (PDF)</Action>
        </div>
      </Panel>
      {live && (
        <Panel title="Receive goods">
          <p className="text-sm muted">
            Enter what actually arrived above. Receiving adds the stock and records the supplier’s bill. Anything not yet
            delivered stays on the order.
          </p>
          <Grid>
            <Select
              label="Payment"
              value={pay}
              options={payOpts(p.book, 'Supplier credit (pay later)')}
              onChange={(e: any) => P(e.target.value)}
            />
            <Input label="Date received" type="date" value={date} max={todayStr()} onChange={(e: any) => D(e.target.value)} />
            <Input label="Supplier invoice / delivery note no." value={ref} onChange={(e: any) => Ref(e.target.value)} />
            <Input label="Supplier CU number" value={cu} onChange={(e: any) => CU(e.target.value)} />
          </Grid>
          <p className="text-lg font-semibold">Receiving {fmt(value)}</p>
          {a.error}
          <div className="flex flex-wrap gap-2">
            <Action
              disabled={a.disabled}
              onClick={() =>
                a.run(async () => {
                  const lines = po.lines
                    .map((l: any, i: number) => ({
                      item: l.item,
                      qty: num(got[i]),
                      cost: num(l.cost),
                      price: 0,
                      ...(extra[i]?.exp ? { exp: extra[i].exp } : {}),
                      ...(extra[i]?.lot ? { lot: String(extra[i].lot).trim() } : {}),
                      i,
                    }))
                    .filter((l: any) => l.qty > 0)
                  if (!lines.length) throw Error('Enter what arrived.')
                  if (lines.some((l: any) => !Number.isFinite(l.qty) || l.qty < 0)) throw Error('Enter positive quantities.')
                  await p.mutate((b) => {
                    lockCheck(b, date)
                    const o = (b.porders || []).find((x: any) => x.id === po.id)
                    if (!o || !['open', 'part'].includes(o.status)) throw Error('This order is no longer open.')
                    if (!payOpts(b, 'Credit').some((x) => x[0] === pay)) throw Error('Choose a valid payment account.')
                    if (b.settings.cuBill && !cu.trim()) throw Error('Supplier CU number is required.')
                    if (cu && b.tx.some((x) => !x.void && x.type === 'purchase' && x.cu === cu))
                      throw Error('This CU number is already recorded.')
                    const tx = addTx(
                      b,
                      {
                        type: 'purchase',
                        supplier: o.supplier,
                        wh: o.wh,
                        pay,
                        cu: cu.trim(),
                        ref: ref.trim(),
                        note: 'Received on ' + o.no,
                        po: o.id,
                        lines: lines.map(({ i: _i, ...l }: any) => l),
                      },
                      date,
                    )
                    o.received = { ...(o.received || {}) }
                    for (const l of lines) o.received[l.i] = r2(num(o.received[l.i]) + l.qty)
                    o.receipts = [...(o.receipts || []), { tx: tx.id, no: tx.no, date }]
                    o.status = o.lines.every((_: any, i: number) => num(o.received[i]) >= num(o.lines[i].qty) - 1e-9) ? 'received' : 'part'
                  }, 'Goods received')
                  Ref('')
                  CU('')
                })
              }
            >
              Receive goods
            </Action>
            <Action
              disabled={a.disabled}
              onClick={() =>
                a.run(async () => {
                  if (!window.confirm(po.status === 'part' ? 'Close this order? Items not delivered will not come.' : 'Cancel this purchase order?')) return
                  await p.mutate((b) => {
                    const o = (b.porders || []).find((x: any) => x.id === po.id)
                    if (o) o.status = o.status === 'part' ? 'received' : 'cancelled'
                  }, po.status === 'part' ? 'Order closed' : 'Order cancelled')
                })
              }
            >
              {po.status === 'part' ? 'Close order' : 'Cancel order'}
            </Action>
          </div>
        </Panel>
      )}
      {(po.receipts || []).length > 0 && (
        <Panel title="Deliveries">
          <DataTable head={['Date', 'Purchase record']}>
            {po.receipts.map((r: any) => (
              <tr key={r.tx}>
                <td className={td}>{r.date}</td>
                <td className={td}>{r.no}</td>
              </tr>
            ))}
          </DataTable>
        </Panel>
      )}
    </div>
  )
}

function Reorder(p: ModuleProps & { order: (lines: Line[]) => void }) {
  const list = useMemo(() => reorderList(p.book, p.R), [p.book, p.R])
  const [pick, Pick] = useState<Record<string, boolean>>({})
  const [qty, Q] = useState<Record<string, string>>({})
  const chosen = list.filter((x) => pick[x.item.id] !== false)
  return (
    <Panel title="What to reorder">
      <p className="text-sm muted">
        Products at or below their reorder level, or that will run out within two weeks at the last 30 days’ pace. The
        suggestion covers about four weeks of sales plus the reorder level, less stock on hand and already on order.
      </p>
      {list.length ? (
        <>
          <DataTable head={['', 'Product', 'In stock', 'Sells per day', 'Days left', 'On order', 'Order']}>
            {list.map((x) => (
              <tr key={x.item.id}>
                <td className={td}>
                  <input
                    type="checkbox"
                    aria-label={'Include ' + x.item.name}
                    checked={pick[x.item.id] !== false}
                    onChange={(e) => Pick({ ...pick, [x.item.id]: e.target.checked })}
                  />
                </td>
                <td className={td}>{x.item.name}</td>
                <td className={td}>
                  {qtyFmt(x.onHand)} {x.item.unit}
                </td>
                <td className={td}>{qtyFmt(r2(x.perDay))}</td>
                <td className={td + (x.days !== null && x.days <= 3 ? ' text-[var(--danger)] font-semibold' : '')}>
                  {x.days === null ? '—' : x.days <= 0 ? 'Out' : x.days}
                </td>
                <td className={td}>{x.onOrder ? qtyFmt(x.onOrder) : '—'}</td>
                <td className={td}>
                  <input
                    aria-label={'Order quantity · ' + x.item.name}
                    className="input w-24 rounded-lg border bg-transparent px-2 py-1"
                    type="number"
                    min="0"
                    value={qty[x.item.id] ?? String(x.suggest)}
                    onChange={(e) => Q({ ...qty, [x.item.id]: e.target.value })}
                  />
                </td>
              </tr>
            ))}
          </DataTable>
          <Action
            disabled={!chosen.length}
            onClick={() =>
              p.order(
                chosen
                  .map((x) => ({
                    item: x.item.id,
                    qty: num(qty[x.item.id] ?? x.suggest),
                    cost: num(p.R.avg[x.item.id]) || num(x.item.buy),
                    price: 0,
                  }))
                  .filter((l) => l.qty > 0),
              )
            }
          >
            Create purchase order from {chosen.length} product(s)
          </Action>
        </>
      ) : (
        <p className="muted">Nothing needs reordering right now.</p>
      )}
    </Panel>
  )
}

function Returns(p: ModuleProps) {
  const [supplier, S] = useState('')
  const [wh, W] = useState(p.book.whs[0]?.id || '')
  const [pay, P] = useState('credit')
  const [reason, Reason] = useState('')
  const [lines, L] = useState<Line[]>([])
  const [date, D] = useState(todayStr())
  const a = useRun(p.busy)
  const past = p.book.tx.filter((t) => t.type === 'preturn').reverse()
  return (
    <div className="space-y-6">
      <Panel title="Return goods to a supplier">
        <p className="text-sm muted">
          Damaged, expired or wrong goods sent back. Stock goes down, and the supplier either reduces what you owe them or
          refunds you. Unit cost is the value the supplier accepts for each item.
        </p>
        <Grid>
          <SupplierInput book={p.book} value={supplier} onChange={S} />
          <Select label="Return from" value={wh} options={p.book.whs.map((w) => [w.id, w.name])} onChange={(e: any) => W(e.target.value)} />
          <Select
            label="Settled by"
            value={pay}
            options={payOpts(p.book, 'Reduce what we owe them')}
            onChange={(e: any) => P(e.target.value)}
          />
          <Input label="Date" type="date" value={date} max={todayStr()} onChange={(e: any) => D(e.target.value)} />
          <Input label="Reason" value={reason} placeholder="e.g. expired, damaged" onChange={(e: any) => Reason(e.target.value)} />
        </Grid>
        <Lines
          book={p.book}
          lines={lines}
          setLines={(x) => L(x.map((l) => (l.item && !l.cost ? { ...l, cost: r2(num(p.R.avg[l.item])) } : l)))}
          cost
        />
        <p className="text-lg font-semibold">Return value {fmt(lines.reduce((s, l) => s + num(l.qty) * num(l.cost), 0))}</p>
        {a.error}
        <Action
          disabled={a.disabled}
          onClick={() =>
            a.run(async () => {
              if (!supplier.trim()) throw Error('Enter the supplier name.')
              if (!reason.trim()) throw Error('Enter a reason for the return.')
              await p.mutate((b) => {
                lockCheck(b, date)
                checkLines(b, lines)
                if (!payOpts(b, 'Credit').some((x) => x[0] === pay)) throw Error('Choose a valid payment account.')
                if (pay === 'credit' && num((p.R.cred as RecordData)[supplier.trim()]) <= 0 && !window.confirm('You do not owe this supplier anything. Record the return as credit they owe you?'))
                  throw Error('Choose a refund account instead.')
                validateStock(b, lines, wh)
                addTx(
                  b,
                  {
                    type: 'preturn',
                    supplier: supplier.trim(),
                    wh,
                    pay,
                    note: reason.trim(),
                    lines: lines.map((l) => ({ item: l.item, qty: num(l.qty), cost: num(l.cost), price: 0 })),
                  },
                  date,
                )
              }, 'Supplier return saved')
              L([])
              Reason('')
            })
          }
        >
          Save return
        </Action>
      </Panel>
      {past.length > 0 && (
        <Panel title="Past returns">
          <DataTable head={['Date', 'Reference', 'Supplier', 'Reason', 'Value', 'Status']}>
            {past.map((t) => (
              <tr key={t.id}>
                <td className={td}>{t.date}</td>
                <td className={td}>{t.no}</td>
                <td className={td} data-no-translate>
                  {t.supplier}
                </td>
                <td className={td}>{t.note}</td>
                <td className={td}>{fmt(num(p.R.der[t.id]?.total) || t.lines.reduce((s: number, l: any) => s + l.qty * l.cost, 0))}</td>
                <td className={td}>{t.void ? 'Voided' : 'Posted'}</td>
              </tr>
            ))}
          </DataTable>
        </Panel>
      )}
    </div>
  )
}

/** Physical count for one location: only products you enter a count for are adjusted. */
export function Stocktake(p: ModuleProps) {
  const [wh, W] = useState(p.book.whs[0]?.id || '')
  const [counts, C] = useState<Record<string, string>>({})
  const [q, Q] = useState('')
  const [date, D] = useState(todayStr())
  const a = useRun(p.busy)
  const items = p.book.items.filter((i) => !i.raw)
  const rows = items
    .filter((i) => !q || (i.name + ' ' + (i.code || '')).toLowerCase().includes(q.toLowerCase()))
    .map((i) => {
      const recorded = r2(num(p.R.stock[i.id]?.[wh]))
      const has = counts[i.id] !== undefined && counts[i.id] !== ''
      const diff = has ? r2(num(counts[i.id]) - recorded) : 0
      const unit = num(p.R.avg[i.id]) || num(i.buy)
      return { i, recorded, has, diff, value: r2(diff * unit) }
    })
  const entered = items
    .map((i) => ({ i, recorded: r2(num(p.R.stock[i.id]?.[wh])), counted: counts[i.id] }))
    .filter((x) => x.counted !== undefined && x.counted !== '')
  const changes = entered.map((x) => ({ item: x.i.id, diff: r2(num(x.counted) - x.recorded) })).filter((x) => x.diff)
  const net = r2(
    changes.reduce((s, c) => s + c.diff * (num(p.R.avg[c.item]) || num(itemById(p.book, c.item)?.buy)), 0),
  )
  const sheet: Report = {
    title: 'Stock count sheet · ' + whName(p.book, wh),
    sub: `${date} · counted by: ____________________`,
    cols: [{ t: 'Product' }, { t: 'Code' }, { t: 'Unit' }, { t: 'Counted', a: 'right' }],
    rows: items.map((i) => ({ c: [i.name, i.code || '', i.unit, '__________'] })),
  }
  const past = p.book.tx.filter((t) => t.type === 'count').reverse()
  return (
    <div className="space-y-6">
      <Panel title="Stocktake">
        <p className="text-sm muted">
          Count what is physically on the shelf and enter it. Only products you enter a count for are adjusted; the rest are
          left alone, so you can count one shelf at a time.
        </p>
        <Grid>
          <Select label="Location" value={wh} options={p.book.whs.map((w) => [w.id, w.name])} onChange={(e: any) => { W(e.target.value); C({}) }} />
          <Input label="Count date" type="date" value={date} max={todayStr()} onChange={(e: any) => D(e.target.value)} />
          <Input label="Search products" value={q} onChange={(e: any) => Q(e.target.value)} />
        </Grid>
        <div className="flex flex-wrap gap-2">
          <Action onClick={() => printReport(p.book, sheet)}>Print count sheet</Action>
        </div>
        <DataTable head={['Product', 'In the books', 'Counted', 'Difference', 'Value']}>
          {rows.map((r) => (
            <tr key={r.i.id}>
              <td className={td}>
                {r.i.name}
                {r.i.code && <small className="block muted">{r.i.code}</small>}
              </td>
              <td className={td}>
                {qtyFmt(r.recorded)} {r.i.unit}
              </td>
              <td className={td}>
                <input
                  aria-label={'Counted · ' + r.i.name}
                  className="input w-24 rounded-lg border bg-transparent px-2 py-1"
                  type="number"
                  min="0"
                  step="any"
                  value={counts[r.i.id] ?? ''}
                  onChange={(e) => C({ ...counts, [r.i.id]: e.target.value })}
                />
              </td>
              <td className={td + (r.diff < 0 ? ' text-[var(--danger)] font-semibold' : '')}>
                {r.has ? (r.diff > 0 ? '+' : '') + qtyFmt(r.diff) : '—'}
              </td>
              <td className={td}>{r.has && r.diff ? fmt(r.value) : '—'}</td>
            </tr>
          ))}
        </DataTable>
        <p className="font-semibold">
          {entered.length} counted · {changes.length} with a difference · net {fmt(net)}
        </p>
        {a.error}
        <Action
          disabled={a.disabled || !entered.length}
          onClick={() =>
            a.run(async () => {
              if (entered.some((x) => !(num(x.counted) >= 0) || !Number.isFinite(Number(x.counted)))) throw Error('Counts cannot be negative.')
              if (!changes.length) {
                C({})
                p.notify('Stocktake matches the books. Nothing to adjust.')
                return
              }
              if (!window.confirm(`Post ${changes.length} stock adjustment(s), net ${fmt(net)}?`)) return
              await p.mutate((b) => {
                lockCheck(b, date)
                if (!b.whs.some((w) => w.id === wh)) throw Error('Select a valid stock location.')
                addTx(b, { type: 'count', wh, lines: changes, counted: entered.length, note: 'Stocktake' }, date)
              }, 'Stocktake posted')
              C({})
            })
          }
        >
          Post stocktake
        </Action>
      </Panel>
      {past.length > 0 && (
        <Panel title="Past stocktakes">
          <DataTable head={['Date', 'Reference', 'Location', 'Products adjusted', 'Net value', 'Status']}>
            {past.map((t) => (
              <tr key={t.id}>
                <td className={td}>{t.date}</td>
                <td className={td}>{t.no}</td>
                <td className={td}>{whName(p.book, t.wh)}</td>
                <td className={td}>{t.lines.length}</td>
                <td className={td}>{fmt(num(p.R.der[t.id]?.total))}</td>
                <td className={td}>{t.void ? 'Voided' : 'Posted'}</td>
              </tr>
            ))}
          </DataTable>
        </Panel>
      )}
    </div>
  )
}
