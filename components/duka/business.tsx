'use client'

import { useEffect, useRef, useState } from 'react'
import { BusinessAccess, tenantRequest } from '@/lib/duka/tenant-client'
import { isOffline, readQueue, writeQueue, type QueuedSale } from '@/lib/duka/offline'
import { SmsReceipt, StkBox, useIntegrations, useStk } from './integrations'
import { printReceipt } from '@/lib/duka/receipt'
import type { Book } from '@/lib/duka/types'
import { Action, DataTable, Grid, Input, Panel, Select } from './operations'
import { BusinessClosure } from './business-closure'

type Member = { user_id: string; role: 'owner' | 'staff' | 'accountant'; label: string }
type Invitation = {
  id: string
  contact: string
  kind: 'email' | 'phone'
  status: string
  claimed_by?: string
  claimant_label?: string
  expires_at: string
}
type Product = { id: string; name: string; unit: string; price: number; stock: number }
type Sale = { id: string; no: string; date: string; total: number }
type Catalog = {
  products: Product[]
  locations: { id: string; name: string }[]
  sales: Sale[]
  day: string
  rules?: { pay: string[]; max: number }
  shop?: { name: string; address: string; phone: string; pin: string; receiptFooter: string; receiptWidth: string }
}
const cell = 'border-b p-3 tabular-nums'
const money = (n: number) => new Intl.NumberFormat('en-KE', { style: 'currency', currency: 'KES' }).format(n)
const message = (e: unknown) =>
  e instanceof Error ? e.message : 'Could not complete this action. Please try again.'
const dateToday = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Africa/Nairobi' })

