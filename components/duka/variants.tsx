'use client'

import { useState } from 'react'
import type { ModuleProps, RecordData } from '@/lib/duka/types'
import { num, uid } from '@/lib/duka/engine'
import { combos } from '@/lib/duka/assets'
import { Action, Grid, Input, Panel } from './operations'

/* Sizes, colours and other variants. Each variant is its own product with its own stock,
   price and barcode, grouped under the original so the till shows one card with a chooser. */
export function VariantMaker(p: ModuleProps & { item: RecordData; done: () => void }) {
  const [o1, O1] = useState('Size')
  const [v1, V1] = useState('')
  const [o2, O2] = useState('Colour')
  const [v2, V2] = useState('')
  const [error, E] = useState('')
  const list = combos([v1.split(','), v2.split(',')])
  const existing = p.book.items.filter((i) => i.group === p.item.id)
  return (
    <Panel title="Sizes, colours and other variants">
      <p className="text-sm muted">
        Each variant becomes its own product with its own stock and barcode, but the till shows {p.item.name} once and asks
        which one. Prices start the same as {p.item.name}; change any of them afterwards.
      </p>
      {existing.length > 0 && <p className="text-sm">Existing variants: {existing.map((i) => i.variant).join(', ')}</p>}
      <Grid>
        <Input label="First option" value={o1} onChange={(e: any) => O1(e.target.value)} />
        <Input label="Values (comma separated)" value={v1} placeholder="S, M, L, XL" onChange={(e: any) => V1(e.target.value)} />
        <Input label="Second option (optional)" value={o2} onChange={(e: any) => O2(e.target.value)} />
        <Input label="Values (comma separated)" value={v2} placeholder="Red, Blue" onChange={(e: any) => V2(e.target.value)} />
      </Grid>
      {list.length > 0 && (
        <p className="text-sm">
          {list.length} variant(s): {list.slice(0, 12).join(', ')}
          {list.length > 12 ? '…' : ''}
        </p>
      )}
      {error && (
        <p role="alert" className="notice error">
          {error}
        </p>
      )}
      <div className="flex gap-2">
        <Action
          disabled={p.busy || !list.length}
          onClick={async () => {
            E('')
            try {
              if (list.length > 60) throw Error('That is more than 60 variants. Split them into fewer options.')
              await p.mutate((b) => {
                const base = b.items.find((i) => i.id === p.item.id)
                if (!base) throw Error('Save the product first.')
                const have = new Set(b.items.filter((i) => i.group === base.id).map((i) => i.variant))
                const names = new Set(b.items.map((i) => i.name.toLowerCase()))
                let made = 0
                for (const v of list) {
                  if (have.has(v)) continue
                  const name = `${base.name} ${v}`
                  if (names.has(name.toLowerCase())) continue
                  b.items.push({
                    ...structuredClone(base),
                    id: uid(),
                    name,
                    code: '',
                    group: base.id,
                    groupName: base.name,
                    variant: v,
                    options: { [o1.trim() || 'Option']: v.split(' / ')[0], ...(v.includes(' / ') ? { [o2.trim() || 'Option 2']: v.split(' / ')[1] } : {}) },
                    reorder: num(base.reorder),
                    hasVariants: undefined,
                  } as any)
                  made++
                }
                base.hasVariants = true
                if (!made) throw Error('Those variants already exist.')
              }, 'Variants created')
              p.done()
            } catch (e) {
              E(e instanceof Error ? e.message : 'Could not create variants.')
            }
          }}
        >
          Create {list.length || ''} variant(s)
        </Action>
      </div>
    </Panel>
  )
}
