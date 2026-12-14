'use client'

import { useState } from 'react'
import type { ModuleProps } from '@/lib/duka/types'
import { num, priceOf, toInc } from '@/lib/duka/engine'
import { LABEL_FORMATS, newCodes, printLabels } from '@/lib/duka/labels'
import { Action, DataTable, Grid, Input, Panel, Select } from './operations'

const td = 'border-b p-3 tabular-nums'

export function Labels(p: ModuleProps) {
  const items = p.book.items.filter((i) => !i.raw)
  const [q, Q] = useState('')
  const [copies, C] = useState<Record<string, string>>({})
  const [format, F] = useState(String(p.book.settings.labelFormat || 'a4-24'))
  const [showPrice, SP] = useState(true)
  const [error, E] = useState('')
  const missing = items.filter((i) => !String(i.code || '').trim())
  const shown = items.filter((i) => !q || (i.name + ' ' + (i.code || '')).toLowerCase().includes(q.toLowerCase()))
  const picks = items
    .filter((i) => num(copies[i.id]) > 0 && i.code)
    .map((i) => ({ item: i, copies: Math.round(num(copies[i.id])), price: toInc(p.book, i, priceOf(i)) }))
  const total = picks.reduce((s, x) => s + x.copies, 0)
  return (
    <div className="space-y-6">
      <Panel title="Barcode labels">
        <p className="text-sm muted">
          Print price and barcode stickers for your shelves and products. Scanning a label at the till adds the product.
        </p>
        {missing.length > 0 && (
          <div className="notice">
            <span>{missing.length} product(s) have no barcode yet.</span>
            <Action
              disabled={p.busy}
              onClick={async () => {
                E('')
                try {
                  await p.mutate((b) => {
                    const need = b.items.filter((i) => !i.raw && !String(i.code || '').trim())
                    const { codes, next } = newCodes(b, need.length)
                    need.forEach((i, k) => (i.code = codes[k]))
                    b.settings.barcodeSeq = next
                  }, 'Barcodes created')
                } catch (e) {
                  E(e instanceof Error ? e.message : 'Could not save.')
                }
              }}
            >
              Create barcodes for them
            </Action>
          </div>
        )}
        <Grid>
          <Select label="Label paper" value={format} options={LABEL_FORMATS} onChange={(e: any) => F(e.target.value)} />
          <Input label="Search products" value={q} onChange={(e: any) => Q(e.target.value)} />
        </Grid>
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={showPrice} onChange={(e) => SP(e.target.checked)} /> Show the price on labels
        </label>
        <div className="flex flex-wrap gap-2">
          <Action onClick={() => C(Object.fromEntries(items.filter((i) => i.code).map((i) => [i.id, '1'])))}>One of each</Action>
          <Action onClick={() => C(Object.fromEntries(items.filter((i) => i.code).map((i) => [i.id, String(Math.max(0, Math.round(num(p.R.qty[i.id]))))])))}>
            One per item in stock
          </Action>
          <Action onClick={() => C({})}>Clear</Action>
        </div>
        <DataTable head={['Product', 'Barcode', 'Price', 'In stock', 'Labels']}>
          {shown.map((i) => (
            <tr key={i.id}>
              <td className={td}>{i.name}</td>
              <td className={td} data-no-translate>
                {i.code || '—'}
              </td>
              <td className={td}>{toInc(p.book, i, priceOf(i)).toLocaleString('en-KE')}</td>
              <td className={td}>{num(p.R.qty[i.id]).toLocaleString('en-KE')}</td>
              <td className={td}>
                <input
                  aria-label={'Labels · ' + i.name}
                  className="input w-20 rounded-lg border bg-transparent px-2 py-1"
                  type="number"
                  min="0"
                  max="500"
                  disabled={!i.code}
                  value={copies[i.id] ?? ''}
                  onChange={(e) => C({ ...copies, [i.id]: e.target.value })}
                />
              </td>
            </tr>
          ))}
        </DataTable>
        {error && (
          <p role="alert" className="notice error">
            {error}
          </p>
        )}
        <Action
          disabled={!total}
          onClick={() => {
            E('')
            try {
              printLabels(p.book, picks, format, showPrice)
            } catch (e) {
              E(e instanceof Error ? e.message : 'Could not print.')
            }
          }}
        >
          Print {total} label(s)
        </Action>
      </Panel>
    </div>
  )
}