export function BusinessTools(props: { business: BusinessAccess; onChanged: () => void }) {
  return <BusinessToolsView key={props.business.id + ':' + props.business.role} {...props} />
}
function BusinessToolsView({ business, onChanged }: { business: BusinessAccess; onChanged: () => void }) {
  const [members, setMembers] = useState<Member[]>([]),
    [invitations, setInvitations] = useState<Invitation[]>([]),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [notice, setNotice] = useState(''),
    [contact, setContact] = useState(''),
    [kind, setKind] = useState<'email' | 'phone'>('email'),
    [inviteRole, setInviteRole] = useState<'staff' | 'accountant'>('staff'),
    [link, setLink] = useState(''),
    [csvKind, setCsvKind] = useState('sales'),
    [from, setFrom] = useState(() => dateToday().slice(0, 7) + '-01'),
    [to, setTo] = useState(dateToday)
  const scope = useRef(business.id),
    lock = useRef(false)
  scope.current = business.id
  async function load() {
    const id = business.id
    const data = await tenantRequest('team', id)
    if (scope.current === id) {
      setMembers(data.members || [])
      setInvitations(data.invitations || [])
    }
  }
  useEffect(() => {
    let alive = true
    setMembers([])
    setInvitations([])
    setLink('')
    setError('')
    if (business.role === 'owner') {
      setBusy(true)
      tenantRequest('team', business.id)
        .then((data) => {
          if (alive) {
            setMembers(data.members || [])
            setInvitations(data.invitations || [])
          }
        })
        .catch((e) => {
          if (alive) setError(message(e))
        })
        .finally(() => {
          if (alive) setBusy(false)
        })
    }
    return () => {
      alive = false
    }
  }, [business.id, business.role])
  async function run(fn: () => Promise<void>) {
    if (lock.current) return
    lock.current = true
    setBusy(true)
    setError('')
    setNotice('')
    try {
      await fn()
    } catch (e) {
      setError(message(e))
    } finally {
      lock.current = false
      setBusy(false)
    }
  }
  async function changeMember(user: string, role: string) {
    if (
      !window.confirm(
        role === 'remove'
          ? 'Remove this member’s access to this business?'
          : role === 'accountant'
            ? 'Make this member an accountant? Accountants can read all financial records and reports, but cannot sell, change anything or manage staff.'
            : `Change this member’s role to ${role === 'staff' ? 'cashier' : role}? Owners can access all financial records and manage staff.`,
      )
    )
      return
    await run(async () => {
      await tenantRequest('member', business.id, { user, role })
      await load()
      setNotice('Membership updated.')
      onChanged()
    })
  }
  if (business.role !== 'owner') return null
  return (
    <div className="space-y-6">
      <BusinessClosure business={business} />
      {error && (
        <p className="notice error" role="alert">
          {error}
        </p>
      )}
      {notice && (
        <p className="notice" role="status">
          {notice}
        </p>
      )}
      <Panel title="Staff & business access">
        <p className="muted">
          Manage access to {business.name}. Owners have full financial access. Cashiers can sell, check stock
          and view only their own sales today.
        </p>
        <Action disabled={busy} onClick={() => run(load)}>
          Refresh members
        </Action>
        <DataTable head={['Member', 'Role', 'Access controls']}>
          {members.map((member) => (
            <tr key={member.user_id}>
              <td className={cell}>{member.label || member.user_id}</td>
              <td className={cell}>{member.role === 'owner' ? 'Owner' : member.role === 'accountant' ? 'Accountant' : 'Cashier'}</td>
              <td className={cell}>
                <div className="flex flex-wrap gap-2">
                  {(['staff', 'accountant', 'owner'] as const)
                    .filter((r) => r !== member.role)
                    .map((r) => (
                      <Action key={r} disabled={busy} onClick={() => changeMember(member.user_id, r)}>
                        {r === 'staff' ? 'Make cashier' : r === 'accountant' ? 'Make accountant' : 'Make owner'}
                      </Action>
                    ))}
                  <Action disabled={busy} onClick={() => changeMember(member.user_id, 'remove')}>
                    Remove access
                  </Action>
                </div>
              </td>
            </tr>
          ))}
        </DataTable>
        {!members.length && <p className="muted">{busy ? 'Loading members…' : 'No members to display.'}</p>}
        <p className="text-sm muted">
          The primary business owner cannot be removed or demoted here. Role changes are checked by the
          server.
        </p>
      </Panel>
      <Panel title="Invite a cashier or accountant">
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault()
            void run(async () => {
              const data = await tenantRequest('invite', business.id, { kind, contact: contact.trim(), role: inviteRole })
              setLink(data.link || '')
              setNotice(
                data.emailSent
                  ? 'Invitation email requested. You can also share the invitation link below.'
                  : kind === 'phone'
                    ? 'Invitation link created. Share it privately with the intended cashier.'
                    : 'Invitation created. No email delivery was confirmed; share the link below.',
              )
              await load()
            })
          }}
        >
          <Grid>
            <Select
              label="Role"
              value={inviteRole}
              disabled={busy}
              options={[
                ['staff', 'Cashier: sells at the till'],
                ['accountant', 'Accountant: reads the books and reports'],
              ]}
              onChange={(e: any) => setInviteRole(e.target.value)}
            />
            <Select
              label="Invitation method"
              value={kind}
              disabled={busy}
              options={[
                ['email', 'Email'],
                ['phone', 'Phone · share a secure link'],
              ]}
              onChange={(e: any) => {
                setKind(e.target.value)
                setLink('')
              }}
            />
            <Input
              label={
                kind === 'email' ? 'Their email address' : 'Their phone number (include country code)'
              }
              type={kind === 'email' ? 'email' : 'tel'}
              required
              value={contact}
              disabled={busy}
              onChange={(e: any) => {
                setContact(e.target.value)
                setLink('')
              }}
            />
          </Grid>
          <p className="text-sm muted">
            {kind === 'phone'
              ? 'No SMS is sent. Share the link yourself. The recipient must sign in and request access; you must approve their account before they can join.'
              : 'The recipient must sign in with the matching verified email address. Invitations grant cashier access, not ownership.'}
          </p>
          <Action type="submit" disabled={busy || !contact.trim()}>
            {busy ? 'Please wait…' : 'Create invitation'}
          </Action>
        </form>
        {link && (
          <div className="space-y-3">
            <Input
              label="Private invitation link"
              value={link}
              readOnly
              onFocus={(e: any) => e.target.select()}
            />
            <Action
              disabled={busy}
              onClick={() =>
                run(async () => {
                  await navigator.clipboard.writeText(link)
                  setNotice('Invitation link copied. Share it only with the intended recipient.')
                })
              }
            >
              Copy invitation link
            </Action>
          </div>
        )}
      </Panel>
      <Panel title="Pending invitations">
        <DataTable head={['Recipient', 'Method', 'Status / expiry', 'Actions']}>
          {invitations.map((invite) => (
            <tr key={invite.id}>
              <td className={cell}>
                {invite.contact}
                {invite.claimed_by && (
                  <small className="block muted">
                    Requesting account: {invite.claimant_label || invite.claimed_by}
                  </small>
                )}
              </td>
              <td className={cell}>{invite.kind}</td>
              <td className={cell}>
                {invite.status}
                <small className="block muted">Expires {new Date(invite.expires_at).toLocaleString()}</small>
              </td>
              <td className={cell}>
                <div className="flex flex-wrap gap-2">
                  {invite.status === 'requested' && invite.claimed_by && (
                    <Action
                      disabled={busy}
                      onClick={() => {
                        if (
                          !window.confirm(
                            'Have you confirmed this requesting account belongs to the intended cashier? Approval grants this account access to sell in your business.',
                          )
                        )
                          return
                        void run(async () => {
                          await tenantRequest('approve', business.id, { id: invite.id })
                          await load()
                          setNotice('Cashier access approved.')
                          onChanged()
                        })
                      }}
                    >
                      Approve verified recipient
                    </Action>
                  )}
                  {['pending', 'requested'].includes(invite.status) && (
                    <Action
                      disabled={busy}
                      onClick={() =>
                        run(async () => {
                          await tenantRequest('revoke', business.id, { id: invite.id })
                          await load()
                          setNotice('Invitation revoked.')
                        })
                      }
                    >
                      Revoke
                    </Action>
                  )}
                </div>
              </td>
            </tr>
          ))}
        </DataTable>
        {!invitations.length && <p className="muted">No invitations to display.</p>}
        <p className="text-sm muted">
          Before approving a phone invitation, confirm the requesting account with the recipient through a
          trusted channel.
        </p>
      </Panel>
      <Panel title="Owner CSV exports">
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault()
            void run(async () => {
              if (!from || !to || from > to) throw Error('Choose a valid date range.')
              const data = await tenantRequest('csv', business.id, { kind: csvKind, from, to })
              if (typeof data.csv !== 'string')
                throw Error('The export response was incomplete. Please try again.')
              const url = URL.createObjectURL(new Blob([data.csv], { type: 'text/csv;charset=utf-8' }))
              const a = document.createElement('a')
              a.href = url
              a.download = data.filename || `${csvKind}.csv`
              document.body.appendChild(a)
              a.click()
              a.remove()
              setTimeout(() => URL.revokeObjectURL(url), 1000)
              setNotice('CSV download prepared.')
            })
          }}
        >
          <Grid>
            <Select
              label="Export"
              value={csvKind}
              disabled={busy}
              options={[
                ['sales', 'Sales'],
                ['products', 'Products & stock'],
                ['expenses', 'Expenses'],
                ['ledger', 'Ledger'],
              ]}
              onChange={(e: any) => setCsvKind(e.target.value)}
            />
            <Input
              label="From date"
              type="date"
              required
              value={from}
              disabled={busy}
              onChange={(e: any) => setFrom(e.target.value)}
            />
            <Input
              label="To date"
              type="date"
              required
              min={from}
              value={to}
              disabled={busy}
              onChange={(e: any) => setTo(e.target.value)}
            />
          </Grid>
          <p className="text-sm muted">
            Sales, expenses and ledger use the selected date range. Products and stock are a snapshot as of
            the end date, not movements during the range. Exports contain private business data; store
            downloaded files securely.
          </p>
          <Action type="submit" disabled={busy}>
            Download CSV
          </Action>
        </form>
      </Panel>
    </div>
  )
}

