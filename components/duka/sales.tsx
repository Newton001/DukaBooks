'use client'

import { useState } from 'react'
import { Book, ModuleProps, RecordData } from '@/lib/duka/types'
import {
  addDaysStr,
  addTx,
  contactByName,
  fmt2,
  fromInc,
  itemById,
  lockCheck,
  monthStart,
  num,
  payOpts,
  priceOf,
  r2,
  replay,
  S,
  todayStr,
  toInc,
  uid,
  validateStock,
} from '@/lib/duka/engine'
import { exportInvoice } from '@/lib/duka/exports'
import { Action, DataTable, Grid, Input, Panel, Select } from './operations'

type CartLine = { item: string; qty: number; price: number; pack?: string }
type Mode = 'sale' | 'invoice' | 'quote' | 'creditnote'
const td = 'border-b p-3 tabular-nums'
const totalOf = (x: RecordData) =>
  r2((x.lines || []).reduce((a: number, l: RecordData) => a + num(l.qty) * num(l.price), 0))
function useWork(p: ModuleProps) {
  const [error, E] = useState('')
  const [working, W] = useState(false)
  return {
    error,
    disabled: p.busy || working,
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

/* Unallocated source-compatible receipts settle oldest credit sales first. Explicit
   invoice allocations are honoured before FIFO; WHT clears debt without cash. */
export function invoiceBalances(b: Book) {
  const remaining: Record<string, number> = {}
  const credits = b.tx.filter((x) => !x.void && x.type === 'sale' && x.pay === 'credit')
  credits.forEach((x) => (remaining[x.id] = totalOf(x)))
  for (const x of b.tx.filter(
    (x) => !x.void && (x.type === 'receipt' || (x.type === 'creditnote' && x.pay === 'credit')),
  )) {
    let amount = x.type === 'receipt' ? num(x.amount) + num(x.wht) : totalOf(x)
    const allocations = x.allocations || {}
    for (const id of Object.keys(allocations)) {
      const inv = credits.find((i) => i.id === id && i.customer === x.customer)
      if (!inv) continue
      const used = Math.min(remaining[id], Math.max(0, num(allocations[id])), amount)
      remaining[id] -= used
      amount -= used
    }
    for (const inv of credits.filter((i) => i.customer === x.customer)) {
      const used = Math.min(remaining[inv.id], Math.max(0, amount))
      remaining[inv.id] -= used
      amount -= used
    }
  }
  return remaining
}

export function POS(
  p: ModuleProps & { invoiceMode?: boolean; mode?: Mode; initial?: RecordData; onSaved?: () => void },
) {
  const { book } = p
  const a = useWork(p)
  const [mode, M] = useState<Mode>(p.mode || (p.invoiceMode ? 'invoice' : 'sale'))
  const [query, Q] = useState('')
  const [lines, L] = useState<CartLine[]>(() => structuredClone(p.initial?.lines || []))
  const [date, D] = useState(p.initial?.date || todayStr())
  const [customer, C] = useState(p.initial?.customer || '')
  const [wh, W] = useState(p.initial?.wh || S(book).wh || book.whs[0]?.id || '')
  const [pay, P] = useState(p.initial?.pay || (p.invoiceMode ? 'credit' : S(book).pay))
  const [tier, T] = useState(p.initial?.tier || '')
  const [rep, Rep] = useState(p.initial?.rep || '')
  const [cu, CU] = useState(p.initial?.cu || '')
  const [due, Due] = useState(p.initial?.due || addDaysStr(todayStr(), 30))
  const [note, N] = useState(p.initial?.note || '')
  const [tender, Tender] = useState('')
  const [heldId, HeldId] = useState('')
  const total = r2(lines.reduce((a, l) => a + l.qty * l.price, 0))
  function update(i: number, change: Partial<CartLine>) {
    L(lines.map((l, j) => (i === j ? { ...l, ...change } : l)))
  }
  function reprice(next: string) {
    T(next)
    L(
      lines.map((l) => {
        const it = itemById(book, l.item)
        return it ? { ...l, price: toInc(book, it, priceOf(it, next)) } : l
      }),
    )
  }
  function chooseCustomer(name: string) {
    C(name)
    const c = contactByName(book, name)
    if (c) {
      reprice(c.tier || '')
      Due(addDaysStr(date, c.terms == null ? 30 : num(c.terms)))
    }
  }
  function add(id: string) {
    const it = itemById(book, id)
    if (!it) return
    const found = lines.findIndex((l) => l.item === id && !l.pack)
    if (found >= 0) update(found, { qty: lines[found].qty + 1 })
    else L([...lines, { item: id, qty: 1, price: toInc(book, it, priceOf(it, tier)) }])
  }
  function snapshot() {
    return { lines: structuredClone(lines), customer, wh, pay, tier, rep, cu, due, note, date, mode }
  }
  function reset() {
    L([])
    CU('')
    Tender('')
    N('')
    HeldId('')
  }
  function validate(b: Book, kind: Mode) {
    lockCheck(b, date)
    if (rep && !b.reps.some((r) => r.id === rep)) throw Error('Select a valid representative.')
    if (tier && !b.tiers.some((t) => t.id === tier)) throw Error('Select a valid price tier.')
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw Error('Choose a valid transaction date.')
    if (!b.whs.some((w) => w.id === wh)) throw Error('Choose a valid stock location.')
    if (!lines.length) throw Error('Add products first.')
    lines.forEach((l) => {
      if (
        !itemById(b, l.item) ||
        !Number.isFinite(l.qty) ||
        l.qty <= 0 ||
        !Number.isFinite(l.price) ||
        l.price < 0
      )
        throw Error('Check product quantities and prices.')
    })
    if (!payOpts(b, 'Customer credit').some((x) => x[0] === pay))
      throw Error('Select a valid payment account.')
    const named = customer.trim()
    if (
      (pay === 'credit' || kind === 'invoice' || kind === 'quote') &&
      (!named || named.toLowerCase() === 'walk-in')
    )
      throw Error('Enter a named customer.')
    if (kind === 'invoice' && (!due || due < date))
      throw Error('Due date must be on or after the invoice date.')
    if (kind === 'invoice' && S(b).cuInv && !cu.trim()) throw Error('A CU number is required for invoices.')
    if (cu.trim() && b.tx.some((x) => !x.void && x.cu === cu.trim()))
      throw Error('This CU number is already recorded.')
    if (kind === 'sale' || kind === 'invoice') {
      validateStock(b, lines, wh)
      if (pay === 'cash' && tender !== '' && num(tender) < total)
        throw Error('Cash tendered must cover the total.')
      if (pay === 'credit') {
        const c = contactByName(b, named)
        if (c && num(c.limit) > 0 && num(replay(b).deb[c.name]) + total > num(c.limit) + 0.005)
          throw Error('This sale exceeds the customer credit limit.')
      }
    }
  }
  async function save(kind: Mode) {
    await a.run(async () => {
      if (
        kind === 'creditnote' &&
        !window.confirm(
          'Post this credit note, return these quantities to stock and refund / credit the selected account?',
        )
      )
        return
      await p.mutate(
        (b) => {
          validate(b, kind)
          if (p.initial?.id && p.initial?.type === 'quote' && kind === 'invoice') {
            const quote = b.quotes.find((q) => q.id === p.initial?.id)
            if (!quote || quote.converted) throw Error('This quotation was deleted or already converted.')
          }
          if (heldId && !b.held.some((h) => h.id === heldId))
            throw Error('This held ticket was already completed or dropped.')
          const data = {
            ...snapshot(),
            customer: contactByName(b, customer.trim())?.name || customer.trim() || 'Walk-in',
            cu: cu.trim(),
            lines: structuredClone(lines),
          }
          if (kind === 'quote') {
            b.quotes.push({ ...data, id: uid(), type: 'quote', ts: Date.now(), no: 'Q' + uid().slice(1, 9) })
          } else {
            addTx(
              b,
              {
                ...data,
                type: kind === 'creditnote' ? 'creditnote' : 'sale',
                inv: kind === 'invoice',
                ...(kind === 'invoice' ? { due } : {}),
              },
              date,
            )
          }
          if (heldId) b.held = b.held.filter((h) => h.id !== heldId)
          if (p.initial?.id && p.initial?.type === 'quote' && kind === 'invoice') {
            const q = b.quotes.find((q) => q.id === p.initial?.id)
            if (q) {
              q.converted = true
              q.convertedAt = Date.now()
            }
          }
        },
        kind === 'quote'
          ? 'Quotation saved'
          : kind === 'creditnote'
            ? 'Credit note saved'
            : kind === 'invoice'
              ? 'Invoice saved'
              : 'Sale saved',
      )
      reset()
      p.onSaved?.()
    })
  }
  const results = book.items.filter(
    (i) => !i.raw && (i.name + ' ' + (i.code || '')).toLowerCase().includes(query.toLowerCase()),
  )
  return (
    <div className="space-y-6">
      {a.error && (
        <p role="alert" className="rounded-lg border border-red-300 p-3 text-red-600">
          {a.error}
        </p>
      )}
      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(360px,0.85fr)]">
        <Panel title="Product counter">
          <Input
            label="Search product name or code"
            value={query}
            onChange={(e: any) => Q(e.target.value)}
            onKeyDown={(e: any) => {
              if (e.key === 'Enter' && results.length === 1) {
                add(results[0].id)
                Q('')
              }
            }}
          />
          <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
            {results.map((i) => (
              <button
                type="button"
                key={i.id}
                onClick={() => add(i.id)}
                className="rounded-xl border border-[var(--line)] p-4 text-left hover:bg-[var(--soft)]"
              >
                <span className="block font-semibold">{i.name}</span>
                <span className="block text-sm">{fmt2(toInc(book, i, priceOf(i, tier)))}</span>
                <small className="opacity-60">
                  {num(p.R.stock[i.id]?.[wh])} {i.unit} available {i.code ? '· ' + i.code : ''}
                </small>
              </button>
            ))}
          </div>
          {!results.length && (
            <p className="py-8 text-center opacity-60">
              No matching products. Add products in Stock to begin selling.
            </p>
          )}
        </Panel>
        <div className="space-y-6">
          <Panel
            title={
              mode === 'invoice'
                ? 'New invoice'
                : mode === 'quote'
                  ? 'New quotation'
                  : mode === 'creditnote'
                    ? 'Credit note / empties return'
                    : 'Current sale'
            }
          >
            <Grid>
              <Select
                label="Document"
                value={mode}
                onChange={(e: any) => M(e.target.value)}
                options={[
                  ['sale', 'Till sale'],
                  ['invoice', 'Invoice'],
                  ['quote', 'Quotation'],
                  ['creditnote', 'Credit note / return'],
                ]}
              />
              <Input label="Date" type="date" value={date} onChange={(e: any) => D(e.target.value)} />
              <Input
                label="Customer"
                list="pos-customers"
                value={customer}
                onChange={(e: any) => chooseCustomer(e.target.value)}
              />
              <datalist id="pos-customers">
                {book.contacts
                  .filter((c) => c.role !== 'supplier')
                  .map((c) => (
                    <option key={c.id} value={c.name} />
                  ))}
              </datalist>
              <Select
                label="Stock location"
                value={wh}
                options={book.whs.map((w) => [w.id, w.name])}
                onChange={(e: any) => W(e.target.value)}
              />
              <Select
                label="Price tier"
                value={tier}
                options={[['', 'Standard'], ...book.tiers.map((t) => [t.id, t.name])]}
                onChange={(e: any) => reprice(e.target.value)}
              />
              <Select
                label="Sales representative"
                value={rep}
                options={[['', 'Unassigned'], ...book.reps.map((r) => [r.id, r.name])]}
                onChange={(e: any) => Rep(e.target.value)}
              />
            </Grid>
            <div className="space-y-3">
              {lines.map((l, i) => {
                const it = itemById(book, l.item)
                return (
                  <div className="rounded-lg border p-3 space-y-3" key={i}>
                    <div className="flex items-center justify-between gap-2">
                      <strong>{it?.name || l.item}</strong>
                      <Action
                        aria-label={`Remove ${it?.name}`}
                        onClick={() => L(lines.filter((_, j) => j !== i))}
                      >
                        Remove
                      </Action>
                    </div>
                    <div className="grid grid-cols-3 gap-2">
                      <Select
                        label="Unit / pack"
                        value={l.pack || ''}
                        options={[
                          ['', it?.unit || 'Base unit'],
                          ...(it?.packs || []).map((pk: RecordData, index: number) => [
                            String(index),
                            `${pk.name} (${pk.qty || pk.n || pk.size})`,
                          ]),
                        ]}
                        onChange={(e: any) => {
                          const pk = it?.packs[num(e.target.value)]
                          update(i, {
                            pack: e.target.value,
                            qty: e.target.value === '' ? 1 : num(pk?.qty || pk?.n || pk?.size),
                          })
                        }}
                      />
                      <Input
                        label="Base qty"
                        type="number"
                        step="any"
                        min="0.001"
                        value={l.qty}
                        onChange={(e: any) => update(i, { qty: num(e.target.value) })}
                      />
                      <Input
                        label={S(book).pexc ? 'Unit price ex VAT' : 'Unit price (KSh)'}
                        type="number"
                        step="any"
                        min="0"
                        value={it ? fromInc(book, it, l.price) : l.price}
                        onChange={(e: any) =>
                          update(i, {
                            price: it ? toInc(book, it, num(e.target.value)) : num(e.target.value),
                          })
                        }
                      />
                    </div>
                    <div className="text-right font-medium">{fmt2(l.qty * l.price)}</div>
                  </div>
                )
              })}
              {!lines.length && (
                <p className="rounded-lg border border-dashed p-6 text-center opacity-60">
                  Choose products to build this ticket.
                </p>
              )}
            </div>
            <Grid>
              <Select
                label={mode === 'creditnote' ? 'Refund / credit account' : 'Payment account'}
                value={pay}
                options={payOpts(book, 'Customer credit')}
                onChange={(e: any) => P(e.target.value)}
              />
              <Input label="CU number" value={cu} onChange={(e: any) => CU(e.target.value)} />
              {mode === 'invoice' && (
                <Input label="Due date" type="date" value={due} onChange={(e: any) => Due(e.target.value)} />
              )}
              <Input label="Note / reference" value={note} onChange={(e: any) => N(e.target.value)} />
              {pay === 'cash' && mode !== 'quote' && mode !== 'creditnote' && (
                <Input
                  label="Cash tendered (optional)"
                  type="number"
                  step="any"
                  min="0"
                  value={tender}
                  onChange={(e: any) => Tender(e.target.value)}
                />
              )}
            </Grid>
            <div className="flex justify-between border-t pt-4 text-2xl font-semibold">
              <span>Total</span>
              <span>{fmt2(total)}</span>
            </div>
            {pay === 'cash' && tender !== '' && (
              <p>
                Change: {fmt2(Math.max(0, num(tender) - total))}
                {num(tender) < total ? ' · Cash tendered is below total' : ''}
              </p>
            )}
            <div className="flex flex-wrap gap-2">
              <Action
                disabled={a.disabled || !lines.length}
                onClick={() => {
                  if (
                    pay === 'cash' &&
                    tender !== '' &&
                    num(tender) < total &&
                    mode !== 'quote' &&
                    mode !== 'creditnote'
                  ) {
                    p.notify('Cash tendered must cover the total.')
                    return
                  }
                  void save(mode)
                }}
              >
                {mode === 'quote'
                  ? 'Save quotation'
                  : mode === 'creditnote'
                    ? 'Post credit note'
                    : mode === 'invoice'
                      ? 'Save invoice'
                      : 'Complete sale'}
              </Action>
              <Action
                disabled={a.disabled || !lines.length}
                onClick={() =>
                  a.run(async () => {
                    await p.mutate((b) => {
                      if (!lines.length) throw Error('Add products first.')
                      const id = heldId || uid()
                      const existing = b.held.find((h) => h.id === id)
                      if (existing) Object.assign(existing, snapshot())
                      else b.held.push({ ...snapshot(), id, ts: Date.now() })
                    }, 'Ticket held')
                    reset()
                  })
                }
              >
                Hold ticket
              </Action>
              <Action
                onClick={() => {
                  if (!lines.length || window.confirm('Clear the current unsaved ticket?')) reset()
                }}
              >
                Clear
              </Action>
            </div>
            <p className="text-xs opacity-60">
              Prices stored VAT-inclusive where applicable. Credit notes return stock and refund the selected
              payment account or reduce customer debt. M-Pesa and CU are bookkeeping records only.
            </p>
          </Panel>
        </div>
      </div>
      <Panel title="Held tickets">
        <DataTable head={['Customer', 'Held', 'Total', 'Actions']}>
          {book.held.map((h) => (
            <tr key={h.id}>
              <td className={td}>{h.customer || 'Walk-in'}</td>
              <td className={td}>{h.ts ? new Date(h.ts).toLocaleString() : h.date}</td>
              <td className={td}>{fmt2(totalOf(h))}</td>
              <td className={td}>
                <Action
                  disabled={a.disabled}
                  onClick={() => {
                    if (lines.length && !window.confirm('Replace the unsaved ticket with this held ticket?'))
                      return
                    L(structuredClone(h.lines || []))
                    C(h.customer || '')
                    W(h.wh || wh)
                    P(h.pay || 'cash')
                    T(h.tier || '')
                    Rep(h.rep || '')
                    CU(h.cu || '')
                    Due(h.due || due)
                    N(h.note || '')
                    D(h.date || todayStr())
                    M(h.mode || 'sale')
                    HeldId(h.id)
                  }}
                >
                  Recall
                </Action>{' '}
                <Action
                  disabled={a.disabled}
                  onClick={() =>
                    a.run(async () => {
                      if (!window.confirm('Drop this held ticket permanently?')) return
                      await p.mutate((b) => {
                        b.held = b.held.filter((x) => x.id !== h.id)
                      }, 'Held ticket dropped')
                      if (heldId === h.id) HeldId('')
                    })
                  }
                >
                  Drop
                </Action>
              </td>
            </tr>
          ))}
        </DataTable>
      </Panel>
      <Shifts {...p} />
      <Panel title="Recent sales">
        <DataTable head={['Date', 'Reference', 'Customer', 'Payment', 'Total', 'Document']}>
          {[...book.tx]
            .reverse()
            .filter((x) => !x.void && ['sale', 'creditnote'].includes(x.type))
            .slice(0, 20)
            .map((x) => (
              <tr key={x.id}>
                <td className={td}>{x.date}</td>
                <td className={td}>{x.no}</td>
                <td className={td}>{x.customer || 'Walk-in'}</td>
                <td className={td}>{x.pay}</td>
                <td className={td}>{fmt2(totalOf(x))}</td>
                <td className={td}>
                  <Action onClick={() => exportInvoice(book, x)}>PDF</Action>
                </td>
              </tr>
            ))}
        </DataTable>
      </Panel>
    </div>
  )
}

function shiftExpected(b: Book, shift: RecordData) {
  const after = {
    ...b,
    tx: b.tx.filter(
      (x) =>
        num(x.ts) >= num(shift.openedAt || shift.ts) && (!shift.closedAt || num(x.ts) <= num(shift.closedAt)),
    ),
  }
  const R = replay(after)
  return r2(
    num(shift.opening) +
      R.J.reduce(
        (a, e) =>
          a +
          e.lines
            .filter((l: RecordData) => l.acc === '1000')
            .reduce((a: number, l: RecordData) => a + l.dr - l.cr, 0),
        0,
      ),
  )
}
function Shifts(p: ModuleProps) {
  const a = useWork(p)
  const [opening, O] = useState('')
  const [counted, C] = useState('')
  const [name, N] = useState('')
  const open = p.book.shifts.find((s) => !s.closedAt && !s.closed)
  return (
    <Panel title="Cash shifts">
      {a.error && <p role="alert">{a.error}</p>}
      {open ? (
        <>
          <p>
            Open shift · {open.name || 'Till'} · Opening {fmt2(num(open.opening))} · Expected{' '}
            {fmt2(shiftExpected(p.book, open))}
          </p>
          <Input
            label="Counted closing cash (KSh)"
            type="number"
            min="0"
            step="any"
            value={counted}
            onChange={(e: any) => C(e.target.value)}
          />
          {counted !== '' && <p>Difference: {fmt2(num(counted) - shiftExpected(p.book, open))}</p>}
          <Action
            disabled={a.disabled}
            onClick={() =>
              a.run(async () => {
                if (counted === '' || num(counted) < 0) throw Error('Enter a non-negative cash count.')
                if (!window.confirm('Close this shift and post any cash difference?')) return
                await p.mutate((b) => {
                  lockCheck(b, todayStr())
                  const s = b.shifts.find((s) => s.id === open.id)
                  if (!s || s.closedAt || s.closed) throw Error('This shift has already closed.')
                  const expected = shiftExpected(b, s),
                    diff = r2(num(counted) - expected)
                  if (diff) addTx(b, { type: 'cashdiff', amount: diff, note: 'Shift ' + s.id, shift: s.id })
                  Object.assign(s, {
                    expected,
                    counted: num(counted),
                    difference: diff,
                    closed: true,
                    closedAt: Date.now(),
                    closedDate: todayStr(),
                  })
                }, 'Shift closed')
                C('')
              })
            }
          >
            Close shift
          </Action>
        </>
      ) : (
        <>
          <Grid>
            <Input label="Till / cashier label" value={name} onChange={(e: any) => N(e.target.value)} />
            <Input
              label="Opening float (KSh)"
              type="number"
              min="0"
              step="any"
              value={opening}
              onChange={(e: any) => O(e.target.value)}
            />
          </Grid>
          <Action
            disabled={a.disabled}
            onClick={() =>
              a.run(async () => {
                if (opening === '' || num(opening) < 0) throw Error('Enter a non-negative opening float.')
                await p.mutate((b) => {
                  lockCheck(b, todayStr())
                  if (b.shifts.some((s) => !s.closedAt && !s.closed)) throw Error('A shift is already open.')
                  b.shifts.push({
                    id: uid(),
                    name: name.trim(),
                    opening: num(opening),
                    openedAt: Date.now(),
                    ts: Date.now(),
                    date: todayStr(),
                  })
                }, 'Shift opened')
                O('')
              })
            }
          >
            Open shift
          </Action>
          <p className="text-xs opacity-60">
            The opening float is a cash count, not a new capital contribution.
          </p>
        </>
      )}
      <DataTable head={['Date', 'Till', 'Opening', 'Expected', 'Counted', 'Difference', 'Status']}>
        {[...p.book.shifts]
          .reverse()
          .slice(0, 20)
          .map((s) => (
            <tr key={s.id}>
              {[
                s.date,
                s.name || 'Till',
                fmt2(num(s.opening)),
                fmt2(s.closedAt ? num(s.expected) : shiftExpected(p.book, s)),
                s.closedAt ? fmt2(num(s.counted)) : '—',
                s.closedAt ? fmt2(num(s.difference)) : '—',
                s.closedAt || s.closed ? 'Closed' : 'Open',
              ].map((v, i) => (
                <td className={td} key={i}>
                  {v}
                </td>
              ))}
            </tr>
          ))}
      </DataTable>
    </Panel>
  )
}

export function Sales(p: ModuleProps) {
  const { book } = p
  const a = useWork(p)
  const [tab, T] = useState('overview')
  const [from, F] = useState(monthStart())
  const [to, To] = useState(todayStr())
  const [search, Q] = useState('')
  const [convert, Convert] = useState<RecordData | null>(null)
  const [customer, C] = useState('')
  const [amount, A] = useState('')
  const [wht, H] = useState('')
  const [pay, P] = useState('cash')
  const [date, D] = useState(todayStr())
  const [allocation, Alloc] = useState('')
  const [note, N] = useState('')
  const balances = invoiceBalances(book)
  const invoices = book.tx.filter((x) => !x.void && x.type === 'sale' && (x.inv || x.pay === 'credit'))
  const period = book.tx.filter((x) => !x.void && x.date >= from && x.date <= to)
  const netSales = period.reduce(
    (v, x) => v + (x.type === 'sale' ? totalOf(x) : x.type === 'creditnote' ? -totalOf(x) : 0),
    0,
  )
  const outstanding = Object.values(p.R.deb).reduce((a: number, v) => a + num(v), 0)
  const filtered = invoices.filter(
    (x) =>
      x.date >= from &&
      x.date <= to &&
      (x.no + ' ' + x.customer + ' ' + (x.cu || '')).toLowerCase().includes(search.toLowerCase()),
  )
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap gap-2">
        {[
          ['overview', 'Overview & invoices'],
          ['new', 'Create invoice'],
          ['receipts', 'Receive payment'],
          ['quotes', 'Quotations'],
          ['returns', 'Credit notes & empties'],
        ].map(([id, label]) => (
          <Action
            key={id}
            aria-pressed={tab === id}
            onClick={() => {
              T(id)
              Convert(null)
            }}
          >
            {label}
          </Action>
        ))}
      </div>
      {a.error && (
        <p role="alert" className="rounded-lg border border-red-300 p-3 text-red-600">
          {a.error}
        </p>
      )}
      {(tab === 'new' || convert) && (
        <POS
          key={convert?.id || 'new-invoice'}
          {...p}
          invoiceMode
          initial={convert || undefined}
          onSaved={() => {
            Convert(null)
            T('overview')
          }}
        />
      )}
      {tab === 'overview' && !convert && (
        <>
          <div className="grid gap-4 md:grid-cols-3">
            {[
              ['Net sales in period', netSales],
              ['Customer balances', outstanding],
              [
                'Overdue invoices',
                invoices
                  .filter((x) => x.due && x.due < todayStr())
                  .reduce((v, x) => v + num(balances[x.id]), 0),
              ],
            ].map(([label, value]) => (
              <section className="card rounded-xl border bg-[var(--surface)] p-5" key={String(label)}>
                <p className="text-sm opacity-60">{label}</p>
                <p className="mt-2 text-2xl font-semibold">{fmt2(num(value))}</p>
              </section>
            ))}
          </div>
          <Panel title="Invoices & customer credit">
            <Grid>
              <Input label="From" type="date" value={from} onChange={(e: any) => F(e.target.value)} />
              <Input label="To" type="date" value={to} onChange={(e: any) => To(e.target.value)} />
              <Input
                label="Search customer / reference / CU"
                value={search}
                onChange={(e: any) => Q(e.target.value)}
              />
            </Grid>
            <DataTable
              head={['Reference', 'Customer', 'Date / due', 'Total', 'Outstanding', 'Status', 'Actions']}
            >
              {filtered.map((x) => {
                const balance = num(balances[x.id])
                return (
                  <tr key={x.id}>
                    <td className={td}>{x.no}</td>
                    <td className={td}>{x.customer}</td>
                    <td className={td}>
                      {x.date}
                      <small className="block opacity-60">Due {x.due || 'Not set'}</small>
                    </td>
                    <td className={td}>{fmt2(totalOf(x))}</td>
                    <td className={td}>{fmt2(balance)}</td>
                    <td className={td}>
                      {balance < 0.005
                        ? 'Paid'
                        : x.due && x.due < todayStr()
                          ? 'Overdue'
                          : balance < totalOf(x)
                            ? 'Part paid'
                            : 'Unpaid'}
                    </td>
                    <td className={td}>
                      <Action onClick={() => exportInvoice(book, x)}>PDF</Action>
                      {balance > 0.005 && (
                        <Action
                          onClick={() => {
                            C(x.customer)
                            Alloc(x.id)
                            A(String(balance))
                            T('receipts')
                          }}
                        >
                          Receive payment
                        </Action>
                      )}
                    </td>
                  </tr>
                )
              })}
            </DataTable>
            {!filtered.length && <p className="py-4 opacity-60">No invoices in this selection.</p>}
            <p className="text-xs opacity-60">
              Invoice balances allocate explicit receipts first and other receipts / credit notes
              oldest-first. Customer opening balances are included in total receivables, not individual
              invoices.
            </p>
          </Panel>
          <Panel title="Recent receipts">
            <DataTable head={['Date', 'Reference', 'Customer', 'Received', 'Withholding', 'Payment account']}>
              {[...book.tx]
                .reverse()
                .filter((x) => !x.void && x.type === 'receipt')
                .slice(0, 30)
                .map((x) => (
                  <tr key={x.id}>
                    {[x.date, x.no, x.customer, fmt2(num(x.amount)), fmt2(num(x.wht)), x.pay].map((v, i) => (
                      <td className={td} key={i}>
                        {v}
                      </td>
                    ))}
                  </tr>
                ))}
            </DataTable>
          </Panel>
        </>
      )}
      {tab === 'receipts' && !convert && (
        <Panel title="Receive customer payment">
          <Grid>
            <Input
              label="Customer"
              list="receipt-customers"
              value={customer}
              onChange={(e: any) => {
                C(e.target.value)
                Alloc('')
              }}
            />
            <datalist id="receipt-customers">
              {Array.from(new Set([...book.contacts.map((c) => c.name), ...Object.keys(p.R.deb)])).map(
                (name) => (
                  <option key={name} value={name} />
                ),
              )}
            </datalist>
            <Input label="Payment date" type="date" value={date} onChange={(e: any) => D(e.target.value)} />
            <Input
              label="Cash received (KSh)"
              type="number"
              min="0"
              step="any"
              value={amount}
              onChange={(e: any) => A(e.target.value)}
            />
            <Input
              label="Withholding tax credit (KSh)"
              type="number"
              min="0"
              step="any"
              value={wht}
              onChange={(e: any) => H(e.target.value)}
            />
            <Select
              label="Payment account"
              options={payOpts(book)}
              value={pay}
              onChange={(e: any) => P(e.target.value)}
            />
            <Select
              label="Allocate to invoice"
              options={[
                ['', 'Oldest outstanding / on account'],
                ...invoices
                  .filter((x) => x.customer === customer && num(balances[x.id]) > 0.005)
                  .map((x) => [x.id, `${x.no} · ${fmt2(balances[x.id])}`]),
              ]}
              value={allocation}
              onChange={(e: any) => Alloc(e.target.value)}
            />
            <Input label="Reference / note" value={note} onChange={(e: any) => N(e.target.value)} />
          </Grid>
          <p>
            Customer balance: {fmt2(num(p.R.deb[customer]))} · Debt cleared by this receipt:{' '}
            {fmt2(num(amount) + num(wht))}
          </p>
          <Action
            disabled={a.disabled}
            onClick={() =>
              a.run(async () => {
                if (!customer.trim()) throw Error('Enter a named customer.')
                if (num(amount) < 0 || num(wht) < 0 || num(amount) + num(wht) <= 0)
                  throw Error('Enter a positive payment or withholding amount.')
                await p.mutate((b) => {
                  lockCheck(b, date)
                  if (!payOpts(b).some((x) => x[0] === pay)) throw Error('Select a valid payment account.')
                  const allocations: RecordData = {}
                  if (allocation) {
                    const x = b.tx.find(
                      (x) => x.id === allocation && !x.void && x.customer === customer && x.pay === 'credit',
                    )
                    if (!x) throw Error('The selected invoice is not available.')
                    const remaining = num(invoiceBalances(b)[allocation])
                    if (num(amount) + num(wht) > remaining + 0.005)
                      throw Error(
                        'The receipt exceeds this invoice balance. Use on-account allocation for an overpayment.',
                      )
                    allocations[allocation] = num(amount) + num(wht)
                  }
                  addTx(
                    b,
                    {
                      type: 'receipt',
                      customer: customer.trim(),
                      amount: num(amount),
                      wht: num(wht),
                      pay,
                      note,
                      allocations,
                      invoice: allocation || undefined,
                    },
                    date,
                  )
                }, 'Customer payment saved')
                A('')
                H('')
                N('')
                Alloc('')
              })
            }
          >
            Save receipt
          </Action>
        </Panel>
      )}
      {tab === 'quotes' && !convert && (
        <>
          <POS {...p} mode="quote" />
          <Panel title="Saved quotations">
            <DataTable head={['Reference', 'Date', 'Customer', 'Total', 'Status', 'Actions']}>
              {[...book.quotes].reverse().map((q) => (
                <tr key={q.id}>
                  <td className={td}>{q.no || q.id}</td>
                  <td className={td}>{q.date}</td>
                  <td className={td}>{q.customer}</td>
                  <td className={td}>{fmt2(totalOf(q))}</td>
                  <td className={td}>{q.converted ? 'Converted' : 'Open'}</td>
                  <td className={td}>
                    <Action onClick={() => exportInvoice(book, { ...q, type: 'quote' })}>PDF</Action>
                    <Action
                      disabled={!!q.converted || a.disabled}
                      onClick={() => Convert({ ...q, type: 'quote', date: todayStr(), pay: 'credit' })}
                    >
                      Convert to invoice
                    </Action>
                    <Action
                      disabled={a.disabled}
                      onClick={() =>
                        a.run(async () => {
                          if (!window.confirm('Delete this quotation? Posted invoices are not deleted.'))
                            return
                          await p.mutate((b) => {
                            b.quotes = b.quotes.filter((x) => x.id !== q.id)
                          }, 'Quotation deleted')
                        })
                      }
                    >
                      Delete
                    </Action>
                  </td>
                </tr>
              ))}
            </DataTable>
          </Panel>
        </>
      )}
      {tab === 'returns' && !convert && (
        <>
          <POS {...p} mode="creditnote" />
          <Panel title="Returnable empties by customer">
            <DataTable head={['Customer', 'Product', 'Issued', 'Returned', 'Outstanding']}>
              {empties(book).map((x, i) => (
                <tr key={i}>
                  {[x.customer, x.name, x.issued, x.returned, r2(x.issued - x.returned)].map((v, j) => (
                    <td className={td} key={j}>
                      {v}
                    </td>
                  ))}
                </tr>
              ))}
            </DataTable>
            <p className="text-sm opacity-60">
              Post a credit note for returned empties using the returnable product and customer. Edit the
              credit price to match the agreed refund, including zero where no refund is due.
            </p>
          </Panel>
          <Panel title="Credit note register">
            <DataTable head={['Date', 'Reference', 'Customer', 'Refund / credit', 'Amount', 'PDF']}>
              {[...book.tx]
                .reverse()
                .filter((x) => !x.void && x.type === 'creditnote')
                .map((x) => (
                  <tr key={x.id}>
                    <td className={td}>{x.date}</td>
                    <td className={td}>{x.no}</td>
                    <td className={td}>{x.customer}</td>
                    <td className={td}>{x.pay}</td>
                    <td className={td}>{fmt2(totalOf(x))}</td>
                    <td className={td}>
                      <Action onClick={() => exportInvoice(book, x)}>PDF</Action>
                    </td>
                  </tr>
                ))}
            </DataTable>
          </Panel>
        </>
      )}
    </div>
  )
}
function empties(b: Book) {
  const grouped: Record<string, { customer: string; name: string; issued: number; returned: number }> = {}
  b.tx
    .filter((x) => !x.void && ['sale', 'creditnote'].includes(x.type))
    .forEach((x) =>
      (x.lines || []).forEach((l: RecordData) => {
        const it = itemById(b, l.item)
        if (!it?.returnable) return
        const key = (x.customer || 'Walk-in') + '\0' + l.item
        const row = (grouped[key] ||= {
          customer: x.customer || 'Walk-in',
          name: it.name,
          issued: 0,
          returned: 0,
        })
        if (x.type === 'sale') row.issued += num(l.qty)
        else row.returned += num(l.qty)
      }),
    )
  return Object.values(grouped)
}
