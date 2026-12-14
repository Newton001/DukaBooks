'use client'
import { useState } from 'react'
import { Book, ModuleProps, RecordData } from '@/lib/duka/types'
import { accounts, blank, sample, S, uid } from '@/lib/duka/engine'
import { Action, DataTable, downloadText, Field, Grid, Input, Panel, Select } from './operations'
import { previewBackup } from '@/lib/duka/imports'
import { ALL_MODULES, BUSINESS_TYPES, modulesFor } from '@/lib/duka/business-types'
import { IntegrationSettings } from './integrations'

const MODULE_NAMES: Record<string, string> = {
  home: 'Home',
  pos: 'Point of sale',
  sales: 'Sales',
  deni: 'Deni',
  stock: 'Inventory',
  purchases: 'Purchases',
  contacts: 'Contacts',
  money: 'Banking',
  accounting: 'Reports',
  analytics: 'Analytics',
  controls: 'Owner controls',
  employees: 'Employees',
  payroll: 'Payroll',
  manufacturing: 'Manufacturing',
  notes: 'Notes',
}
export function Settings(p: ModuleProps) {
  const [form, F] = useState<RecordData>(() => ({ ...S(p.book), shop: p.book.shop }))
  const [error, Err] = useState('')
  const [working, Working] = useState(false)
  const [preview, Preview] = useState<Book | null>(null)
  const [restoreText, RT] = useState('')
  const [collection, C] = useState('whs')
  const [name, N] = useState('')
  const [code, Code] = useState('')
  const [extra, Extra] = useState('')
  const [isVan, V] = useState(false)
  const [edit, E] = useState('')
  const busy = p.busy || working
  async function run(fn: () => Promise<void>) {
    Err('')
    Working(true)
    try {
      await fn()
    } catch (e) {
      Err(e instanceof Error ? e.message : 'Could not save. Try again.')
    } finally {
      Working(false)
    }
  }
  function backup() {
    downloadText(`duka-books-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(p.book, null, 2))
  }
  function previewRestore(text: string) {
    const b = previewBackup(text).book
    Preview(b)
    RT(text)
  }
  async function replaceWith(b: Book, kind: string) {
    if (
      !window.confirm(
        `${kind} will replace all books for this account, including ${p.book.tx.length} transaction records. Download a backup first. Continue?`,
      )
    )
      return
    await p.replace(b)
    Preview(null)
    RT('')
    F({ ...S(b), shop: b.shop })
    p.notify('Books replaced')
  }
  async function logo(file: File) {
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type))
      throw Error('Choose a PNG, JPEG or WebP logo.')
    if (file.size > 300000) throw Error('Logo must be smaller than 300 KB.')
    const value = await new Promise<string>((resolve, reject) => {
      const r = new FileReader()
      r.onload = () => resolve(String(r.result))
      r.onerror = () => reject(Error('Could not read logo.'))
      r.readAsDataURL(file)
    })
    F({ ...form, logo: value })
  }
  function rows() {
    return (p.book[collection] || []) as RecordData[]
  }
  function remove(id: string) {
    return run(async () => {
      if (!window.confirm('Remove this entry? Referenced entries cannot be removed.')) return
      await p.mutate((b) => {
        const entry = (b[collection] || []).find((x: RecordData) => (x.id || x.code) === id)
        if (!entry) return
        const encoded = JSON.stringify({
          tx: b.tx,
          items: b.items,
          contacts: b.contacts,
          boms: b.boms,
          settings: b.settings,
        })
        if (
          encoded.includes(JSON.stringify(id)) ||
          (entry.code && encoded.includes(JSON.stringify(entry.code)))
        )
          throw Error('This entry is in use and cannot be removed. Rename it instead.')
        if (collection === 'whs' && b.whs.length <= 1) throw Error('Keep at least one stock location.')
        b[collection] = b[collection].filter((x: RecordData) => (x.id || x.code) !== id)
      }, 'Entry removed')
    })
  }
  return (
    <div className="space-y-6">
      {error && (
        <p role="alert" className="rounded-lg border border-red-300 p-4 text-red-600">
          {error}
        </p>
      )}
      <Panel title="Business profile">
        <Grid>
          <Input
            label="Business name"
            value={form.shop}
            onChange={(e: any) => F({ ...form, shop: e.target.value })}
          />
          {['pin', 'phone', 'address'].map((k) => (
            <Input
              label={k === 'pin' ? 'KRA PIN' : k[0].toUpperCase() + k.slice(1)}
              key={k}
              value={form[k] || ''}
              onChange={(e: any) => F({ ...form, [k]: e.target.value })}
            />
          ))}
          <Input
            label="Print logo (PNG/JPEG/WebP, max 300 KB)"
            type="file"
            accept="image/png,image/jpeg,image/webp"
            onChange={(e: any) => {
              if (e.target.files?.[0]) void run(() => logo(e.target.files[0]))
            }}
          />
        </Grid>
        {form.logo && (
          <div className="flex items-center gap-4">
            <img src={form.logo} alt="Business print logo" className="h-16 max-w-48 object-contain" />
            <Action onClick={() => F({ ...form, logo: '' })}>Remove logo</Action>
          </div>
        )}
      </Panel>
      <Panel title="Defaults & tax controls">
        <Grid>
          <Select
            label="Default payment"
            value={form.pay}
            options={[
              ['cash', 'Cash'],
              ['mpesa', 'M-Pesa'],
              ['bank', 'Bank'],
              ...p.book.payaccs.map((x) => [x.id, x.name]),
            ]}
            onChange={(e: any) => F({ ...form, pay: e.target.value })}
          />
          <Select
            label="Default stock location"
            value={form.wh || p.book.whs[0]?.id}
            options={p.book.whs.map((w) => [w.id, w.name])}
            onChange={(e: any) => F({ ...form, wh: e.target.value })}
          />
          <Input
            label="Default reorder level"
            type="number"
            min="0"
            value={form.reorder}
            onChange={(e: any) => F({ ...form, reorder: Number(e.target.value) })}
          />
          <Select
            label="Tax mode"
            value={form.tax}
            options={[
              ['none', 'No tax'],
              ['tot', 'Turnover tax'],
              ['vat', 'VAT'],
            ]}
            onChange={(e: any) => F({ ...form, tax: e.target.value })}
          />
          {[
            ['totRate', 'Turnover tax rate (%)'],
            ['vatRate', 'Standard VAT (%)'],
            ['vatRed', 'Reduced VAT (%)'],
          ].map(([k, label]) => (
            <Input
              key={k}
              label={label}
              type="number"
              min="0"
              max="100"
              step="any"
              value={form[k]}
              onChange={(e: any) => F({ ...form, [k]: Number(e.target.value) })}
            />
          ))}
          <label className="flex gap-2">
            <input
              type="checkbox"
              checked={!!form.pexc}
              onChange={(e) => F({ ...form, pexc: e.target.checked })}
            />{' '}
            Prices entered before VAT (exclusive)
          </label>
          <label className="flex gap-2">
            <input
              type="checkbox"
              checked={!!form.cuInv}
              onChange={(e) => F({ ...form, cuInv: e.target.checked })}
            />{' '}
            Require CU number on invoices
          </label>
          <label className="flex gap-2">
            <input
              type="checkbox"
              checked={!!form.cuBill}
              onChange={(e) => F({ ...form, cuBill: e.target.checked })}
            />{' '}
            Require supplier CU number on purchases
          </label>
        </Grid>
        <p className="text-sm opacity-60">
          Tax rates are editable bookkeeping settings, not independently verified tax advice. No eTIMS
          submissions or M-Pesa processing are performed.
        </p>
      </Panel>
      <Panel title="Closed accounting period">
        <Input
          label="Lock transactions dated on or before (clear to reopen)"
          type="date"
          value={form.lock || ''}
          onChange={(e: any) => F({ ...form, lock: e.target.value })}
        />
        <p className="text-sm opacity-60">
          Closed periods block new entries and voids. Reopening a period allows historical changes.
        </p>
      </Panel>
      <Panel title="Receipts">
        <Grid>
          <Select
            label="Receipt printer paper"
            value={String(form.receiptWidth || '58')}
            options={[
              ['58', '58 mm roll (small printers)'],
              ['80', '80 mm roll'],
            ]}
            onChange={(e: any) => F({ ...form, receiptWidth: e.target.value })}
          />
          <Input
            label="Message at the bottom of receipts"
            value={form.receiptFooter || ''}
            placeholder="Asante kwa kununua! Thank you."
            onChange={(e: any) => F({ ...form, receiptFooter: e.target.value })}
          />
        </Grid>
        <p className="text-sm opacity-60">
          Receipts print through your phone or computer’s printer. For a Bluetooth thermal printer on Android, install a print
          service such as RawBT and choose it when printing. Save business settings below to keep these.
        </p>
      </Panel>
      <IntegrationSettings {...p} />
      <Panel title="Visible modules">
        <p className="text-sm opacity-60">Hiding a module does not remove its records.</p>
        <Grid>
          <Select
            label="Business type"
            value={form.businessType || ''}
            options={[['', 'Not chosen'], ...BUSINESS_TYPES.map((t) => [t.id, t.name])]}
            onChange={(e: any) =>
              F({ ...form, businessType: e.target.value, ...(e.target.value ? { modules: modulesFor(e.target.value) } : {}) })
            }
          />
        </Grid>
        <p className="text-sm opacity-60">Choosing a type switches on the modules it usually needs. You can still adjust them below.</p>
        <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
          {ALL_MODULES.map((m) => (
            <label key={m} className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={form.modules?.[m] !== false}
                onChange={(e) => F({ ...form, modules: { ...form.modules, [m]: e.target.checked } })}
              />
              {MODULE_NAMES[m] || m}
            </label>
          ))}
        </div>
      </Panel>
      <Action
        disabled={busy}
        onClick={() =>
          run(async () => {
            if (!form.shop.trim()) throw Error('Enter your business name.')
            if (
              ['totRate', 'vatRate', 'vatRed'].some(
                (k) => !Number.isFinite(form[k]) || form[k] < 0 || form[k] > 100,
              )
            )
              throw Error('Tax rates must be between 0 and 100.')
            if (!Number.isFinite(form.reorder) || form.reorder < 0)
              throw Error('Reorder level cannot be negative.')
            if (
              (form.lock || '') !== (p.book.settings.lock || '') &&
              !window.confirm(
                'Change the accounting period lock? This affects whether historical records can be changed.',
              )
            )
              return
            await p.mutate((b) => {
              const { shop, ...settings } = form
              b.shop = shop.trim()
              b.settings = { ...b.settings, ...settings }
            }, 'Settings saved')
          })
        }
      >
        Save business settings
      </Action>
      <Panel title="Locations, payment accounts & sales setup">
        <Grid>
          <Select
            label="Manage"
            value={collection}
            options={[
              ['whs', 'Stock locations & vans'],
              ['payaccs', 'Payment accounts'],
              ['reps', 'Sales representatives'],
              ['tiers', 'Price tiers'],
              ['cats', 'Product categories'],
            ]}
            onChange={(e: any) => {
              C(e.target.value)
              E('')
              N('')
              Code('')
              Extra('')
            }}
          />
          <Input label="Name" value={name} onChange={(e: any) => N(e.target.value)} />
          {collection === 'whs' && (
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={isVan} onChange={(e) => V(e.target.checked)} /> This location is
              a van
            </label>
          )}
          {collection === 'payaccs' && (
            <Input
              label="Account code (e.g. 1030)"
              value={code}
              onChange={(e: any) => Code(e.target.value)}
            />
          )}{' '}
          {collection === 'cats' && (
            <>
              <Select
                label="Sales income account"
                value={code || '4000'}
                options={Object.entries(accounts(p.book))
                  .filter(
                    ([k]) => k.startsWith('4') || p.book.coa.some((a) => a.code === k && a.type === 'inc'),
                  )
                  .map(([k, v]) => [k, `${k} · ${v}`])}
                onChange={(e: any) => Code(e.target.value)}
              />
              <Select
                label="Cost of sales account"
                value={extra || '5000'}
                options={Object.entries(accounts(p.book))
                  .filter(([k]) => k === '5000' || p.book.coa.some((a) => a.code === k && a.type === 'cos'))
                  .map(([k, v]) => [k, `${k} · ${v}`])}
                onChange={(e: any) => Extra(e.target.value)}
              />
            </>
          )}
        </Grid>
        <Action
          disabled={busy}
          onClick={() =>
            run(async () => {
              if (!name.trim()) throw Error('Enter a name.')
              await p.mutate((b) => {
                const list = b[collection] as RecordData[]
                if (list.some((x) => x.id !== edit && x.name.toLowerCase() === name.trim().toLowerCase()))
                  throw Error('Name already exists.')
                const old = list.find((x) => x.id === edit)
                const x: RecordData = old || { id: uid() }
                x.name = name.trim()
                if (collection === 'whs') {
                  if (
                    old &&
                    !!old.van !== isVan &&
                    b.tx.some(
                      (t) => t.wh === old.id || t.van === old.id || t.from === old.id || t.to === old.id,
                    )
                  )
                    throw Error('A used location cannot change between van and warehouse.')
                  x.van = isVan
                  x.type = isVan ? 'van' : 'warehouse'
                }
                if (collection === 'payaccs') {
                  if (!/^1\d{3}$/.test(code))
                    throw Error('Payment account code must be a four-digit asset code starting with 1.')
                  if (old && old.code !== code) throw Error('Account codes cannot be changed.')
                  if (!old && accounts(b)[code]) throw Error('Account code already exists.')
                  x.code = code
                }
                if (collection === 'cats') {
                  const inc = code || '4000',
                    cos = extra || '5000'
                  if (
                    old &&
                    (old.inc !== inc || old.cos !== cos) &&
                    b.items.some(
                      (i) =>
                        i.cat === old.id &&
                        b.tx.some((t) => (t.lines || []).some((l: RecordData) => l.item === i.id)),
                    )
                  )
                    throw Error(
                      'Category accounts are used in transaction replay and cannot change after use.',
                    )
                  x.inc = inc
                  x.cos = cos
                }
                if (!old) list.push(x)
              }, 'Entry saved')
              E('')
              N('')
              Code('')
              Extra('')
            })
          }
        >
          {edit ? 'Save changes' : 'Add entry'}
        </Action>
        {edit && (
          <Action
            onClick={() => {
              E('')
              N('')
              Code('')
              Extra('')
            }}
          >
            Cancel edit
          </Action>
        )}
        <DataTable head={['Name', 'Details', 'Actions']}>
          {rows().map((x) => (
            <tr key={x.id || x.code}>
              <td className="border-b p-3">{x.name}</td>
              <td className="border-b p-3">
                {x.code || [x.inc, x.cos].filter(Boolean).join(' / ')}
                {x.van ? 'Van' : ''}
              </td>
              <td className="border-b p-3">
                <Action
                  onClick={() => {
                    E(x.id)
                    N(x.name)
                    Code(x.code || x.inc || '')
                    Extra(x.cos || '')
                    V(!!x.van)
                  }}
                >
                  Rename / edit
                </Action>{' '}
                <Action disabled={busy} onClick={() => remove(x.id || x.code)}>
                  Remove
                </Action>
              </td>
            </tr>
          ))}
        </DataTable>
      </Panel>
      <Panel title="Backups & restore">
        <p>
          Download a full source-compatible JSON backup, including IDs, sequences, references, timestamps and
          void history. Restoring replaces only the books in this account.
        </p>
        <Action onClick={backup}>Download full JSON backup</Action>
        <Input
          label="Choose Duka Books JSON backup"
          type="file"
          accept=".json,application/json"
          onChange={(e: any) => {
            const file = e.target.files?.[0]
            if (file) void run(async () => previewRestore(await file.text()))
          }}
        />
        <details>
          <summary className="cursor-pointer">Restore from pasted JSON</summary>
          <Field label="Backup JSON">
            <textarea
              className="input mt-3 min-h-32 rounded-lg border p-3"
              value={restoreText}
              onChange={(e) => RT(e.target.value)}
            />
          </Field>
          <Action onClick={() => run(async () => previewRestore(restoreText))}>Validate & preview</Action>
        </details>
        <Action
          onClick={() =>
            run(async () => {
              const text = window.localStorage.getItem('dukabooks.v2')
              if (!text) throw Error('No dukabooks.v2 backup found in this browser.')
              previewRestore(text)
            })
          }
        >
          Preview existing browser books
        </Action>
        {preview && (
          <div className="rounded-lg border p-4 space-y-3">
            <h3 className="font-semibold">Replacement preview — {preview.shop}</h3>
            <p>
              {preview.items.length} products · {preview.contacts.length} contacts · {preview.whs.length}{' '}
              locations · {preview.tx.length} transactions
            </p>
            <p>
              This will replace {p.book.items.length} products and {p.book.tx.length} transactions currently
              in this account. Existing browser data is not imported until you confirm.
            </p>
            <Action disabled={busy} onClick={() => run(() => replaceWith(preview, 'Restoring this backup'))}>
              Confirm replacement
            </Action>
            <Action
              onClick={() => {
                Preview(null)
                RT('')
              }}
            >
              Cancel restore
            </Action>
          </div>
        )}
      </Panel>
      <Panel title="Start fresh or explore sample books">
        <p className="text-sm opacity-60">
          These actions replace this account’s books. They do not delete your login. Download a backup first;
          cancellation preserves all records.
        </p>
        <div className="flex flex-wrap gap-3">
          <Action disabled={busy} onClick={() => run(() => replaceWith(sample(), 'Loading sample books'))}>
            Load sample books
          </Action>
          <Action disabled={busy} onClick={() => run(() => replaceWith(blank(), 'Starting blank'))}>
            Start blank / reset books
          </Action>
        </div>
      </Panel>
    </div>
  )
}
export const SettingsView = Settings
export default Settings
