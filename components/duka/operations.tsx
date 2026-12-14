'use client'

import { useState, type ReactNode } from 'react'
import { Book, ModuleProps, RecordData } from '@/lib/duka/types'
import { parseImportFile, previewImport, applyImport, exportTemplate } from '@/lib/duka/imports'
import { exportPayslip } from '@/lib/duka/exports'
import {
  addTx,
  accounts,
  balOf,
  curMonth,
  EXP,
  fmt,
  itemById,
  lockCheck,
  num,
  payCalc,
  payOpts,
  PR,
  r2,
  replay,
  todayStr,
  uid,
  validateStock,
  whName,
} from '@/lib/duka/engine'
import { controlsOf } from '@/lib/duka/insights'
import { Expiry, Loans, Reconcile } from './finance'
import { Stocktake } from './purchasing'
import { Labels } from './labels'
import { VariantMaker } from './variants'
import { MpesaRequests } from './integrations'
import { FixedAssets, PettyCash, RecurringExpenses } from './expenses'
import { advanceBalances, withAdvance } from '@/lib/duka/assets'

export function Panel({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="card rounded-xl border border-[var(--line)] bg-[var(--surface)] p-5 space-y-4">
      <h2 className="text-lg font-semibold">{title}</h2>
      {children}
    </section>
  )
}
export function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="flex min-w-0 flex-col gap-1.5 text-sm">
      <span className="font-medium">{label}</span>
      {children}
    </label>
  )
}
export function Input({ label, ...props }: any) {
  return (
    <Field label={label}>
      <input className="input rounded-lg border bg-transparent px-3 py-2" {...props} />
    </Field>
  )
}
export function Select({ label, options, ...props }: any) {
  return (
    <Field label={label}>
      <select className="input rounded-lg border bg-transparent px-3 py-2" {...props}>
        {options.map((o: any) => (
          <option key={o[0]} value={o[0]}>
            {o[1]}
          </option>
        ))}
      </select>
    </Field>
  )
}
export function Action({ children, ...props }: any) {
  return (
    <button className="btn rounded-lg border px-4 py-2 font-medium disabled:opacity-50" {...props}>
      {children}
    </button>
  )
}
export function Grid({ children }: { children: ReactNode }) {
  return <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">{children}</div>
}
export function DataTable({ head, children }: { head: string[]; children: ReactNode }) {
  return (
    <div className="table-wrap overflow-x-auto">
      <table className="w-full text-left text-sm">
        <thead>
          <tr>
            {head.map((h) => (
              <th className="border-b p-3 font-medium" key={h}>
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  )
}
const cell = 'border-b p-3 tabular-nums'
function useAction(p: ModuleProps) {
  const [error, setError] = useState('')
  const [working, setWorking] = useState(false)
  async function run(fn: () => Promise<void>) {
    setError('')
    setWorking(true)
    try {
      await fn()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save. Try again.')
    } finally {
      setWorking(false)
    }
  }
  return {
    run,
    disabled: p.busy || working,
    error: error ? (
      <p role="alert" className="rounded-lg border border-red-300 p-3 text-red-600">
        {error}
      </p>
    ) : null,
  }
}
function DateField({ value, onChange }: { value: string; onChange: (s: string) => void }) {
  return (
    <Input label="Date" type="date" required value={value} onChange={(e: any) => onChange(e.target.value)} />
  )
}
function Location({
  book,
  value,
  onChange,
  label = 'Location',
}: {
  book: Book
  value: string
  onChange: (s: string) => void
  label?: string
}) {
  return (
    <Select
      label={label}
      value={value}
      onChange={(e: any) => onChange(e.target.value)}
      options={book.whs.map((w) => [w.id, w.name])}
    />
  )
}
function Payment({
  book,
  value,
  onChange,
  credit,
}: {
  book: Book
  value: string
  onChange: (s: string) => void
  credit?: string
}) {
  return (
    <Select
      label="Payment account"
      value={value}
      onChange={(e: any) => onChange(e.target.value)}
      options={payOpts(book, credit)}
    />
  )
}
function positive(n: number, label = 'Amount') {
  if (!Number.isFinite(n) || n <= 0) throw Error(label + ' must be above zero.')
}
export function downloadText(name: string, text: string, type = 'application/json') {
  const url = URL.createObjectURL(new Blob([text], { type }))
  const a = document.createElement('a')
  a.href = url
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export type Line = { item: string; qty: number; price: number; cost: number; exp?: string; lot?: string }
export function Lines({
  book,
  lines,
  setLines,
  cost = false,
  expiry = false,
}: {
  book: Book
  lines: Line[]
  setLines: (x: Line[]) => void
  cost?: boolean
  expiry?: boolean
}) {
  function update(i: number, key: string, value: any) {
    setLines(lines.map((l, j) => (i === j ? { ...l, [key]: value } : l)))
  }
  return (
    <div className="space-y-3">
      {lines.map((l, i) => (
        <div className={'grid grid-cols-2 gap-3 ' + (expiry ? 'md:grid-cols-7' : 'md:grid-cols-5')} key={i}>
          <Select
            label="Product"
            value={l.item}
            options={[['', 'Select product'], ...book.items.map((x) => [x.id, x.name])]}
            onChange={(e: any) => {
              const it = itemById(book, e.target.value)
              setLines(
                lines.map((x, j) =>
                  i === j ? { ...x, item: e.target.value, cost: num(it?.buy), price: num(it?.sell) } : x,
                ),
              )
            }}
          />
          <Select
            label="Buying unit"
            value=""
            options={[
              ['', 'Base unit'],
              ...(itemById(book, l.item)?.packs || []).map((x: any) => [
                String(x.qty || x.n || x.size),
                `${x.name} (${x.qty || x.n || x.size})`,
              ]),
            ]}
            onChange={(e: any) => {
              if (num(e.target.value) > 0) update(i, 'qty', l.qty * num(e.target.value))
            }}
          />
          <Input
            label="Base quantity"
            type="number"
            min="0.001"
            step="any"
            value={l.qty}
            onChange={(e: any) => update(i, 'qty', num(e.target.value))}
          />
          <Input
            label={cost ? 'Unit cost (KES)' : 'Price (KES)'}
            type="number"
            min="0"
            step="any"
            value={cost ? l.cost : l.price}
            onChange={(e: any) => update(i, cost ? 'cost' : 'price', num(e.target.value))}
          />
          {expiry && (
            <>
              <Input label="Expiry date" type="date" value={l.exp || ''} onChange={(e: any) => update(i, 'exp', e.target.value)} />
              <Input label="Batch no." value={l.lot || ''} onChange={(e: any) => update(i, 'lot', e.target.value)} />
            </>
          )}
          <div className="self-end">
            <Action type="button" onClick={() => setLines(lines.filter((_, j) => i !== j))}>
              Remove
            </Action>
          </div>
        </div>
      ))}
      <Action type="button" onClick={() => setLines([...lines, { item: '', qty: 1, price: 0, cost: 0 }])}>
        + Add product
      </Action>
    </div>
  )
}
export function checkLines(b: Book, lines: Line[]) {
  if (!lines.length) throw Error('Add at least one product.')
  lines.forEach((l) => {
    if (!itemById(b, l.item)) throw Error('Select every product.')
    positive(l.qty, 'Quantity')
    if (l.cost < 0 || l.price < 0) throw Error('Prices cannot be negative.')
  })
}

export function Stock(p: ModuleProps) {
  const { book, R, mutate } = p
  const a = useAction(p)
  const [tab, T] = useState('products')
  const [search, Q] = useState('')
  const [edit, E] = useState<RecordData | null>(null)
  const [date, D] = useState(todayStr())
  const [wh, W] = useState(book.whs[0]?.id || '')
  const [to, To] = useState(book.whs[1]?.id || '')
  const [lines, L] = useState<Line[]>([])
  const [reason, Reason] = useState('')
  const [van, Van] = useState('')
  const [rep, Rep] = useState('')
  const [counts, C] = useState<RecordData>({})
  const [opening, O] = useState(0)
  const [importRows, IR] = useState<RecordData[]>([])
  const saveProduct = () =>
    a.run(async () => {
      if (!edit?.name?.trim()) throw Error('Enter a product name.')
      if (num(edit.sell) < 0 || num(edit.buy) < 0) throw Error('Prices cannot be negative.')
      await mutate((b) => {
        if (
          b.items.some(
            (i) =>
              i.id !== edit.id &&
              ((edit.code && i.code === edit.code) ||
                i.name.toLowerCase() === edit.name.trim().toLowerCase()),
          )
        )
          throw Error('Product name or code already exists.')
        if (opening < 0) throw Error('Opening stock cannot be negative.')
        if (opening > 0) lockCheck(b, date)
        const packs =
          typeof edit.packText === 'string'
            ? edit.packText
                .split('\n')
                .filter(Boolean)
                .map((s: string, index: number) => {
                  const [name, qty] = s.split(':')
                  positive(num(qty), 'Pack quantity')
                  return { ...(edit.packs?.[index] || {}), name: name.trim(), qty: num(qty), size: num(qty) }
                })
            : edit.packs || []
        const x: RecordData = {
          ...edit,
          name: edit.name.trim(),
          packs,
          prices: edit.prices || {},
          unit: edit.unit || 'pc',
          sell: num(edit.sell),
          buy: num(edit.buy),
          reorder: num(edit.reorder),
        }
        delete x.packText
        const idx = b.items.findIndex((i) => i.id === x.id)
        if (idx < 0) b.items.push(x as any)
        else b.items[idx] = x as any
        if (opening > 0)
          addTx(b, { type: 'opening', wh, lines: [{ item: x.id, qty: opening, cost: num(x.buy) }] }, date)
      }, 'Product saved')
      E(null)
      O(0)
    })
  async function csv(file: File) {
    await a.run(async () => {
      const table = await parseImportFile(file)
      const preview = previewImport(table, book)
      if (preview.errors.length) throw Error(preview.errors.join('\n'))
      IR(preview.rows.map((r) => ({ ...r, __table: table })))
      if (preview.warnings.length) p.notify(preview.warnings.join(' '))
    })
  }
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap gap-2">
        {['products', 'stocktake', 'labels', 'movement', 'expiry', 'vans', 'import'].map((t) => (
          <Action key={t} aria-pressed={tab === t} onClick={() => T(t)}>
            {t === 'movement'
              ? 'Transfer & write-off'
              : t === 'import'
                ? 'Import stock'
                : t === 'expiry'
                  ? 'Expiry dates'
                  : t === 'stocktake'
                    ? 'Stocktake'
                    : t === 'labels'
                      ? 'Barcode labels'
                  : t[0].toUpperCase() + t.slice(1)}
          </Action>
        ))}
      </div>
      {a.error}
      {tab === 'expiry' && <Expiry {...p} />}
      {tab === 'stocktake' && <Stocktake {...p} />}
      {tab === 'labels' && <Labels {...p} />}
      {tab === 'products' && (
        <>
          <Panel title="Stock at a glance">
            <div className="flex flex-wrap items-end justify-between gap-4">
              <Input
                label="Search products / codes"
                value={search}
                onChange={(e: any) => Q(e.target.value)}
              />
              <Action
                onClick={() => {
                  E({
                    id: uid(),
                    name: '',
                    unit: 'pc',
                    sell: 0,
                    buy: 0,
                    reorder: 5,
                    packs: [],
                    vat: 'std',
                    raw: false,
                    prices: {},
                  })
                  O(0)
                }}
              >
                + New product
              </Action>
            </div>
            <DataTable head={['Product', 'On hand', 'Average cost', 'Selling price', 'Value', 'Actions']}>
              {book.items
                .filter((i) => (i.name + ' ' + (i.code || '')).toLowerCase().includes(search.toLowerCase()))
                .map((i) => (
                  <tr key={i.id}>
                    <td className={cell}>
                      {i.name}
                      <small className="block opacity-60">
                        {i.code} · {i.unit}
                        {i.raw ? ' · Raw material' : ''}
                      </small>
                    </td>
                    <td className={cell}>
                      {r2(R.qty[i.id] || 0)}
                      {R.qty[i.id] <= i.reorder ? ' · Low stock' : ''}
                    </td>
                    <td className={cell}>{fmt(R.avg[i.id] || 0)}</td>
                    <td className={cell}>{fmt(i.sell)}</td>
                    <td className={cell}>{fmt((R.qty[i.id] || 0) * (R.avg[i.id] || 0))}</td>
                    <td className={cell}>
                      <Action
                        onClick={() => {
                          E({
                            ...i,
                            packText: i.packs
                              .map((p: any) => `${p.name}:${p.qty || p.n || p.size}`)
                              .join('\n'),
                          })
                          O(0)
                        }}
                      >
                        Edit / rename
                      </Action>
                    </td>
                  </tr>
                ))}
            </DataTable>
            {!book.items.length && (
              <p className="opacity-60">Your stockroom is ready. Add your first product to get started.</p>
            )}
          </Panel>
          {edit && (
            <Panel title="Product details">
              <Grid>
                <Input
                  label="Name"
                  value={edit.name}
                  onChange={(e: any) => E({ ...edit, name: e.target.value })}
                />
                {['code', 'unit', 'buy', 'sell', 'reorder', 'deposit'].map((k) => (
                  <Input
                    key={k}
                    label={
                      (
                        {
                          buy: 'Buying cost (KSh)',
                          sell: 'Selling price (KSh)',
                          deposit: 'Returnable deposit (KSh)',
                        } as Record<string, string>
                      )[k] || k
                    }
                    type={['buy', 'sell', 'reorder', 'deposit'].includes(k) ? 'number' : 'text'}
                    value={edit[k] ?? ''}
                    onChange={(e: any) =>
                      E({
                        ...edit,
                        [k]: ['buy', 'sell', 'reorder', 'deposit'].includes(k)
                          ? num(e.target.value)
                          : e.target.value,
                      })
                    }
                  />
                ))}
                <Select
                  label="VAT class"
                  value={edit.vat || 'std'}
                  options={[
                    ['std', 'Standard'],
                    ['red', 'Reduced'],
                    ['zero', 'Zero-rated'],
                    ['exempt', 'Exempt'],
                  ]}
                  onChange={(e: any) => E({ ...edit, vat: e.target.value })}
                />
                <Select
                  label="Category"
                  value={edit.cat || ''}
                  options={[['', 'Uncategorised'], ...book.cats.map((c) => [c.id, c.name])]}
                  onChange={(e: any) => E({ ...edit, cat: e.target.value })}
                />
                <label>
                  <input
                    type="checkbox"
                    checked={!!edit.raw}
                    onChange={(e) => E({ ...edit, raw: e.target.checked })}
                  />{' '}
                  Raw material
                </label>
                <label>
                  <input
                    type="checkbox"
                    checked={!!edit.returnable}
                    onChange={(e) => E({ ...edit, returnable: e.target.checked })}
                  />{' '}
                  Returnable / empties
                </label>
                {book.tiers.map((t) => (
                  <Input
                    key={t.id}
                    label={`${t.name} price`}
                    type="number"
                    value={edit.prices?.[t.id] ?? ''}
                    onChange={(e: any) =>
                      E({ ...edit, prices: { ...edit.prices, [t.id]: num(e.target.value) } })
                    }
                  />
                ))}
                <Field label="Packs — one Name:quantity per line">
                  <textarea
                    className="input border rounded-lg p-3"
                    value={edit.packText ?? ''}
                    onChange={(e) => E({ ...edit, packText: e.target.value })}
                  />
                </Field>
                <Input
                  label="Add opening stock (base units)"
                  type="number"
                  min="0"
                  value={opening}
                  onChange={(e: any) => O(num(e.target.value))}
                />
                <Location book={book} value={wh} onChange={W} />
                <DateField value={date} onChange={D} />
              </Grid>
              <div className="flex gap-2">
                <Action disabled={a.disabled} onClick={saveProduct}>
                  Save product
                </Action>
                <Action onClick={() => E(null)}>Cancel</Action>
              </div>
            </Panel>
          )}
          {edit && !edit.group && !edit.raw && book.items.some((i) => i.id === edit.id) && (
            <VariantMaker {...p} item={edit} done={() => E(null)} />
          )}
          <Panel title="Stock by location">
            <DataTable head={['Product', ...book.whs.map((w) => w.name)]}>
              {book.items.map((i) => (
                <tr key={i.id}>
                  <td className={cell}>{i.name}</td>
                  {book.whs.map((w) => (
                    <td className={cell} key={w.id}>
                      {r2(R.stock[i.id]?.[w.id] || 0)}
                    </td>
                  ))}
                </tr>
              ))}
            </DataTable>
          </Panel>
        </>
      )}
      {tab === 'movement' && (
        <Panel title="Move or write off stock">
          <Grid>
            <DateField value={date} onChange={D} />
            <Location book={book} value={wh} onChange={W} label="From" />
            <Select
              label="To / action"
              value={to}
              options={[['writeoff', 'Write off stock'], ...book.whs.map((w) => [w.id, w.name])]}
              onChange={(e: any) => To(e.target.value)}
            />
            <Input label="Reason" value={reason} onChange={(e: any) => Reason(e.target.value)} />
          </Grid>
          <Lines book={book} lines={lines} setLines={L} cost />
          <Action
            disabled={a.disabled}
            onClick={() =>
              a.run(async () => {
                await mutate((b) => {
                  lockCheck(b, date)
                  checkLines(b, lines)
                  validateStock(b, lines, wh)
                  if (
                    !b.whs.some((w) => w.id === wh) ||
                    (to !== 'writeoff' && !b.whs.some((w) => w.id === to))
                  )
                    throw Error('Choose valid stock locations.')
                  if (wh === to) throw Error('Choose two different locations.')
                  if (to === 'writeoff') {
                    if (!reason.trim()) throw Error('Enter a write-off reason.')
                    lines.forEach((l) =>
                      addTx(b, { type: 'adjust', wh, item: l.item, qty: l.qty, reason }, date),
                    )
                  } else addTx(b, { type: 'transfer', from: wh, to, lines }, date)
                }, 'Stock movement saved')
                L([])
              })
            }
          >
            Save movement
          </Action>
        </Panel>
      )}
      {tab === 'vans' && (
        <>
          <Panel title="Van stock and closing">
            <p className="opacity-60">
              Load vans using Transfer & write-off. Closing returns counted units and records shortages at
              weighted-average cost.
            </p>
            <Grid>
              <Select
                label="Van"
                value={van}
                options={[
                  ['', 'Select van'],
                  ...book.whs.filter((w) => w.van || w.type === 'van').map((w) => [w.id, w.name]),
                ]}
                onChange={(e: any) => {
                  Van(e.target.value)
                  C({})
                }}
              />
              <Location book={book} value={to} onChange={To} label="Return stock to" />
              <Select
                label="Sales representative"
                value={rep}
                options={[['', 'Unassigned'], ...book.reps.map((r) => [r.id, r.name])]}
                onChange={(e: any) => Rep(e.target.value)}
              />
              <DateField value={date} onChange={D} />
            </Grid>
            {van && (
              <DataTable head={['Product', 'Expected', 'Counted', 'Shortage']}>
                {book.items
                  .filter((i) => R.stock[i.id]?.[van] > 0)
                  .map((i) => (
                    <tr key={i.id}>
                      <td className={cell}>{i.name}</td>
                      <td className={cell}>{R.stock[i.id]?.[van] || 0}</td>
                      <td className={cell}>
                        <input
                          aria-label={`Count ${i.name}`}
                          className="input w-28 border rounded-lg p-2"
                          type="number"
                          min="0"
                          value={counts[i.id] ?? ''}
                          onChange={(e) => C({ ...counts, [i.id]: e.target.value })}
                        />
                      </td>
                      <td className={cell}>
                        {counts[i.id] !== undefined
                          ? r2((R.stock[i.id]?.[van] || 0) - num(counts[i.id]))
                          : '—'}
                      </td>
                    </tr>
                  ))}
              </DataTable>
            )}
            <Action
              disabled={a.disabled || !van}
              onClick={() =>
                a.run(async () => {
                  if (!window.confirm('Close this van, return counted stock and post shortages?')) return
                  await mutate((b) => {
                    lockCheck(b, date)
                    if (van === to || !b.whs.some((w) => w.id === to))
                      throw Error('Choose a different return location.')
                    const current = replay(b)
                    const ls = b.items
                      .filter((i) => current.stock[i.id]?.[van] > 0)
                      .map((i) => {
                        if (counts[i.id] === undefined || counts[i.id] === '')
                          throw Error('Count every product.')
                        const counted = num(counts[i.id])
                        if (counted < 0 || counted > current.stock[i.id][van])
                          throw Error('Counts must be between zero and expected quantity.')
                        return { item: i.id, counted }
                      })
                    if (!ls.length) throw Error('No stock to close.')
                    addTx(b, { type: 'vanclose', van, to, rep, lines: ls }, date)
                  }, 'Van closed')
                  C({})
                })
              }
            >
              Close van
            </Action>
          </Panel>
          <Panel title="Recover or write off salesman shortages">
            <Shortage {...p} />
          </Panel>
        </>
      )}
      {tab === 'import' && (
        <Panel title="Import product stock">
          <p>
            CSV / XLSX columns: name, code, unit, buy, sell, reorder, qty. Packs, VAT, category and
            raw-material flags are also supported. Existing products are matched by code or name; opening
            quantities are only added for new products.
          </p>
          <Action onClick={() => exportTemplate('csv')}>CSV template</Action>
          <Action onClick={() => exportTemplate('xlsx')}>XLSX template</Action>
          <Input
            label="Choose CSV or XLSX file"
            type="file"
            accept=".csv,.xlsx"
            onChange={(e: any) => {
              if (e.target.files?.[0]) void csv(e.target.files[0])
            }}
          />
          <Location book={book} value={wh} onChange={W} />
          <DateField value={date} onChange={D} />
          {importRows.length > 0 && (
            <>
              <p>
                {importRows.length} rows ready for review. Existing opening quantities will not be duplicated.
              </p>
              <DataTable head={['Name', 'Code', 'Buy', 'Sell', 'Opening qty', 'Match']}>
                {importRows.map((r, i) => (
                  <tr key={i}>
                    {[
                      r.name,
                      r.code,
                      r.buy,
                      r.sell,
                      r.qty,
                      book.items.some(
                        (x) => (r.code && x.code === r.code) || x.name.toLowerCase() === r.name.toLowerCase(),
                      )
                        ? 'Update'
                        : 'New',
                    ].map((x, j) => (
                      <td className={cell} key={j}>
                        {x}
                      </td>
                    ))}
                  </tr>
                ))}
              </DataTable>
              <Action
                disabled={a.disabled}
                onClick={() =>
                  a.run(async () => {
                    if (!window.confirm(`Import ${importRows.length} reviewed rows?`)) return
                    await mutate((b) => {
                      const preview = previewImport(importRows[0].__table, b)
                      applyImport(b, preview, { wh, date, updateExisting: true })
                    }, 'Stock imported')
                    IR([])
                  })
                }
              >
                Confirm import
              </Action>
              <Action onClick={() => IR([])}>Cancel</Action>
            </>
          )}
        </Panel>
      )}
    </div>
  )
}

function Shortage(p: ModuleProps) {
  const [amount, A] = useState('')
  const [pay, P] = useState('cash')
  const [rep, R] = useState('')
  const [write, W] = useState(false)
  const [date, D] = useState(todayStr())
  const a = useAction(p)
  return (
    <div className="space-y-4">
      {a.error}
      <Grid>
        <Input label="Amount (KSh)" type="number" value={amount} onChange={(e: any) => A(e.target.value)} />
        <Input label="Representative / reference" value={rep} onChange={(e: any) => R(e.target.value)} />
        <Payment book={p.book} value={pay} onChange={P} />
        <DateField value={date} onChange={D} />
        <label>
          <input type="checkbox" checked={write} onChange={(e) => W(e.target.checked)} /> Write off instead of
          recovering
        </label>
      </Grid>
      <Action
        disabled={a.disabled}
        onClick={() =>
          a.run(async () => {
            positive(num(amount))
            await p.mutate((b) => {
              lockCheck(b, date)
              const acc = write
                ? '5100'
                : pay === 'cash'
                  ? '1000'
                  : pay === 'mpesa'
                    ? '1010'
                    : pay === 'bank'
                      ? '1020'
                      : b.payaccs.find((x) => x.id === pay)?.code
              if (!acc) throw Error('Select a valid payment account.')
              if (num(amount) > Math.max(0, balOf(replay(b), '1150')) + 0.005)
                throw Error('Amount exceeds outstanding shortages.')
              addTx(
                b,
                {
                  type: 'journal',
                  rep,
                  memo: (write ? 'Shortage write-off: ' : 'Shortage recovery: ') + rep,
                  lines: [
                    { acc, dr: num(amount), cr: 0 },
                    { acc: '1150', dr: 0, cr: num(amount) },
                  ],
                },
                date,
              )
            }, 'Shortage entry saved')
            A('')
          })
        }
      >
        Post shortage entry
      </Action>
    </div>
  )
}

export function Money(p: ModuleProps) {
  const [tab, T] = useState('book')
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap gap-2">
        {[
          ['book', 'Transactions'],
          ['reconcile', 'Reconcile bank & M-Pesa'],
          ['loans', 'Loans'],
          ['mpesa', 'M-Pesa requests'],
          ['recurring', 'Recurring expenses'],
          ['petty', 'Petty cash'],
          ['assets', 'Fixed assets'],
        ].map(([id, label]) => (
          <Action key={id} aria-pressed={tab === id} onClick={() => T(id)}>
            {label}
          </Action>
        ))}
      </div>
      {tab === 'book' && <MoneyBook {...p} />}
      {tab === 'reconcile' && <Reconcile {...p} />}
      {tab === 'loans' && <Loans {...p} />}
      {tab === 'mpesa' && <MpesaRequests {...p} />}
      {tab === 'recurring' && <RecurringExpenses {...p} />}
      {tab === 'petty' && <PettyCash {...p} />}
      {tab === 'assets' && <FixedAssets {...p} />}
    </div>
  )
}
function MoneyBook(p: ModuleProps) {
  const { book, mutate, R } = p
  const a = useAction(p)
  const [type, T] = useState('purchase')
  const [date, D] = useState(todayStr())
  const [pay, P] = useState('cash')
  const [name, N] = useState('')
  const [amount, A] = useState('')
  const [wht, H] = useState('')
  const [wh, W] = useState(book.whs[0]?.id || '')
  const [lines, L] = useState<Line[]>([])
  const [cat, C] = useState('other')
  const [note, Note] = useState('')
  const [tag, Tag] = useState('')
  const [cu, CU] = useState('')
  const [ref, Ref] = useState('')
  const [search, Q] = useState('')
  return (
    <div className="space-y-6">
      {a.error}
      <Panel title="Record a money movement">
        <Grid>
          <Select
            label="Transaction"
            value={type}
            options={['purchase', 'expense', 'receipt', 'supplierpay', 'capital', 'drawings'].map((x) => [
              x,
              (
                {
                  purchase: 'Buy stock',
                  expense: 'Expense',
                  receipt: 'Customer payment',
                  supplierpay: 'Supplier payment',
                  capital: 'Owner capital',
                  drawings: 'Owner drawings',
                } as any
              )[x],
            ])}
            onChange={(e: any) => {
              T(e.target.value)
              N('')
              if (e.target.value !== 'purchase' && pay === 'credit') P('cash')
            }}
          />
          <DateField value={date} onChange={D} />
          <Payment
            book={book}
            value={pay}
            onChange={P}
            credit={type === 'purchase' ? 'Supplier credit' : undefined}
          />
          {['purchase', 'receipt', 'supplierpay'].includes(type) && (
            <>
              <Input
                label={type === 'receipt' ? 'Customer' : 'Supplier'}
                list="money-contacts"
                value={name}
                onChange={(e: any) => N(e.target.value)}
              />
              <datalist id="money-contacts">
                {book.contacts.map((c) => (
                  <option key={c.id} value={c.name} />
                ))}
              </datalist>
            </>
          )}
          {type === 'purchase' ? (
            <>
              <Location book={book} value={wh} onChange={W} />
              <Input label="Supplier CU number" value={cu} onChange={(e: any) => CU(e.target.value)} />
              <Input label="Supplier reference" value={ref} onChange={(e: any) => Ref(e.target.value)} />
            </>
          ) : (
            <Input
              label="Amount (KSh)"
              type="number"
              min="0"
              step="any"
              value={amount}
              onChange={(e: any) => A(e.target.value)}
            />
          )}{' '}
          {type === 'receipt' && (
            <Input
              label="Withholding tax credit (KSh)"
              type="number"
              min="0"
              value={wht}
              onChange={(e: any) => H(e.target.value)}
            />
          )}{' '}
          {type === 'expense' && (
            <>
              <Select
                label="Expense category"
                value={cat}
                options={Object.entries(EXP).map(([k, v]: any) => [k, v[1]])}
                onChange={(e: any) => C(e.target.value)}
              />
              <Input label="Tag" value={tag} onChange={(e: any) => Tag(e.target.value)} />
            </>
          )}
          <Input label="Note / reference" value={note} onChange={(e: any) => Note(e.target.value)} />
        </Grid>
        {type === 'purchase' && (
          <>
            <Lines book={book} lines={lines} setLines={L} cost expiry />
            <p className="text-lg font-semibold">
              Total {fmt(lines.reduce((s, l) => s + l.qty * l.cost, 0))}
            </p>
          </>
        )}
        <Action
          disabled={a.disabled}
          onClick={() =>
            a.run(async () => {
              await mutate((b) => {
                lockCheck(b, date)
                if (!payOpts(b, type === 'purchase' ? 'Credit' : undefined).some((x) => x[0] === pay))
                  throw Error('Choose a valid payment account.')
                const tx: RecordData = { type, pay, note, amount: num(amount) }
                if (type === 'purchase') {
                  checkLines(b, lines)
                  if (!name.trim()) throw Error('Enter the supplier name.')
                  if (!b.whs.some((w) => w.id === wh)) throw Error('Select a valid stock location.')
                  if (b.settings.cuBill && !cu.trim()) throw Error('Supplier CU number is required.')
                  if (cu && b.tx.some((x) => !x.void && x.type === 'purchase' && x.cu === cu))
                    throw Error('This CU number is already recorded.')
                  Object.assign(tx, { supplier: name.trim(), wh, lines, cu, ref })
                } else positive(num(amount))
                if (type === 'receipt') {
                  if (!name.trim()) throw Error('Enter the customer name.')
                  if (num(wht) < 0) throw Error('Withholding cannot be negative.')
                  Object.assign(tx, { customer: name.trim(), wht: num(wht) })
                }
                if (type === 'supplierpay') {
                  if (!name.trim()) throw Error('Enter the supplier name.')
                  tx.supplier = name.trim()
                }
                if (type === 'expense') Object.assign(tx, { cat, tag })
                addTx(b, tx, date)
              }, 'Transaction saved')
              A('')
              H('')
              L([])
              Note('')
              CU('')
              Ref('')
            })
          }
        >
          Save transaction
        </Action>
        <p className="text-xs opacity-60">
          M-Pesa and CU fields are bookkeeping records, not payment processing or eTIMS filing.
        </p>
      </Panel>
      <Panel title="Transaction register">
        <Input
          label="Search reference, type or partner"
          value={search}
          onChange={(e: any) => Q(e.target.value)}
        />
        <DataTable head={['Date / timestamp', 'Reference', 'Description', 'Amount', 'Status']}>
          {[...book.tx]
            .reverse()
            .filter((x) =>
              JSON.stringify([x.no, x.type, x.customer, x.supplier, x.note])
                .toLowerCase()
                .includes(search.toLowerCase()),
            )
            .map((x) => (
              <tr key={x.id}>
                <td className={cell}>
                  {x.date}
                  <small className="block opacity-60">{x.ts ? new Date(x.ts).toLocaleString() : ''}</small>
                </td>
                <td className={cell}>{x.no}</td>
                <td className={cell}>
                  {x.type} · {x.customer || x.supplier || x.note || ''}
                </td>
                <td className={cell}>{fmt(R.der[x.id]?.total ?? x.amount ?? 0)}</td>
                <td className={cell}>
                  {x.void ? (
                    'Voided'
                  ) : (
                    <Action
                      disabled={a.disabled}
                      onClick={() =>
                        a.run(async () => {
                          let reason = ''
                          if (controlsOf(book).voidReason) {
                            const typed = window.prompt(`Why are you voiding ${x.no}? This goes into the activity log.`)
                            if (typed === null) return
                            reason = typed.trim()
                            if (reason.length < 3) throw Error('Give a short reason to void this record.')
                          } else if (!window.confirm(`Void ${x.no}? Its audit record will remain.`)) return
                          await mutate((b) => {
                            const t = b.tx.find((t) => t.id === x.id)
                            if (!t) throw Error('Transaction no longer exists.')
                            lockCheck(b, t.date)
                            t.void = true
                            t.voidTs = Date.now()
                            if (reason) t.voidReason = reason.slice(0, 200)
                          }, 'Transaction voided')
                        })
                      }
                    >
                      Void
                    </Action>
                  )}
                </td>
              </tr>
            ))}
        </DataTable>
      </Panel>
    </div>
  )
}

export function Contacts(p: ModuleProps) {
  const { book, R } = p
  const a = useAction(p)
  const [search, Q] = useState('')
  const [edit, E] = useState<RecordData | null>(null)
  const [balance, B] = useState('')
  const [party, P] = useState('customer')
  const [date, D] = useState(todayStr())
  const [bulk, Bulk] = useState('')
  return (
    <div className="space-y-6">
      {a.error}
      <Panel title="Customers & suppliers">
        <div className="flex flex-wrap justify-between gap-4">
          <Input label="Search contacts" value={search} onChange={(e: any) => Q(e.target.value)} />
          <Action
            onClick={() => {
              E({ id: uid(), name: '', role: 'customer', limit: 0, terms: 0 })
              B('')
            }}
          >
            + New contact
          </Action>
        </div>
        <DataTable head={['Name', 'Role', 'Contact', 'Receivable', 'Payable', '']}>
          {book.contacts
            .filter((c) => (c.name + ' ' + (c.phone || '')).toLowerCase().includes(search.toLowerCase()))
            .map((c) => (
              <tr key={c.id}>
                <td className={cell}>{c.name}</td>
                <td className={cell}>{c.role || c.type}</td>
                <td className={cell}>
                  {c.phone}
                  <small className="block">{c.email}</small>
                </td>
                <td className={cell}>{fmt(R.deb[c.name] || 0)}</td>
                <td className={cell}>{fmt(R.cred[c.name] || 0)}</td>
                <td className={cell}>
                  <Action
                    onClick={() => {
                      E({ ...c })
                      B('')
                    }}
                  >
                    Edit
                  </Action>
                </td>
              </tr>
            ))}
        </DataTable>
      </Panel>
      {edit && (
        <Panel title="Contact details">
          <Grid>
            {['name', 'phone', 'email', 'pin', 'address'].map((k) => (
              <Input
                key={k}
                label={k}
                value={edit[k] || ''}
                onChange={(e: any) => E({ ...edit, [k]: e.target.value })}
              />
            ))}
            <Select
              label="Role"
              value={edit.role || 'customer'}
              options={[
                ['customer', 'Customer'],
                ['supplier', 'Supplier'],
                ['both', 'Both'],
              ]}
              onChange={(e: any) => E({ ...edit, role: e.target.value })}
            />
            <Input
              label="Credit limit (KSh; 0 = no limit)"
              type="number"
              min="0"
              value={edit.limit || 0}
              onChange={(e: any) => E({ ...edit, limit: num(e.target.value) })}
            />
            <Input
              label="Payment terms (days)"
              type="number"
              min="0"
              value={edit.terms || 0}
              onChange={(e: any) => E({ ...edit, terms: num(e.target.value) })}
            />
            <Select
              label="Price tier"
              value={edit.tier || ''}
              options={[['', 'Standard'], ...book.tiers.map((t) => [t.id, t.name])]}
              onChange={(e: any) => E({ ...edit, tier: e.target.value })}
            />
            <label>
              <input
                type="checkbox"
                checked={!!(edit.intercompany || edit.ic)}
                onChange={(e) => E({ ...edit, intercompany: e.target.checked, ic: e.target.checked })}
              />{' '}
              Intercompany contact
            </label>
            <Input
              label="Opening balance (KSh; optional)"
              type="number"
              min="0"
              value={balance}
              onChange={(e: any) => B(e.target.value)}
            />
            <Select
              label="Opening balance type"
              value={party}
              options={[
                ['customer', 'They owe us'],
                ['supplier', 'We owe them'],
              ]}
              onChange={(e: any) => P(e.target.value)}
            />
            <DateField value={date} onChange={D} />
          </Grid>
          <Action
            disabled={a.disabled}
            onClick={() =>
              a.run(async () => {
                if (!edit.name.trim()) throw Error('Enter a contact name.')
                if (num(balance) < 0) throw Error('Opening balance cannot be negative.')
                if (num(edit.limit) < 0 || num(edit.terms) < 0)
                  throw Error('Credit limits and payment terms cannot be negative.')
                await p.mutate((b) => {
                  if (num(balance)) lockCheck(b, date)
                  const old = b.contacts.find((c) => c.id === edit.id)
                  if (
                    b.contacts.some(
                      (c) => c.id !== edit.id && c.name.toLowerCase() === edit.name.trim().toLowerCase(),
                    )
                  )
                    throw Error('Contact already exists.')
                  if (
                    old &&
                    old.name !== edit.name &&
                    b.tx.some(
                      (t) => t.customer === old.name || t.supplier === old.name || t.name === old.name,
                    )
                  )
                    throw Error('A contact with transactions cannot be renamed.')
                  if (old) Object.assign(old, edit)
                  else b.contacts.push({ ...edit })
                  if (num(balance) > 0)
                    addTx(b, { type: 'openbal', name: edit.name, party, amount: num(balance) }, date)
                }, 'Contact saved')
                E(null)
              })
            }
          >
            Save contact
          </Action>
          <Action onClick={() => E(null)}>Cancel</Action>
        </Panel>
      )}
      <Panel title="Bulk opening balances">
        <p className="text-sm opacity-60">
          One line per contact: Name,customer or supplier,amount. Review carefully; this adds ledger entries,
          not replacements.
        </p>
        <Field label="Opening balances">
          <textarea
            className="input min-h-28 rounded-lg border p-3"
            value={bulk}
            onChange={(e) => Bulk(e.target.value)}
          />
        </Field>
        <DateField value={date} onChange={D} />
        <Action
          disabled={a.disabled}
          onClick={() =>
            a.run(async () => {
              const rows = bulk
                .split('\n')
                .filter((x) => x.trim())
                .map((x) => x.split(',').map((v) => v.trim()))
              if (!rows.length) throw Error('Enter balances first.')
              rows.forEach(([name, party, v]) => {
                if (!name || !['customer', 'supplier'].includes(party))
                  throw Error('Use Name,customer or supplier,amount.')
                positive(num(v))
              })
              if (!window.confirm(`Post ${rows.length} opening balances?`)) return
              await p.mutate((b) => {
                lockCheck(b, date)
                rows.forEach(([name, party, v]) => {
                  if (!b.contacts.some((c) => c.name === name))
                    b.contacts.push({ id: uid(), name, role: party })
                  addTx(b, { type: 'openbal', name, party, amount: num(v) }, date)
                })
              }, 'Opening balances posted')
              Bulk('')
            })
          }
        >
          Post opening balances
        </Action>
      </Panel>
    </div>
  )
}

export function Employees(p: ModuleProps) {
  const a = useAction(p)
  const [edit, E] = useState<RecordData | null>(null)
  return (
    <div className="space-y-6">
      {a.error}
      <Panel title="Your team">
        <Action onClick={() => E({ id: uid(), name: '', basic: 0, allowances: 0, active: true })}>
          + Add employee
        </Action>
        <DataTable head={['Employee', 'Basic salary', 'Allowances', 'Status', '']}>
          {p.book.emps.map((e) => (
            <tr key={e.id}>
              <td className={cell}>
                {e.name}
                <small className="block">{e.job || e.title}</small>
              </td>
              <td className={cell}>{fmt(num(e.basic || e.salary))}</td>
              <td className={cell}>{fmt(num(e.allowances))}</td>
              <td className={cell}>{e.active === false ? 'Left' : 'Active'}</td>
              <td className={cell}>
                <Action onClick={() => E({ ...e })}>Edit</Action>
              </td>
            </tr>
          ))}
        </DataTable>
      </Panel>
      {edit && (
        <Panel title="Employee details">
          <Grid>
            {[
              'name',
              'phone',
              'email',
              'idno',
              'pin',
              'nssf',
              'shif',
              'job',
              'bank',
              'account',
              'joined',
              'left',
            ].map((k) => (
              <Input
                key={k}
                label={
                  (
                    {
                      idno: 'National ID',
                      pin: 'KRA PIN',
                      account: 'Bank account',
                      joined: 'Date joined',
                      left: 'Date left',
                    } as any
                  )[k] || k
                }
                type={['joined', 'left'].includes(k) ? 'date' : 'text'}
                value={edit[k] || ''}
                onChange={(e: any) => E({ ...edit, [k]: e.target.value })}
              />
            ))}
            <Input
              label="Basic salary (KSh)"
              type="number"
              min="0"
              value={edit.basic ?? edit.salary ?? 0}
              onChange={(e: any) => E({ ...edit, basic: num(e.target.value) })}
            />
            <Input
              label="Monthly allowances (KSh)"
              type="number"
              min="0"
              value={edit.allowances || 0}
              onChange={(e: any) => E({ ...edit, allowances: num(e.target.value) })}
            />
            <label>
              <input
                type="checkbox"
                checked={edit.active !== false}
                onChange={(e) => E({ ...edit, active: e.target.checked })}
              />{' '}
              Active employee
            </label>
          </Grid>
          <Action
            disabled={a.disabled}
            onClick={() =>
              a.run(async () => {
                if (!edit.name.trim()) throw Error('Enter a name.')
                if (num(edit.basic) < 0 || num(edit.allowances) < 0) throw Error('Salary cannot be negative.')
                await p.mutate((b) => {
                  const e = b.emps.find((x) => x.id === edit.id)
                  if (e) Object.assign(e, edit)
                  else b.emps.push({ ...edit })
                }, 'Employee saved')
                E(null)
              })
            }
          >
            Save employee
          </Action>
          <Action onClick={() => E(null)}>Cancel</Action>
        </Panel>
      )}
    </div>
  )
}

export function Payroll(p: ModuleProps) {
  const a = useAction(p)
  const [month, M] = useState(curMonth())
  const [date, D] = useState(todayStr())
  const [pay, P] = useState('bank')
  const [kind, K] = useState('salarypay')
  const [acc, A] = useState('2110')
  const [amount, V] = useState('')
  const owed = advanceBalances(p.book)
  const rows = p.book.emps
    .filter((e) => e.active !== false)
    .map((e) => withAdvance({ emp: e.id, name: e.name, ...payCalc(num(e.basic ?? e.salary) + num(e.allowances)) }, owed))
  const [advEmp, AdvEmp] = useState('')
  const [advAmt, AdvAmt] = useState('')
  const total = (k: string) => rows.reduce((s, e) => s + num((e as any)[k]), 0)
  function payslip(tx: RecordData, l: RecordData) {
    exportPayslip(p.book, tx.month, l)
  }
  return (
    <div className="space-y-6">
      {a.error}
      <Panel title="Monthly payroll">
        <Grid>
          <Input label="Payroll month" type="month" value={month} onChange={(e: any) => M(e.target.value)} />
          <DateField value={date} onChange={D} />
        </Grid>
        <DataTable head={['Employee', 'Gross', 'NSSF', 'SHIF', 'Housing levy', 'PAYE', 'Advance', 'Net pay']}>
          {rows.map((l) => (
            <tr key={l.emp}>
              {[l.name, ...['gross', 'nssf', 'shif', 'hl', 'paye', 'adv', 'net'].map((k) => fmt((l as any)[k]))].map(
                (v, i) => (
                  <td key={i} className={cell}>
                    {v}
                  </td>
                ),
              )}
            </tr>
          ))}
          <tr>
            {['Total', ...['gross', 'nssf', 'shif', 'hl', 'paye', 'adv', 'net'].map((k) => fmt(total(k)))].map(
              (v, i) => (
                <td className={cell + ' font-semibold'} key={i}>
                  {v}
                </td>
              ),
            )}
          </tr>
        </DataTable>
        <Action
          disabled={a.disabled}
          onClick={() =>
            a.run(async () => {
              await p.mutate((b) => {
                lockCheck(b, date)
                if (!/^\d{4}-\d{2}$/.test(month)) throw Error('Choose a payroll month.')
                if (b.tx.some((t) => !t.void && t.type === 'payroll' && t.month === month))
                  throw Error('Payroll is already posted for this month.')
                const owedNow = advanceBalances(b)
                const ls = b.emps
                  .filter((e) => e.active !== false)
                  .map((e) =>
                    withAdvance({ emp: e.id, name: e.name, ...payCalc(num(e.basic ?? e.salary) + num(e.allowances)) }, owedNow),
                  )
                if (!ls.length) throw Error('Add active employees first.')
                addTx(b, { type: 'payroll', month, lines: ls }, date)
              }, 'Payroll posted')
            })
          }
        >
          Post payroll
        </Action>
        <details>
          <summary className="cursor-pointer">Rate information</summary>
          <p className="mt-3 text-sm">
            Source formulas as of {PR.asOf}. Personal relief {fmt(PR.relief)}; NSSF {PR.nssfRate * 100}%
            capped at {fmt(PR.uel)} earnings; SHIF {PR.shif * 100}% (minimum {fmt(PR.shifMin)}); housing levy{' '}
            {PR.hl * 100}% employee and employer. Confirm applicable rates before filing. Duka Books does not
            file or remit taxes.
          </p>
        </details>
      </Panel>
      <Panel title="Salary advances">
        <p className="text-sm opacity-60">
          Money given to an employee before payday. It is recovered automatically from their next payroll (never more than
          their net pay; any rest carries to the month after).
        </p>
        <Grid>
          <Select
            label="Employee"
            value={advEmp}
            options={[['', 'Choose employee'], ...p.book.emps.filter((e) => e.active !== false).map((e) => [e.id, e.name])]}
            onChange={(e: any) => AdvEmp(e.target.value)}
          />
          <Input label="Amount (KES)" type="number" min="0" step="any" value={advAmt} onChange={(e: any) => AdvAmt(e.target.value)} />
          <Payment book={p.book} value={pay} onChange={P} />
          <DateField value={date} onChange={D} />
        </Grid>
        <Action
          disabled={a.disabled}
          onClick={() =>
            a.run(async () => {
              positive(num(advAmt))
              const emp = p.book.emps.find((e) => e.id === advEmp)
              if (!emp) throw Error('Choose the employee.')
              await p.mutate((b) => {
                lockCheck(b, date)
                addTx(b, { type: 'advance', emp: emp.id, name: emp.name, amount: num(advAmt), pay }, date)
              }, 'Salary advance recorded')
              AdvAmt('')
            })
          }
        >
          Give advance
        </Action>
        {Object.entries(owed).some(([, v]) => v > 0) && (
          <DataTable head={['Employee', 'Still owed']}>
            {Object.entries(owed)
              .filter(([, v]) => v > 0)
              .map(([id, v]) => (
                <tr key={id}>
                  <td className={cell}>{p.book.emps.find((e) => e.id === id)?.name || id}</td>
                  <td className={cell}>{fmt(v)}</td>
                </tr>
              ))}
          </DataTable>
        )}
      </Panel>
      <Panel title="Pay salaries or statutory liabilities">
        <Grid>
          <Select
            label="Payment type"
            value={kind}
            options={[
              ['salarypay', 'Net salaries'],
              ['remit', 'Statutory liability'],
            ]}
            onChange={(e: any) => K(e.target.value)}
          />
          {kind === 'remit' && (
            <Select
              label="Liability"
              value={acc}
              options={['2110', '2120', '2130', '2140'].map((k) => [k, accounts(p.book)[k]])}
              onChange={(e: any) => A(e.target.value)}
            />
          )}
          <Input
            label="Amount (KSh)"
            type="number"
            min="0"
            value={amount}
            onChange={(e: any) => V(e.target.value)}
          />
          <Payment book={p.book} value={pay} onChange={P} />
          <DateField value={date} onChange={D} />
        </Grid>
        <p>Outstanding: {fmt(Math.max(0, -balOf(p.R, kind === 'salarypay' ? '2150' : acc)))}</p>
        <Action
          disabled={a.disabled}
          onClick={() =>
            a.run(async () => {
              positive(num(amount))
              await p.mutate((b) => {
                lockCheck(b, date)
                const liability = kind === 'salarypay' ? '2150' : acc
                if (num(amount) > Math.max(0, -balOf(replay(b), liability)) + 0.005)
                  throw Error('Payment exceeds the outstanding liability.')
                addTx(b, { type: kind, acc, amount: num(amount), pay, month }, date)
              }, 'Payroll payment saved')
              V('')
            })
          }
        >
          Record payment
        </Action>
      </Panel>
      <Panel title="Posted payroll & payslips">
        {p.book.tx
          .filter((t) => t.type === 'payroll' && !t.void)
          .map((t) => (
            <details key={t.id} className="border-b py-3">
              <summary>
                {t.month} · {t.no} · {fmt(p.R.der[t.id]?.total || 0)}
              </summary>
              <div className="flex flex-wrap gap-2 py-3">
                {t.lines.map((l: RecordData, i: number) => (
                  <Action key={i} onClick={() => payslip(t, l)}>
                    {l.name} payslip
                  </Action>
                ))}
              </div>
            </details>
          ))}
      </Panel>
    </div>
  )
}

export function Manufacturing(p: ModuleProps) {
  const a = useAction(p)
  const [edit, E] = useState<RecordData | null>(null)
  const [lines, L] = useState<Line[]>([])
  const [bom, B] = useState('')
  const [qty, Q] = useState(1)
  const [batchQty, BQ] = useState(1)
  const [wh, W] = useState(p.book.whs[0]?.id || '')
  const [date, D] = useState(todayStr())
  const [labour, Lab] = useState(0)
  const [overhead, O] = useState(0)
  const selected = p.book.boms.find((b) => b.id === bom)
  const factor = batchQty / num(selected?.qty || selected?.outQty || 1)
  const mats = (selected?.lines || selected?.mats || []).map((m: RecordData) => ({
    ...m,
    qty: m.qty * factor,
  }))
  const matCost = mats.reduce((s: number, m: RecordData) => s + m.qty * (p.R.avg[m.item] || 0), 0)
  return (
    <div className="space-y-6">
      {a.error}
      <Panel title="Recipes & bill of materials">
        <Action
          onClick={() => {
            E({ id: uid(), name: '', out: '', qty: 1 })
            L([])
          }}
        >
          + New recipe
        </Action>
        <DataTable head={['Recipe', 'Output', 'Yield', '']}>
          {p.book.boms.map((b) => (
            <tr key={b.id}>
              <td className={cell}>{b.name}</td>
              <td className={cell}>{itemById(p.book, b.out)?.name}</td>
              <td className={cell}>{b.qty || b.outQty}</td>
              <td className={cell}>
                <Action
                  onClick={() => {
                    E({ ...b })
                    L(
                      (b.lines || b.mats || []).map((m: RecordData) => ({
                        ...m,
                        cost: p.R.avg[m.item] || 0,
                        price: 0,
                      })),
                    )
                  }}
                >
                  Edit
                </Action>{' '}
                <Action
                  disabled={a.disabled}
                  onClick={() =>
                    a.run(async () => {
                      if (!window.confirm('Remove this recipe? Production history will remain.')) return
                      await p.mutate((d) => {
                        d.boms = d.boms.filter((x) => x.id !== b.id)
                      }, 'Recipe removed')
                    })
                  }
                >
                  Remove
                </Action>
              </td>
            </tr>
          ))}
        </DataTable>
      </Panel>
      {edit && (
        <Panel title="Recipe details">
          <Grid>
            <Input
              label="Recipe name"
              value={edit.name}
              onChange={(e: any) => E({ ...edit, name: e.target.value })}
            />
            <Select
              label="Output product"
              value={edit.out}
              options={[['', 'Select product'], ...p.book.items.map((i) => [i.id, i.name])]}
              onChange={(e: any) => E({ ...edit, out: e.target.value })}
            />
            <Input
              label="Recipe yield (base units)"
              type="number"
              min="0.001"
              step="any"
              value={edit.qty || edit.outQty}
              onChange={(e: any) => E({ ...edit, qty: num(e.target.value) })}
            />
          </Grid>
          <Lines book={p.book} lines={lines} setLines={L} cost />
          <p>Component cost: {fmt(lines.reduce((s, l) => s + l.qty * (p.R.avg[l.item] || 0), 0))}</p>
          <Action
            disabled={a.disabled}
            onClick={() =>
              a.run(async () => {
                positive(num(edit.qty || edit.outQty), 'Yield')
                checkLines(p.book, lines)
                if (!edit.name.trim() || !edit.out) throw Error('Enter a recipe name and output product.')
                if (lines.some((m) => m.item === edit.out)) throw Error('Output cannot also be a component.')
                await p.mutate((b) => {
                  const recipe = {
                    ...edit,
                    qty: num(edit.qty || edit.outQty),
                    lines: lines.map((l) => ({ item: l.item, qty: l.qty })),
                  }
                  const x = b.boms.find((x) => x.id === edit.id)
                  if (x) Object.assign(x, recipe)
                  else b.boms.push(recipe)
                }, 'Recipe saved')
                E(null)
              })
            }
          >
            Save recipe
          </Action>
          <Action onClick={() => E(null)}>Cancel</Action>
        </Panel>
      )}
      <Panel title="Make a production batch">
        <Grid>
          <Select
            label="Recipe"
            value={bom}
            options={[['', 'Select recipe'], ...p.book.boms.map((b) => [b.id, b.name])]}
            onChange={(e: any) => B(e.target.value)}
          />
          <Input
            label="Planned batch output (material basis)"
            type="number"
            step="any"
            min="0.001"
            value={batchQty}
            onChange={(e: any) => BQ(num(e.target.value))}
          />
          <Input
            label="Actual output quantity"
            type="number"
            step="any"
            min="0.001"
            value={qty}
            onChange={(e: any) => Q(num(e.target.value))}
          />
          <Location book={p.book} value={wh} onChange={W} />
          <DateField value={date} onChange={D} />
          <Input
            label="Labour (KSh)"
            type="number"
            min="0"
            value={labour}
            onChange={(e: any) => Lab(num(e.target.value))}
          />
          <Input
            label="Overhead (KSh)"
            type="number"
            min="0"
            value={overhead}
            onChange={(e: any) => O(num(e.target.value))}
          />
        </Grid>
        <DataTable head={['Material', 'Consumed', 'Available', 'Cost']}>
          {mats.map((m: RecordData, i: number) => (
            <tr key={i}>
              <td className={cell}>{itemById(p.book, m.item)?.name}</td>
              <td className={cell}>{r2(m.qty)}</td>
              <td className={cell}>{p.R.stock[m.item]?.[wh] || 0}</td>
              <td className={cell}>{fmt(m.qty * (p.R.avg[m.item] || 0))}</td>
            </tr>
          ))}
        </DataTable>
        <p className="font-semibold">
          Batch cost {fmt(matCost + labour + overhead)} · Unit cost{' '}
          {fmt((matCost + labour + overhead) / (qty || 1))}
        </p>
        <Action
          disabled={a.disabled}
          onClick={() =>
            a.run(async () => {
              await p.mutate((b) => {
                lockCheck(b, date)
                positive(qty, 'Output quantity')
                positive(batchQty, 'Planned output quantity')
                if (labour < 0 || overhead < 0) throw Error('Costs cannot be negative.')
                const recipe = b.boms.find((x) => x.id === bom)
                if (!recipe) throw Error('Select a recipe.')
                const out = recipe.out
                const components = (recipe.lines || recipe.mats || []).map((m: RecordData) => ({
                  ...m,
                  qty: (m.qty * batchQty) / num(recipe.qty || recipe.outQty || 1),
                }))
                if (!components.length || components.some((m: RecordData) => m.item === out))
                  throw Error('Invalid recipe components.')
                validateStock(b, components, wh)
                addTx(
                  b,
                  {
                    type: 'produce',
                    bom,
                    wh,
                    out,
                    outQty: qty,
                    plannedQty: batchQty,
                    mats: components,
                    labour,
                    overhead,
                  },
                  date,
                )
              }, 'Production batch posted')
            })
          }
        >
          Post batch
        </Action>
      </Panel>
      <Panel title="Production history">
        <DataTable head={['Date', 'Reference', 'Output', 'Quantity', 'Total cost']}>
          {p.book.tx
            .filter((t) => t.type === 'produce' && !t.void)
            .map((t) => (
              <tr key={t.id}>
                {[t.date, t.no, itemById(p.book, t.out)?.name, t.outQty, fmt(p.R.der[t.id]?.total || 0)].map(
                  (x, i) => (
                    <td className={cell} key={i}>
                      {x}
                    </td>
                  ),
                )}
              </tr>
            ))}
        </DataTable>
      </Panel>
    </div>
  )
}

export function Notes(p: ModuleProps) {
  const a = useAction(p)
  const [text, T] = useState('')
  const [contact, C] = useState('')
  const [due, D] = useState('')
  return (
    <div className="space-y-6">
      {a.error}
      <Panel title="Keep the next step in sight">
        <Grid>
          <Input label="Note" value={text} onChange={(e: any) => T(e.target.value)} />
          <Select
            label="Contact (optional)"
            value={contact}
            options={[['', 'No contact'], ...p.book.contacts.map((c) => [c.id, c.name])]}
            onChange={(e: any) => C(e.target.value)}
          />
          <Input
            label="Due date (optional)"
            type="date"
            value={due}
            onChange={(e: any) => D(e.target.value)}
          />
        </Grid>
        <Action
          disabled={a.disabled}
          onClick={() =>
            a.run(async () => {
              if (!text.trim()) throw Error('Enter a note.')
              await p.mutate((b) => {
                b.notes.push({ id: uid(), text: text.trim(), contact, due, done: false, ts: Date.now() })
              }, 'Note saved')
              T('')
              D('')
            })
          }
        >
          Add note
        </Action>
      </Panel>
      <Panel title="Your notes">
        {!p.book.notes.length && (
          <p className="opacity-60">No notes yet. Keep reminders, follow-ups and daily tasks here.</p>
        )}
        {[...p.book.notes]
          .sort((a, b) => Number(a.done) - Number(b.done) || (a.due || '9999').localeCompare(b.due || '9999'))
          .map((n) => (
            <div key={n.id} className="flex items-center justify-between gap-3 border-b py-4">
              <label className="flex gap-3">
                <input
                  type="checkbox"
                  disabled={a.disabled}
                  checked={!!n.done}
                  onChange={() =>
                    a.run(() =>
                      p.mutate((b) => {
                        const x = b.notes.find((x) => x.id === n.id)
                        if (x) x.done = !x.done
                      }, 'Note updated'),
                    )
                  }
                />
                <span className={n.done ? 'line-through opacity-50' : ''}>
                  {n.text}
                  <small className="block opacity-60">
                    {p.book.contacts.find((c) => c.id === n.contact)?.name || n.contact}{' '}
                    {n.due && `· Due ${n.due}`}
                  </small>
                </span>
              </label>
              <Action
                disabled={a.disabled}
                onClick={() =>
                  a.run(async () => {
                    if (!window.confirm('Remove this note?')) return
                    await p.mutate((b) => {
                      b.notes = b.notes.filter((x) => x.id !== n.id)
                    }, 'Note removed')
                  })
                }
              >
                Remove
              </Action>
            </div>
          ))}
      </Panel>
    </div>
  )
}

export const StockView = Stock,
  MoneyView = Money,
  ContactsView = Contacts,
  EmployeesView = Employees,
  PayrollView = Payroll,
  ManufacturingView = Manufacturing,
  NotesView = Notes
export function Operations(p: ModuleProps & { module: string }) {
  switch (p.module) {
    case 'stock':
      return <Stock {...p} />
    case 'money':
      return <Money {...p} />
    case 'contacts':
      return <Contacts {...p} />
    case 'employees':
    case 'emps':
      return <Employees {...p} />
    case 'payroll':
      return <Payroll {...p} />
    case 'manufacturing':
    case 'production':
      return <Manufacturing {...p} />
    case 'notes':
      return <Notes {...p} />
    default:
      return null
  }
}