export function Cashier(props: { business: BusinessAccess; userId: string }) {
  return <CashierView key={props.business.id + ':' + props.business.role} {...props} />
}
type Queued = QueuedSale & { error?: string }
function CashierView({ business, userId }: { business: BusinessAccess; userId: string }) {
  const catalogKey = `duka-catalog:${userId}:${business.id}`
  const conn = useIntegrations(business.id)
  const stkApi = useStk(business.id)
  const [mpesaNo, MpesaNo] = useState('')
  const [manualMpesa, ManualMpesa] = useState(false)
  const [last, Last] = useState<Record<string, any> | null>(null)
  // The receipt printer needs a little of the shop's details; the cashier never sees the books.
  const receiptBook = (c: Catalog | null) =>
    ({
      shop: c?.shop?.name || business.name,
      settings: { address: c?.shop?.address, phone: c?.shop?.phone, pin: c?.shop?.pin, receiptFooter: c?.shop?.receiptFooter, receiptWidth: c?.shop?.receiptWidth },
      items: (c?.products || []).map((x) => ({ id: x.id, name: x.name, unit: x.unit })),
      payaccs: [],
    }) as unknown as Book
  function rememberSale(sold: { no: string; mpesaRef?: string }) {
    Last({
      no: sold.no,
      ts: Date.now(),
      pay,
      customer: 'Walk-in',
      mpesaRef: sold.mpesaRef,
      total,
      lines: lines.map((l) => ({ item: l.item, qty: l.qty, price: products.find((x) => x.id === l.item)?.price || 0 })),
    })
  }
  const stkLive = conn.mpesa !== 'off' && !manualMpesa
  const [queue, setQueue] = useState<Queued[]>(() => (typeof window === 'undefined' ? [] : readQueue(userId, business.id)))
  const flushing = useRef(false)
  function saveQueue(q: Queued[]) {
    writeQueue(userId, business.id, q)
    setQueue(q)
  }
  function remember(data: Catalog) {
    try {
      localStorage.setItem(catalogKey, JSON.stringify(data))
    } catch {}
  }
  function remembered(): Catalog | null {
    try {
      return JSON.parse(localStorage.getItem(catalogKey) || 'null')
    } catch {
      return null
    }
  }
  /** Sends queued offline sales in order. Each keeps its request id, so a retry never doubles a sale. */
  async function flush() {
    if (flushing.current || !navigator.onLine) return
    let q = readQueue(userId, business.id) as Queued[]
    if (!q.some((x) => !x.error)) return
    flushing.current = true
    let sent = 0
    try {
      for (const sale of q) {
        if (sale.error) continue
        try {
          await tenantRequest('sale', business.id, {
            lines: sale.lines,
            wh: sale.wh,
            pay: sale.pay,
            requestId: sale.requestId,
          })
          q = q.filter((x) => x.requestId !== sale.requestId)
          sent++
        } catch (e) {
          if (isOffline(e)) break
          q = q.map((x) => (x.requestId === sale.requestId ? { ...x, error: message(e) } : x))
        }
        saveQueue(q)
      }
    } finally {
      flushing.current = false
    }
    if (sent) {
      setNotice(`Back online: ${sent} offline sale(s) sent.`)
      void refresh()
    }
  }
  const flushRef = useRef(flush)
  flushRef.current = flush
  // Keep stock and today's sales fresh while the cashier is idle (never mid-sale).
  const idleRefresh = useRef<() => void>(() => {})
  idleRefresh.current = () => {
    if (!lines.length && !busy && !loading && navigator.onLine && document.visibilityState === 'visible') void refresh()
  }
  useEffect(() => {
    const t = setInterval(() => idleRefresh.current(), 20000)
    return () => clearInterval(t)
  }, [])
  useEffect(() => {
    const up = () => void flushRef.current()
    window.addEventListener('online', up)
    const timer = setInterval(up, 30000)
    up()
    return () => {
      window.removeEventListener('online', up)
      clearInterval(timer)
    }
  }, [])
  const [catalog, setCatalog] = useState<Catalog | null>(null),
    [wh, setWh] = useState(''),
    [query, setQuery] = useState(''),
    [lines, setLines] = useState<{ item: string; qty: number }[]>([]),
    [pay, setPay] = useState<'cash' | 'mpesa'>('cash'),
    [busy, setBusy] = useState(false),
    [loading, setLoading] = useState(true),
    [error, setError] = useState(''),
    [notice, setNotice] = useState('')
  const requestId = useRef<string | null>(null),
    saving = useRef(false),
    epoch = useRef(0)
  useEffect(() => {
    const version = ++epoch.current
    setCatalog(null)
    setLines([])
    setWh('')
    setQuery('')
    setPay('cash')
    setError('')
    setNotice('')
    requestId.current = null
    setLoading(true)
    tenantRequest('cashier', business.id)
      .then((data) => {
        if (epoch.current === version) {
          remember(data)
          setCatalog(data)
          setWh(data.locations?.[0]?.id || '')
          if (data.rules?.pay?.length && !data.rules.pay.includes('cash')) setPay(data.rules.pay[0])
        }
      })
      .catch((e) => {
        if (epoch.current !== version) return
        const saved = isOffline(e) ? remembered() : null
        if (saved) {
          setCatalog(saved)
          setWh(saved.locations?.[0]?.id || '')
          setNotice('You are offline. You can keep selling; sales are kept on this device and sent when you are back online.')
        } else setError(message(e))
      })
      .finally(() => {
        if (epoch.current === version) setLoading(false)
      })
    return () => {
      epoch.current++
    }
  }, [business.id])
  async function refresh(location = wh) {
    const version = ++epoch.current
    setLoading(true)
    setError('')
    try {
      const data = await tenantRequest('cashier', business.id, location ? { wh: location } : {})
      if (epoch.current === version) {
        remember(data)
        setCatalog(data)
        setWh(location || data.locations?.[0]?.id || '')
      }
    } catch (e) {
      if (epoch.current === version) {
        if (isOffline(e) && catalog) setNotice('You are offline. Stock shown is from your last connection.')
        else {
          setCatalog(null)
          setError(message(e))
        }
      }
    } finally {
      if (epoch.current === version) setLoading(false)
    }
  }
  function edit(next: { item: string; qty: number }[]) {
    setLines(next)
    requestId.current = null
    setNotice('')
  }
  function add(product: Product) {
    const found = lines.find((l) => l.item === product.id)
    edit(
      found
        ? lines.map((l) => (l.item === product.id ? { ...l, qty: l.qty + 1 } : l))
        : [...lines, { item: product.id, qty: 1 }],
    )
  }
  const queuedQty: Record<string, number> = {}
  for (const sale of queue) if (!sale.error && sale.wh === wh) for (const l of sale.lines) queuedQty[l.item] = (queuedQty[l.item] || 0) + l.qty
  const products = (catalog?.products || []).map((p) => (queuedQty[p.id] ? { ...p, stock: p.stock - queuedQty[p.id] } : p)),
    total = lines.reduce((sum, l) => sum + l.qty * (products.find((p) => p.id === l.item)?.price || 0), 0),
    disabled = busy || loading
  async function submit() {
    if (saving.current || disabled) return
    saving.current = true
    setBusy(true)
    setError('')
    setNotice('')
    try {
      if (!wh) throw Error('Choose a stock location.')
      if (!lines.length || lines.some((l) => !Number.isFinite(l.qty) || l.qty <= 0))
        throw Error('Enter a positive quantity for each product.')
      if (lines.some((l) => !products.some((p) => p.id === l.item)))
        throw Error('A cart product is no longer available. Refresh the catalog.')
      requestId.current ||= crypto.randomUUID()
      const rules = catalog?.rules
      if (rules?.max && total > rules.max) throw Error(`Sales above ${money(rules.max)} need the owner. Ask them to ring this one up.`)
      for (const l of lines) {
        const p = products.find((x) => x.id === l.item)
        if (p && l.qty > p.stock) throw Error(`Only ${p.stock} ${p.unit} of ${p.name} left.`)
      }
      const queueSale = () => {
        saveQueue([...readQueue(userId, business.id), { requestId: requestId.current!, lines, wh, pay, at: Date.now(), total }])
        setLines([])
        requestId.current = null
        setNotice('No internet: sale saved on this device. It will be sent automatically when you are back online.')
      }
      if (pay === 'mpesa' && stkLive) {
        if (!navigator.onLine) throw Error('M-Pesa requests need internet. Record the payment without a request, or take cash.')
        if (!mpesaNo.trim()) throw Error('Enter the customer’s M-Pesa number.')
        const r = await stkApi.start(mpesaNo, Math.ceil(total), business.name.slice(0, 12))
        if (!r || r.status !== 'paid')
          throw Error(
            r?.status === 'cancelled'
              ? 'The customer cancelled the M-Pesa request.'
              : r?.status === 'timeout'
                ? 'No answer from the customer yet. Send again, or record the payment another way.'
                : r?.desc || 'The M-Pesa request failed.',
          )
        const saved = await tenantRequest('sale', business.id, { lines, wh, pay, requestId: requestId.current, mpesaRequest: r.id })
        rememberSale({ no: saved.no, mpesaRef: r.receipt })
        setLines([])
        requestId.current = null
        MpesaNo('')
        stkApi.clear()
        setNotice(`Sale saved. M-Pesa ${r.receipt || 'payment'} received.`)
        await refresh()
      } else if (!navigator.onLine) queueSale()
      else
        try {
          const saved = await tenantRequest('sale', business.id, { lines, wh, pay, requestId: requestId.current })
          rememberSale({ no: saved.no })
          setLines([])
          requestId.current = null
          setNotice('Sale saved.')
          await refresh()
        } catch (e) {
          if (!isOffline(e)) throw e
          queueSale()
        }
    } catch (e) {
      setError(message(e))
    } finally {
      saving.current = false
      setBusy(false)
    }
  }
  return (
    <div className="space-y-6">
      <div className="notice">
        <p>
          Cashier workspace · {business.name}. Selling prices are set by your business. Only your own sales
          today are shown.
        </p>
      </div>
      {error && (
        <p className="notice error" role="alert">
          {error}
        </p>
      )}
      {notice && (
        <p className="notice" role="status">
          {notice}
        </p>
      )}
      <div className="grid gap-6 xl:grid-cols-2">
        <Panel title="Products & stock">
          <Grid>
            <Input
              label="Search products"
              type="search"
              value={query}
              onChange={(e: any) => setQuery(e.target.value)}
            />
            <Select
              label="Stock location"
              value={wh}
              disabled={disabled}
              options={(catalog?.locations || []).map((l) => [l.id, l.name])}
              onChange={(e: any) => {
                requestId.current = null
                void refresh(e.target.value)
              }}
            />
          </Grid>
          <Action disabled={disabled} onClick={() => refresh()}>
            Refresh stock & my sales
          </Action>
          {loading && <p role="status">Loading your cashier workspace…</p>}
          <div className="grid grid-cols-2 gap-3">
            {products
              .filter((p) => p.name.toLowerCase().includes(query.toLowerCase()))
              .map((product) => (
                <button
                  type="button"
                  key={product.id}
                  disabled={disabled || product.stock <= 0}
                  onClick={() => add(product)}
                  className="rounded-xl border border-[var(--line)] p-4 text-left hover:bg-[var(--soft)] disabled:opacity-50"
                >
                  <strong className="block">{product.name}</strong>
                  <span className="block">{money(product.price)}</span>
                  <small className="muted">
                    {product.stock} {product.unit} in stock
                  </small>
                </button>
              ))}
          </div>
          {!loading && !products.length && (
            <p className="muted">No products available. Refresh or ask your owner to check stock.</p>
          )}
        </Panel>
        <Panel title="Current sale">
          {lines.map((line) => {
            const product = products.find((p) => p.id === line.item)
            return (
              <div key={line.item} className="space-y-3 rounded-lg border p-3">
                <strong>{product?.name || 'Product unavailable'}</strong>
                <p>
                  {product ? money(product.price) : 'Refresh catalog'} per {product?.unit || 'unit'}
                </p>
                <div className="flex items-end gap-3">
                  <Input
                    label={`Quantity · ${product?.name || 'product'}`}
                    type="number"
                    min="0.001"
                    step="any"
                    value={line.qty}
                    disabled={disabled}
                    onChange={(e: any) =>
                      edit(
                        lines.map((l) => (l.item === line.item ? { ...l, qty: Number(e.target.value) } : l)),
                      )
                    }
                  />
                  <Action disabled={disabled} onClick={() => edit(lines.filter((l) => l.item !== line.item))}>
                    Remove
                  </Action>
                </div>
              </div>
            )
          })}
          {!lines.length && <p className="muted">Choose a product to start a sale.</p>}
          <Select
            label="Payment recorded"
            value={pay}
            disabled={disabled}
            options={(
              [
                ['cash', 'Cash'],
                ['mpesa', 'M-Pesa'],
              ] as [string, string][]
            ).filter(([id]) => !catalog?.rules?.pay || catalog.rules.pay.includes(id))}
            onChange={(e: any) => {
              setPay(e.target.value)
              requestId.current = null
            }}
          />
          {pay === 'mpesa' && conn.mpesa !== 'off' && (
            <>
              {stkLive && (
                <Input
                  label="Customer’s M-Pesa number"
                  type="tel"
                  inputMode="tel"
                  placeholder="07XX XXX XXX"
                  value={mpesaNo}
                  onChange={(e: any) => MpesaNo(e.target.value)}
                />
              )}
              <button type="button" className="link-btn" onClick={() => ManualMpesa(!manualMpesa)}>
                {manualMpesa ? 'Send a payment request to the customer’s phone instead' : 'Customer already paid? Record without a request'}
              </button>
            </>
          )}
          {stkApi.stk && (
            <StkBox stk={stkApi.stk} sandbox={conn.mpesa === 'sandbox'} onRetry={() => void submit()} onClose={() => stkApi.clear()} />
          )}
          <div className="flex justify-between border-t pt-4 text-xl font-semibold">
            <span>Total</span>
            <span>{money(total)}</span>
          </div>
          {!!catalog?.rules?.max && total > catalog.rules.max && (
            <p role="alert" className="notice error">
              Sales above {money(catalog.rules.max)} need the owner. Ask them to ring this one up.
            </p>
          )}
          <p className="text-sm muted">
            The server checks prices and stock when saving. M-Pesa is a payment record, not a processed
            transfer.
          </p>
          <Action disabled={disabled || !catalog || !lines.length || !wh} onClick={submit}>
            {busy ? (stkApi.stk ? 'Waiting for M-Pesa…' : 'Saving sale…') : pay === 'mpesa' && stkLive ? 'Send M-Pesa request' : 'Complete sale'}
          </Action>
          {error && lines.length > 0 && (
            <p className="text-sm muted">
              Your cart has been kept. Retry without changing it to safely reuse the same sale request.
            </p>
          )}
        </Panel>
      </div>
      {last && (
        <Panel title={`Last sale · ${last.no}`}>
          <div className="flex flex-wrap items-center gap-3">
            <strong>{money(last.total)}</strong>
            <Action
              onClick={() => {
                try {
                  printReceipt(receiptBook(catalog), last)
                } catch (e) {
                  setError(message(e))
                }
              }}
            >
              Print receipt
            </Action>
            <Action onClick={() => Last(null)}>Close</Action>
          </div>
          <div className="cashier-sms">
            <SmsReceipt business={business.id} sale={last} shop={catalog?.shop?.name || business.name} />
          </div>
        </Panel>
      )}
      {queue.length > 0 && (
        <Panel title={`Waiting to send · ${queue.length}`}>
          <p className="text-sm muted">
            These sales were made without internet. They are sent automatically when the connection returns.
          </p>
          <DataTable head={['Time', 'Payment', 'Total', 'Status', '']}>
            {queue.map((sale) => (
              <tr key={sale.requestId}>
                <td className={cell}>{new Date(sale.at).toLocaleTimeString('en-KE', { hour: '2-digit', minute: '2-digit' })}</td>
                <td className={cell}>{sale.pay === 'mpesa' ? 'M-Pesa' : 'Cash'}</td>
                <td className={cell}>{money(sale.total)}</td>
                <td className={cell + (sale.error ? ' text-[var(--danger)]' : '')}>{sale.error || 'Waiting'}</td>
                <td className={cell}>
                  {sale.error && (
                    <span className="flex gap-2">
                      <Action
                        onClick={() => {
                          saveQueue(queue.map((x) => (x.requestId === sale.requestId ? { ...x, error: undefined } : x)))
                          setTimeout(() => void flushRef.current(), 0)
                        }}
                      >
                        Retry
                      </Action>
                      <Action
                        onClick={() => {
                          if (window.confirm('Remove this sale? It was not recorded in the books.'))
                            saveQueue(queue.filter((x) => x.requestId !== sale.requestId))
                        }}
                      >
                        Remove
                      </Action>
                    </span>
                  )}
                </td>
              </tr>
            ))}
          </DataTable>
        </Panel>
      )}
      <Panel title={`My sales today${catalog?.day ? ' · ' + catalog.day : ''}`}>
        <DataTable head={['Reference', 'Date', 'Total']}>
          {(catalog?.sales || []).map((sale) => (
            <tr key={sale.id}>
              <td className={cell}>{sale.no}</td>
              <td className={cell}>{sale.date}</td>
              <td className={cell}>{money(sale.total)}</td>
            </tr>
          ))}
        </DataTable>
        {!loading && !catalog?.sales.length && (
          <p className="muted">No sales to display for your account today.</p>
        )}
      </Panel>
    </div>
  )
}

