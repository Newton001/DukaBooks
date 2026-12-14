'use client'

import { useRef, useState } from 'react'
import {
  ArrowLeft,
  ArrowRight,
  Banknote,
  CalendarDays,
  ChevronDown,
  CircleCheck,
  Landmark,
  Minus,
  Package,
  Phone,
  Plus,
  Printer,
  Receipt,
  ScanBarcode,
  Search,
  Share2,
  ShoppingCart,
  Smartphone,
  Split,
  Store,
  Trash2,
  UserRound,
  Wallet,
} from 'lucide-react'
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
import { deliveryNote, exportInvoice, printReport } from '@/lib/duka/exports'
import { Action, DataTable, Grid, Input, Panel, Select } from './operations'
import { CameraScan, Laybys, Recurring } from './finance'
import { SmsReceipt, StkBox, useIntegrations, useStk } from './integrations'
import { tenantRequest } from '@/lib/duka/tenant-client'
import { printReceipt } from '@/lib/duka/receipt'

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
  const [phone, SetPhone] = useState('')
  const [cat, Cat] = useState('')
  const [open, Open] = useState(-1) // cart line whose pack and price editor is shown
  const [cartView, CartView] = useState(false) // phones: product list or checkout
  const [more, More] = useState(false)
  const [done, Done] = useState<RecordData | null>(null)
  const [splits, Splits] = useState<{ pay: string; amount: string }[]>([])
  const [cam, Cam] = useState(false)
  const [manualMpesa, ManualMpesa] = useState(false)
  const conn = useIntegrations(p.businessId)
  const stkApi = useStk(p.businessId)
  const stkPaid = useRef<{ id: string; receipt: string; amount: number } | null>(null)
  const search = useRef<HTMLInputElement>(null)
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
    return { lines: structuredClone(lines), customer, wh, pay, tier, rep, cu, due, note, date, mode, ...(pay === 'split' ? { splits: splitData() } : {}) }
  }
  function reset() {
    L([])
    CU('')
    Tender('')
    N('')
    HeldId('')
    SetPhone('')
    Open(-1)
    Splits([])
    if (pay === 'split') P(S(book).pay)
  }
  function splitData() {
    return splits.map((x) => ({ pay: x.pay, amount: r2(num(x.amount)) })).filter((x) => x.amount > 0)
  }
  function startSplit() {
    P('split')
    Splits([
      { pay: 'mpesa', amount: '' },
      { pay: 'cash', amount: '' },
    ])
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
    if (pay === 'split') {
      if (kind !== 'sale') throw Error('Split payments are for till sales. Choose one method for this document.')
      const parts = splitData()
      if (parts.length < 2) throw Error('Enter amounts for at least two payment methods.')
      if (parts.some((x) => !payOpts(b).some((o) => o[0] === x.pay))) throw Error('Select a valid account for each part.')
      const sum = r2(parts.reduce((s, x) => s + x.amount, 0))
      if (Math.abs(sum - total) > 0.005) throw Error(`The parts add up to ${fmt2(sum)}, not ${fmt2(total)}.`)
    } else if (!payOpts(b, 'Customer credit').some((x) => x[0] === pay))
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
    let made: RecordData | null = null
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
            made = addTx(
              b,
              {
                ...data,
                type: kind === 'creditnote' ? 'creditnote' : 'sale',
                inv: kind === 'invoice',
                ...(kind === 'invoice' ? { due } : {}),
                ...(pay === 'mpesa' && phone.trim() ? { phone: phone.trim() } : {}),
                ...(kind === 'sale' && pay === 'mpesa' && stkPaid.current
                  ? { mpesaRequest: stkPaid.current.id, mpesaRef: stkPaid.current.receipt }
                  : {}),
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
      if (kind === 'sale' && made) Done({ ...(made as RecordData), total })
      const paid = stkPaid.current
      if (made && paid && p.businessId)
        void tenantRequest('mpesa-link', p.businessId, { id: paid.id, sale: (made as RecordData).no }).catch(() => undefined)
      stkPaid.current = null
      stkApi.clear()
      ManualMpesa(false)
      reset()
      p.onSaved?.()
    })
  }
  const sellable = book.items.filter((i) => !i.raw)
  const [pickGroup, PickGroup] = useState('')
  const usedCats = book.cats.filter((c) => sellable.some((i) => i.cat === c.id))
  const results = sellable.filter(
    (i) =>
      (!cat || i.cat === cat) && (i.name + ' ' + (i.code || '')).toLowerCase().includes(query.toLowerCase()),
  )
  // Variants of one product show as a single card; tapping it opens a chooser.
  const cards = Object.values(
    results.reduce<Record<string, { group: string; name: string; items: typeof results; min: number; max: number; stock: number }>>((m, i) => {
      if (!i.group) return m
      const price = toInc(book, i, priceOf(i, tier))
      const g = (m[i.group] ??= { group: i.group, name: i.groupName || i.name, items: [], min: price, max: price, stock: 0 })
      g.items.push(i)
      g.min = Math.min(g.min, price)
      g.max = Math.max(g.max, price)
      g.stock += num(p.R.stock[i.id]?.[wh])
      return m
    }, {}),
  )
  const chooser = pickGroup ? sellable.filter((i) => i.group === pickGroup) : []

  const payLabel = Object.fromEntries(payOpts(book, 'Customer credit'))
  const payName = (x: RecordData) =>
    x.pay === 'split'
      ? 'Split: ' + (x.splits || []).map((y: RecordData) => payLabel[y.pay] || y.pay).join(' + ')
      : x.pay === 'deposit'
        ? 'Lipa Pole Pole'
        : payLabel[x.pay] || x.pay
  const otherPays = payOpts(book, 'Customer credit').filter((x) => x[0] !== 'mpesa' && x[0] !== 'cash')
  const count = lines.reduce((s, l) => s + l.qty, 0)
  const title =
    mode === 'invoice'
      ? 'New invoice'
      : mode === 'quote'
        ? 'New quotation'
        : mode === 'creditnote'
          ? 'Credit note / return'
          : 'Current sale'
  // With M-Pesa connected, a till sale paid by M-Pesa asks the customer's phone first.
  const stkLive = conn.mpesa !== 'off' && mode === 'sale' && !manualMpesa
  async function requestMpesa() {
    try {
      validate(structuredClone(book), 'sale')
    } catch (e) {
      p.notify(e instanceof Error ? e.message : 'Check the sale.')
      return
    }
    if (!phone.trim()) {
      p.notify('Enter the customer’s M-Pesa number.')
      return
    }
    const amount = total
    const r = await stkApi.start(phone, amount, (book.shop || 'Duka').slice(0, 12))
    if (r?.status === 'paid') {
      stkPaid.current = { id: r.id, receipt: r.receipt || '', amount: r.amount }
      await save('sale')
    }
  }
  const actionLabel =
    mode === 'quote'
      ? 'Save quotation'
      : mode === 'creditnote'
        ? 'Post credit note'
        : mode === 'invoice'
          ? 'Save invoice'
          : pay === 'split'
            ? 'Complete split sale'
            : pay === 'mpesa' && stkLive
            ? 'Send M-Pesa request'
            : pay === 'mpesa'
            ? 'Record M-Pesa payment'
            : pay === 'cash'
              ? 'Complete cash sale'
              : 'Complete sale'
  // Scanners type the barcode then Enter: an exact code match wins, otherwise a single search hit.
  function enter() {
    const code = query.trim().toLowerCase()
    const exact = sellable.find((i) => (i.code || '').toLowerCase() === code)
    const hit = exact || (results.length === 1 ? results[0] : null)
    if (hit) {
      add(hit.id)
      Q('')
    }
  }
  function submit() {
    if (pay === 'mpesa' && stkLive) {
      void requestMpesa()
      return
    }
    if (pay === 'cash' && tender !== '' && num(tender) < total && mode !== 'quote' && mode !== 'creditnote') {
      p.notify('Cash tendered must cover the total.')
      return
    }
    void save(mode)
  }

  if (done)
    return (
      <div className="receipt-done">
        <div className="done-mark" aria-hidden>
          <CircleCheck size={64} strokeWidth={2.4} />
        </div>
        <h2>{['mpesa', 'cash', 'split'].includes(done.pay) ? 'Payment received' : 'Sale recorded'}</h2>
        <strong className="done-amount">{fmt2(done.total)}</strong>
        <span className="done-method">
          {done.pay === 'mpesa' ? <Smartphone size={20} /> : done.pay === 'cash' ? <Banknote size={20} /> : <Wallet size={20} />}
          {done.pay === 'split'
            ? done.splits.map((x: RecordData) => `${payLabel[x.pay] || x.pay} ${fmt2(x.amount)}`).join(' + ')
            : payLabel[done.pay] || done.pay}
        </span>
        <dl className="done-rows">
          <div>
            <dt>
              <Receipt size={20} aria-hidden /> Receipt
            </dt>
            <dd>{done.no}</dd>
          </div>
          <div>
            <dt>
              <CalendarDays size={20} aria-hidden /> Date &amp; time
            </dt>
            <dd>
              {new Date(done.ts).toLocaleString('en-KE', {
                weekday: 'short',
                day: 'numeric',
                month: 'short',
                year: 'numeric',
                hour: '2-digit',
                minute: '2-digit',
              })}
            </dd>
          </div>
          {done.mpesaRef && (
            <div>
              <dt>
                <Smartphone size={20} aria-hidden /> M-Pesa code
              </dt>
              <dd>{done.mpesaRef}</dd>
            </div>
          )}
          <div>
            <dt>
              <Store size={20} aria-hidden /> Shop
            </dt>
            <dd>{book.shop || 'Your shop'}</dd>
          </div>
          <div>
            <dt>
              <Landmark size={20} aria-hidden /> eTIMS
            </dt>
            <dd>
              <span className={'badge ' + (done.cu ? 'paid' : 'pending')}>{done.cu ? 'CU ' + done.cu : 'Pending'}</span>
            </dd>
          </div>
        </dl>
        <button className="done-share" onClick={() => exportInvoice(book, done)}>
          <Share2 size={22} aria-hidden /> Share receipt
        </button>
        <button
          className="done-share"
          onClick={() => {
            try {
              printReceipt(book, done)
            } catch (e) {
              p.notify(e instanceof Error ? e.message : 'Could not print.')
            }
          }}
        >
          <Printer size={22} aria-hidden /> Print receipt
        </button>
        <SmsReceipt business={p.businessId} sale={done} shop={book.shop} defaultPhone={done.phone || contactByName(book, done.customer)?.phone} />
        <button
          className="done-new"
          onClick={() => {
            Done(null)
            CartView(false)
          }}
        >
          <Plus size={24} aria-hidden /> New sale
        </button>
      </div>
    )

  return (
    <div className="space-y-6">
      {a.error && (
        <p role="alert" className="notice error">
          {a.error}
        </p>
      )}
      <div className={'pos-layout ' + (cartView ? 'show-cart' : '')}>
        <section className="pos-products">
          <div className="pos-search-row">
            <label className="pos-search">
              <Search size={20} aria-hidden />
              <input
                ref={search}
                placeholder="Search products by name or SKU…"
                aria-label="Search products by name or SKU"
                value={query}
                onChange={(e) => Q(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault()
                    enter()
                  }
                }}
              />
            </label>
            <button
              type="button"
              className="scan-btn"
              title="Use a USB or Bluetooth barcode scanner: scan with the search box selected"
              onClick={() => {
                Q('')
                if (typeof window !== 'undefined' && window.BarcodeDetector) Cam(true)
                else {
                  search.current?.focus()
                  p.notify('Ready to scan: scan the barcode now.')
                }
              }}
            >
              <ScanBarcode size={22} aria-hidden /> Scan barcode
            </button>
            {cam && (
              <CameraScan
                onClose={() => Cam(false)}
                onCode={(code) => {
                  Cam(false)
                  const hit = sellable.find((i) => (i.code || '').toLowerCase() === code.trim().toLowerCase())
                  if (hit) {
                    add(hit.id)
                    p.notify(hit.name + ' added')
                  } else p.notify('No product has the code ' + code + '. Add it to the product in Inventory.')
                }}
              />
            )}
          </div>
          {usedCats.length > 0 && (
            <div className="chips" role="group" aria-label="Categories">
              {[{ id: '', name: 'All' }, ...usedCats].map((c) => (
                <button key={c.id} className={cat === c.id ? 'active' : ''} aria-pressed={cat === c.id} onClick={() => Cat(c.id)}>
                  {c.name}
                </button>
              ))}
            </div>
          )}
          <div className="product-grid">
            {cards.map((g) =>
              g.group ? (
                <button type="button" key={'g' + g.group} onClick={() => PickGroup(g.group)} className="product-card">
                  <span className="product-thumb" aria-hidden>
                    {g.items[0].img ? <img src={g.items[0].img} alt="" /> : <Package size={40} strokeWidth={1.5} />}
                  </span>
                  <span className="product-name">{g.name}</span>
                  <span className="product-price">
                    {g.min === g.max ? fmt2(g.min) : `${fmt2(g.min)} – ${fmt2(g.max)}`}
                  </span>
                  <span className={'product-stock ' + (g.stock <= 0 ? 'out' : '')}>
                    {g.items.length} options · {g.stock <= 0 ? 'Out of stock' : `${g.stock} left`}
                  </span>
                  <span className="product-add" aria-hidden>
                    <ChevronDown size={20} />
                  </span>
                </button>
              ) : null,
            )}
            {results.filter((i) => !i.group && !(i.hasVariants && num(p.R.stock[i.id]?.[wh]) <= 0)).map((i) => {
              const left = num(p.R.stock[i.id]?.[wh])
              const inCart = lines.filter((l) => l.item === i.id).reduce((s, l) => s + l.qty, 0)
              return (
                <button type="button" key={i.id} onClick={() => add(i.id)} className="product-card">
                  <span className="product-thumb" aria-hidden>
                    {i.img ? <img src={i.img} alt="" /> : <Package size={40} strokeWidth={1.5} />}
                    {inCart > 0 && <span className="in-cart">{inCart}</span>}
                  </span>
                  <span className="product-name">{i.name}</span>
                  <span className="product-price">{fmt2(toInc(book, i, priceOf(i, tier)))}</span>
                  <span className={'product-stock ' + (left <= 0 ? 'out' : '')}>
                    {left <= 0 ? 'Out of stock' : `${left} ${i.unit} left`}
                  </span>
                  <span className="product-add" aria-hidden>
                    <Plus size={20} />
                  </span>
                </button>
              )
            })}
          </div>
          {chooser.length > 0 && (
            <div className="scan-modal" role="dialog" aria-label={'Choose ' + (chooser[0].groupName || '')} onClick={() => PickGroup('')}>
              <div className="variant-box" onClick={(e) => e.stopPropagation()}>
                <strong className="block text-lg">{chooser[0].groupName}</strong>
                <div className="variant-list">
                  {chooser.map((v) => {
                    const left = num(p.R.stock[v.id]?.[wh])
                    return (
                      <button
                        type="button"
                        key={v.id}
                        disabled={left <= 0}
                        onClick={() => {
                          add(v.id)
                          PickGroup('')
                        }}
                      >
                        <span data-no-translate>{v.variant || v.name}</span>
                        <small>
                          {fmt2(toInc(book, v, priceOf(v, tier)))} · {left <= 0 ? 'Out of stock' : `${left} left`}
                        </small>
                      </button>
                    )
                  })}
                </div>
                <Action onClick={() => PickGroup('')}>Close</Action>
              </div>
            </div>
          )}
          {!results.length && (
            <p className="py-8 text-center muted">
              {sellable.length ? 'No matching products.' : 'No products yet. Add products in Inventory to begin selling.'}
            </p>
          )}
          {lines.length > 0 && (
            <button className="view-cart" onClick={() => CartView(true)}>
              <ShoppingCart size={22} aria-hidden />
              View cart · {fmt2(total)}
              <ArrowRight size={22} aria-hidden />
            </button>
          )}
        </section>

        <aside className="pos-cart card" aria-label={title}>
          <div className="cart-head">
            <button className="icon-btn cart-back" aria-label="Back to products" onClick={() => CartView(false)}>
              <ArrowLeft size={22} />
            </button>
            <h2>{title}</h2>
            <select className="mode-select" aria-label="Document" value={mode} onChange={(e) => M(e.target.value as Mode)}>
              <option value="sale">Till sale</option>
              <option value="invoice">Invoice</option>
              <option value="quote">Quotation</option>
              <option value="creditnote">Credit note</option>
            </select>
          </div>
          <label className="customer-pick">
            <UserRound size={20} aria-hidden />
            <input
              list="pos-customers"
              placeholder="Walk-in customer"
              aria-label="Customer"
              value={customer}
              onChange={(e) => chooseCustomer(e.target.value)}
            />
            <ChevronDown size={18} aria-hidden />
          </label>
          <datalist id="pos-customers">
            {book.contacts
              .filter((c) => c.role !== 'supplier')
              .map((c) => (
                <option key={c.id} value={c.name} />
              ))}
          </datalist>

          <ul className="cart-lines">
            {lines.map((l, i) => {
              const it = itemById(book, l.item)
              const pk = l.pack !== undefined && l.pack !== '' ? it?.packs[num(l.pack)] : null
              return (
                <li key={i}>
                  <div className="cart-line">
                    <span className="cart-thumb" aria-hidden>
                      {it?.img ? <img src={it.img} alt="" /> : <Package size={26} strokeWidth={1.5} />}
                    </span>
                    <button className="cart-name" onClick={() => Open(open === i ? -1 : i)} aria-expanded={open === i}>
                      <strong>{it?.name || l.item}</strong>
                      <span className="muted">
                        {pk ? pk.name + ' · ' : ''}
                        {fmt2(l.price)} each
                      </span>
                    </button>
                    <span className="stepper">
                      <button
                        aria-label={`One fewer ${it?.name}`}
                        onClick={() =>
                          l.qty > 1 ? update(i, { qty: r2(l.qty - 1) }) : L(lines.filter((_, j) => j !== i))
                        }
                      >
                        <Minus size={18} />
                      </button>
                      <span aria-label="Quantity">{l.qty}</span>
                      <button aria-label={`One more ${it?.name}`} onClick={() => update(i, { qty: r2(l.qty + 1) })}>
                        <Plus size={18} />
                      </button>
                    </span>
                    <span className="line-total">{fmt2(l.qty * l.price)}</span>
                    <button
                      className="icon-btn"
                      aria-label={`Remove ${it?.name}`}
                      onClick={() => L(lines.filter((_, j) => j !== i))}
                    >
                      <Trash2 size={19} />
                    </button>
                  </div>
                  {open === i && (
                    <div className="line-edit">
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
                        label={S(book).pexc ? 'Unit price ex VAT' : 'Unit price (KES)'}
                        type="number"
                        step="any"
                        min="0"
                        value={it ? fromInc(book, it, l.price) : l.price}
                        onChange={(e: any) =>
                          update(i, { price: it ? toInc(book, it, num(e.target.value)) : num(e.target.value) })
                        }
                      />
                    </div>
                  )}
                </li>
              )
            })}
            {!lines.length && <li className="cart-empty">Tap a product to add it to this sale.</li>}
          </ul>

          <div className="total-bar">
            <span>Total</span>
            <strong>{fmt2(total)}</strong>
          </div>
          {count > 0 && <p className="muted text-sm -mt-2">{count} item{count === 1 ? '' : 's'}</p>}

          {mode !== 'quote' && (
            <>
              <p className="field-label">{mode === 'creditnote' ? 'Refund to' : 'Payment method'}</p>
              <div className="pay-methods">
                <button className={pay === 'mpesa' ? 'active' : ''} aria-pressed={pay === 'mpesa'} onClick={() => P('mpesa')}>
                  <Smartphone size={22} aria-hidden /> M-Pesa
                  {pay === 'mpesa' && <CircleCheck size={20} className="tick" aria-hidden />}
                </button>
                <button className={pay === 'cash' ? 'active' : ''} aria-pressed={pay === 'cash'} onClick={() => P('cash')}>
                  <Banknote size={22} aria-hidden /> Cash
                  {pay === 'cash' && <CircleCheck size={20} className="tick" aria-hidden />}
                </button>
                <label className={'pay-other ' + (pay !== 'mpesa' && pay !== 'cash' && pay !== 'split' ? 'active' : '')}>
                  <Wallet size={22} aria-hidden />
                  <select
                    aria-label="Other payment account"
                    value={pay !== 'mpesa' && pay !== 'cash' && pay !== 'split' ? pay : ''}
                    onChange={(e) => P(e.target.value)}
                  >
                    <option value="" disabled>
                      Other
                    </option>
                    {otherPays.map(([id, name]) => (
                      <option key={id} value={id}>
                        {name}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
            </>
          )}
          {mode === 'sale' && (
            <button
              type="button"
              className="more-toggle"
              aria-pressed={pay === 'split'}
              onClick={() => (pay === 'split' ? (P(S(book).pay), Splits([])) : startSplit())}
            >
              <Split size={16} aria-hidden /> {pay === 'split' ? 'Pay with one method' : 'Split payment'}
            </button>
          )}
          {pay === 'split' && mode === 'sale' && (
            <div className="split-box">
              {splits.map((x, i) => (
                <div className="split-row" key={i}>
                  <select
                    className="input"
                    aria-label={`Part ${i + 1} account`}
                    value={x.pay}
                    onChange={(e) => Splits(splits.map((y, j) => (j === i ? { ...y, pay: e.target.value } : y)))}
                  >
                    {payOpts(book).map(([id, name]) => (
                      <option key={id} value={id}>
                        {name}
                      </option>
                    ))}
                  </select>
                  <input
                    className="input"
                    type="number"
                    min="0"
                    step="any"
                    inputMode="decimal"
                    placeholder="Amount"
                    aria-label={`Part ${i + 1} amount`}
                    value={x.amount}
                    onChange={(e) => Splits(splits.map((y, j) => (j === i ? { ...y, amount: e.target.value } : y)))}
                    onFocus={() => {
                      if (x.amount !== '') return
                      const rest = r2(total - splits.reduce((s, y, j) => s + (j === i ? 0 : num(y.amount)), 0))
                      // Fill in what is left once another part has an amount.
                      if (rest > 0 && rest < total) Splits(splits.map((y, j) => (j === i ? { ...y, amount: String(rest) } : y)))
                    }}
                  />
                  {splits.length > 2 && (
                    <button className="icon-btn" aria-label={`Remove part ${i + 1}`} onClick={() => Splits(splits.filter((_, j) => j !== i))}>
                      <Trash2 size={18} />
                    </button>
                  )}
                </div>
              ))}
              <div className="split-foot">
                <button type="button" className="link-btn" onClick={() => Splits([...splits, { pay: 'bank', amount: '' }])}>
                  <Plus size={16} aria-hidden /> Add method
                </button>
                {(() => {
                  const left = r2(total - splits.reduce((s, y) => s + num(y.amount), 0))
                  return (
                    <span className={Math.abs(left) > 0.005 ? 'warning' : 'muted'}>
                      {Math.abs(left) <= 0.005 ? 'Fully covered' : left > 0 ? `${fmt2(left)} still to pay` : `${fmt2(-left)} too much`}
                    </span>
                  )
                })()}
              </div>
            </div>
          )}
          {pay === 'mpesa' && mode !== 'quote' && mode !== 'creditnote' && (
            <label className="phone-field">
              <span className="field-label">Phone number (M-Pesa)</span>
              <span className="phone-input">
                <Phone size={20} aria-hidden />
                <input
                  type="tel"
                  inputMode="tel"
                  placeholder="07XX XXX XXX"
                  value={phone}
                  onChange={(e) => SetPhone(e.target.value)}
                />
              </span>
            </label>
          )}
          {pay === 'mpesa' && mode === 'sale' && conn.mpesa !== 'off' && (
            <button type="button" className="link-btn" onClick={() => ManualMpesa(!manualMpesa)}>
              {manualMpesa ? 'Send a payment request to the customer’s phone instead' : 'Customer already paid? Record without a request'}
            </button>
          )}
          {stkApi.stk && (
            <StkBox
              stk={stkApi.stk}
              sandbox={conn.mpesa === 'sandbox'}
              onRetry={() => void requestMpesa()}
              onClose={() => stkApi.clear()}
            />
          )}
          {pay === 'cash' && mode !== 'quote' && mode !== 'creditnote' && (
            <div className="grid grid-cols-2 gap-3">
              <Input
                label="Cash tendered"
                type="number"
                step="any"
                min="0"
                inputMode="decimal"
                value={tender}
                onChange={(e: any) => Tender(e.target.value)}
              />
              <div className="change-box">
                <span className="field-label">Change</span>
                <strong>{tender === '' ? '—' : fmt2(Math.max(0, num(tender) - total))}</strong>
                {tender !== '' && num(tender) < total && <small className="warning">Below total</small>}
              </div>
            </div>
          )}

          <button className="more-toggle" aria-expanded={more} onClick={() => More(!more)}>
            More options <ChevronDown size={16} className={more ? 'rotate-180' : ''} aria-hidden />
          </button>
          {more && (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Input label="Date" type="date" value={date} onChange={(e: any) => D(e.target.value)} />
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
              <Input label="CU number (eTIMS)" value={cu} onChange={(e: any) => CU(e.target.value)} />
              {mode === 'invoice' && (
                <Input label="Due date" type="date" value={due} onChange={(e: any) => Due(e.target.value)} />
              )}
              <Input label="Note / reference" value={note} onChange={(e: any) => N(e.target.value)} />
            </div>
          )}

          <button
            className="primary pay-go"
            disabled={a.disabled || !lines.length || stkApi.stk?.status === 'sending' || stkApi.stk?.status === 'pending'}
            onClick={submit}
          >
            {mode === 'sale' ? <CircleCheck size={22} aria-hidden /> : null}
            {actionLabel} {lines.length > 0 && mode !== 'quote' ? '· ' + fmt2(total) : ''}
          </button>
          <div className="cart-secondary">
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
          <p className="text-xs muted">
            Prices are VAT-inclusive where applicable. Credit notes return stock and refund the selected account or
            reduce customer debt. M-Pesa is recorded in your books; payment requests to the customer&apos;s phone come
            with the M-Pesa connection.
          </p>
        </aside>
      </div>
      {book.held.length > 0 && (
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
                      if (lines.length && !window.confirm('Replace the unsaved ticket with this held ticket?')) return
                      L(structuredClone(h.lines || []))
                      C(h.customer || '')
                      W(h.wh || wh)
                      P(h.pay || 'cash')
                      Splits((h.splits || []).map((x: RecordData) => ({ pay: x.pay, amount: String(x.amount) })))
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
      )}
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
                <td className={td}>{payName(x)}</td>
                <td className={td}>{fmt2(totalOf(x))}</td>
                <td className={td}>
                  <span className="flex flex-wrap gap-2">
                    <Action onClick={() => exportInvoice(book, x)}>PDF</Action>
                    {x.type === 'sale' && <Action onClick={() => printReport(book, deliveryNote(book, x))}>Delivery note</Action>}
                  </span>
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
          ['layby', 'Lipa Pole Pole'],
          ['recurring', 'Recurring invoices'],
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
      {tab === 'layby' && !convert && <Laybys {...p} />}
      {tab === 'recurring' && !convert && <Recurring {...p} />}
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
                      <Action onClick={() => printReport(book, deliveryNote(book, x))}>Delivery note</Action>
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