export function InviteAccept({ token, onAccepted }: { token: string; onAccepted: () => void }) {
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [status, setStatus] = useState('')
  const working = useRef(false)
  useEffect(() => {
    setError('')
    setStatus('')
  }, [token])
  return (
    <Panel title="Join a business">
      <p>
        Accept an invitation using your signed-in account. Email invitations require the intended verified
        email. For a phone invitation, the owner must confirm your identity and approve your access.
      </p>
      {error && (
        <p className="notice error" role="alert">
          {error}
        </p>
      )}
      {status && (
        <p className="notice" role="status">
          {status}
        </p>
      )}
      <Action
        disabled={busy || !token}
        onClick={async () => {
          if (working.current) return
          working.current = true
          setBusy(true)
          setError('')
          try {
            const data = await tenantRequest('accept', undefined, { token })
            if (data.status === 'requested' || data.requested || data.pendingApproval) {
              setStatus(
                'Access requested. Ask the business owner to verify your account and approve this invitation. You do not have business access yet.',
              )
            } else if (data.status === 'accepted' || data.accepted) {
              setStatus('Invitation accepted. Your business access is ready.')
              onAccepted()
            } else {
              setStatus('Invitation processed. Refresh your businesses to check access.')
            }
          } catch (e) {
            setError(message(e))
          } finally {
            working.current = false
            setBusy(false)
          }
        }}
      >
        {busy ? 'Checking invitation…' : 'Accept invitation / request access'}
      </Action>
      {!token && (
        <p role="alert">This invitation link is incomplete. Ask the business owner for a new link.</p>
      )}
    </Panel>
  )
}
