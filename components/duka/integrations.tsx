'use client'

import { useEffect, useRef, useState } from 'react'
import { LoaderCircle, MessageSquareText, Smartphone } from 'lucide-react'
import type { ModuleProps, RecordData } from '@/lib/duka/types'
import { fmt, fmt2, todayStr } from '@/lib/duka/engine'
import { tenantRequest } from '@/lib/duka/tenant-client'
import { Action, DataTable, Grid, Input, Panel, Select } from './operations'

const td = 'border-b p-3 tabular-nums'
type Conn = { mpesa: 'off' | 'sandbox' | 'live'; sms: 'off' | 'sandbox' | 'live' }
const known: Record<string, Conn> = {}

/** Which integrations the server has keys for (asked once per business). */
export function useIntegrations(business?: string): Conn {
  const [c, C] = useState<Conn>(() => (business && known[business]) || { mpesa: 'off', sms: 'off' })
  useEffect(() => {
    if (!business || known[business]) return
    tenantRequest('integrations', business)
      .then((v) => {
        known[business] = v
        C(v)
      })
      .catch(() => undefined)
  }, [business])
  return c
}

export type Stk = { id: string; phone: string; amount: number; status: 'sending' | 'pending' | 'paid' | 'failed' | 'cancelled' | 'timeout'; receipt?: string; desc?: string }

/** Sends an STK push and polls until the customer pays, cancels, or two minutes pass. */
export function useStk(business?: string) {
  const [stk, S] = useState<Stk | null>(null)
  const run = useRef(0)
  useEffect(() => () => void run.current++, [])
  async function start(phone: string, amount: number, reference: string) {
    if (!business) throw Error('Choose a business.')
    const me = ++run.current
    S({ id: '', phone, amount, status: 'sending' })
    let r: any
    try {
      r = await tenantRequest('mpesa-stk', business, { phone, amount, reference })
    } catch (e) {
      if (run.current === me) S({ id: '', phone, amount, status: 'failed', desc: e instanceof Error ? e.message : 'Request failed' })
      return null
    }
    let cur: Stk = { id: r.id, phone, amount: r.amount, status: 'pending' }
    S(cur)
    const until = Date.now() + 120_000
    while (run.current === me && Date.now() < until) {
      await new Promise((ok) => setTimeout(ok, 3000))
      if (run.current !== me) return null
      try {
        const v = await tenantRequest('mpesa-status', business, { id: r.id })
        cur = { ...cur, status: v.status, receipt: v.receipt || undefined, desc: v.desc || undefined }
        S(cur)
        if (v.status !== 'pending') return cur
      } catch {}
    }
    if (run.current === me) {
      cur = { ...cur, status: 'timeout' }
      S(cur)
    }
    return cur
  }
  return {
    stk,
    start,
    clear: () => {
      run.current++
      S(null)
    },
  }
}

export function StkBox({ stk, sandbox, onRetry, onClose }: { stk: Stk; sandbox: boolean; onRetry: () => void; onClose: () => void }) {
  const waiting = stk.status === 'sending' || stk.status === 'pending'
  return (
    <div className={'stk-box ' + stk.status} role="status" aria-live="polite">
      <div className="flex items-center gap-3">
        {waiting ? <LoaderCircle className="spin" size={26} aria-hidden /> : <Smartphone size={26} aria-hidden />}
        <div>
          <strong className="block">
            {stk.status === 'sending'
              ? 'Sending M-Pesa request…'
              : stk.status === 'pending'
                ? 'Waiting for the customer to enter their M-Pesa PIN'
                : stk.status === 'paid'
                  ? `Paid · ${stk.receipt || 'confirmed'}`
                  : stk.status === 'cancelled'
                    ? 'The customer cancelled the request'
                    : stk.status === 'timeout'
                      ? 'No answer from the customer yet'
                      : 'M-Pesa request failed'}
          </strong>
          <small className="muted">
            {fmt2(stk.amount)} · {stk.phone}
            {stk.desc && stk.status !== 'paid' ? ' · ' + stk.desc : ''}
            {sandbox ? ' · sandbox: no real money moves' : ''}
          </small>
        </div>
      </div>
      {!waiting && stk.status !== 'paid' && (
        <div className="flex flex-wrap gap-2">
          <Action onClick={onRetry}>Send again</Action>
          <Action onClick={onClose}>Close</Action>
        </div>
      )}
      {waiting && (
        <button type="button" className="link-btn" onClick={onClose}>
          Stop waiting
        </button>
      )}
    </div>
  )
}

/** SMS a receipt from the done screen. */
export function SmsReceipt({ business, sale, shop, defaultPhone }: { business?: string; sale: RecordData; shop: string; defaultPhone?: string }) {
  const conn = useIntegrations(business)
  const [phone, P] = useState(defaultPhone || '')
  const [msg, M] = useState('')
  const [busy, B] = useState(false)
  if (conn.sms === 'off' || !business) return null
  const text = `${shop}: receipt ${sale.no}, ${fmt2(sale.total)}${sale.mpesaRef ? ', M-Pesa ' + sale.mpesaRef : ''}, ${new Date(sale.ts).toLocaleDateString('en-KE')}. Asante kwa kununua!`
  return (
    <div className="sms-receipt">
      <input type="tel" inputMode="tel" placeholder="07XX XXX XXX" aria-label="Customer phone for SMS receipt" value={phone} onChange={(e) => P(e.target.value)} />
      <button
        type="button"
        disabled={busy || !phone.trim()}
        onClick={async () => {
          B(true)
          M('')
          try {
            const r = await tenantRequest('sms', business, { to: [phone], message: text, kind: 'receipt' })
            M(r.sent ? (r.sandbox ? 'Sent to the SMS simulator' : 'Receipt sent by SMS') : 'Not delivered: ' + (r.failed?.[0] || 'unknown'))
          } catch (e) {
            M(e instanceof Error ? e.message : 'SMS failed')
          } finally {
            B(false)
          }
        }}
      >
        <MessageSquareText size={20} aria-hidden /> SMS receipt
      </button>
      {msg && <small className="block">{msg}</small>}
    </div>
  )
}

/** Settings: connection status, daily summary SMS and recent sends. */
export function IntegrationSettings(p: ModuleProps) {
  const conn = useIntegrations(p.businessId)
  const s = p.book.settings
  const [phones, Ph] = useState(String(s.summaryPhones || ''))
  const [on, On] = useState(!!s.dailySummary)
  const [lang, Lang] = useState(String(s.summaryLang || 'en'))
  const [note, N] = useState('')
  const [error, E] = useState('')
  const [log, Log] = useState<RecordData[] | null>(null)
  const label = (v: string) => (v === 'live' ? 'Connected (live)' : v === 'sandbox' ? 'Connected (sandbox, test only)' : 'Not connected')
  async function save() {
    E('')
    const list = phones.split(/[,;\s]+/).filter(Boolean)
    if (on && !list.length) return E('Add at least one phone number for the daily summary.')
    if (list.some((n) => !/^(\+?254|0)?[17]\d{8}$/.test(n.replace(/[\s-]/g, '')))) return E('Use Kenyan numbers like 0712 345 678.')
    await p.mutate((b) => {
      b.settings.summaryPhones = list.join(', ')
      b.settings.dailySummary = on
      b.settings.summaryLang = lang
    }, 'SMS settings saved')
  }
  return (
    <Panel title="M-Pesa & SMS">
      <DataTable head={['Service', 'Status']}>
        <tr>
          <td className={td}>M-Pesa payment requests (STK push)</td>
          <td className={td}>{label(conn.mpesa)}</td>
        </tr>
        <tr>
          <td className={td}>SMS (Africa’s Talking)</td>
          <td className={td}>{label(conn.sms)}</td>
        </tr>
      </DataTable>
      {conn.sms === 'sandbox' && (
        <p className="text-sm muted">Sandbox SMS only appear in the simulator at simulator.africastalking.com, not on real phones.</p>
      )}
      <h3 className="font-semibold">Daily summary by SMS</h3>
      <p className="text-sm muted">Every evening at 8 pm: today’s sales by cash, M-Pesa and credit, expenses, gross profit, what customers owe and low stock.</p>
      <Grid>
        <Input label="Send to (phone numbers, comma separated)" value={phones} placeholder="0712 345 678" onChange={(e: any) => Ph(e.target.value)} />
        <Select label="Language" value={lang} options={[['en', 'English'], ['sw', 'Kiswahili']]} onChange={(e: any) => Lang(e.target.value)} />
      </Grid>
      <label className="flex items-center gap-2">
        <input type="checkbox" checked={on} onChange={(e) => On(e.target.checked)} /> Send the summary every evening
      </label>
      {error && (
        <p role="alert" className="notice error">
          {error}
        </p>
      )}
      {note && <p className="notice">{note}</p>}
      <div className="flex flex-wrap gap-2">
        <Action disabled={p.busy} onClick={() => void save().catch((e) => E(e instanceof Error ? e.message : 'Could not save.'))}>
          Save SMS settings
        </Action>
        <Action
          disabled={p.busy || conn.sms === 'off' || !String(s.summaryPhones || '').trim()}
          onClick={async () => {
            E('')
            N('')
            try {
              const r = await tenantRequest('sms-summary', p.businessId, { date: todayStr() })
              N(r.sent ? `Today’s summary sent${r.sandbox ? ' to the simulator' : ''}.` : 'Not delivered: ' + (r.failed?.[0] || ''))
            } catch (e) {
              E(e instanceof Error ? e.message : 'Could not send.')
            }
          }}
        >
          Send today’s summary now
        </Action>
        <Action
          onClick={async () => {
            try {
              Log((await tenantRequest('sms-log', p.businessId)).log)
            } catch (e) {
              E(e instanceof Error ? e.message : 'Could not load.')
            }
          }}
        >
          Show sent SMS
        </Action>
      </div>
      {log && (
        <DataTable head={['When', 'Type', 'To', 'Status']}>
          {log.map((l, i) => (
            <tr key={i}>
              <td className={td}>{new Date(l.created_at).toLocaleString('en-KE')}</td>
              <td className={td}>{l.kind}</td>
              <td className={td}>{l.recipient}</td>
              <td className={td}>{l.status}</td>
            </tr>
          ))}
        </DataTable>
      )}
    </Panel>
  )
}

/** Banking: every payment request, and paid ones not matched to a sale. */
export function MpesaRequests(p: ModuleProps) {
  const conn = useIntegrations(p.businessId)
  const [rows, R] = useState<RecordData[] | null>(null)
  const [error, E] = useState('')
  async function load() {
    E('')
    try {
      R((await tenantRequest('mpesa-list', p.businessId)).requests)
    } catch (e) {
      E(e instanceof Error ? e.message : 'Could not load.')
    }
  }
  useEffect(() => {
    if (p.businessId) void load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.businessId])
  const unmatched = (rows || []).filter((r) => r.status === 'paid' && !r.sale_no)
  return (
    <Panel title="M-Pesa payment requests">
      <p className="text-sm muted">
        {conn.mpesa === 'off'
          ? 'M-Pesa is not connected.'
          : `Requests sent from the till${conn.mpesa === 'sandbox' ? ' (sandbox: test payments only)' : ''}. A paid request not linked to a sale means money arrived but the sale was not finished; record it as a sale or customer payment.`}
      </p>
      {error && (
        <p role="alert" className="notice error">
          {error}
        </p>
      )}
      {unmatched.length > 0 && (
        <p className="notice">
          {unmatched.length} paid request(s) not linked to a sale · {fmt(unmatched.reduce((s, r) => s + Number(r.amount), 0))}
        </p>
      )}
      <Action onClick={load}>Refresh</Action>
      {rows && (
        <DataTable head={['When', 'Phone', 'Amount', 'Status', 'M-Pesa code', 'Sale']}>
          {rows.map((r) => (
            <tr key={r.id}>
              <td className={td}>{new Date(r.created_at).toLocaleString('en-KE')}</td>
              <td className={td}>{r.phone}</td>
              <td className={td}>{fmt(Number(r.amount))}</td>
              <td className={td}>
                <span className={'badge ' + (r.status === 'paid' ? 'paid' : r.status === 'pending' ? 'pending' : '')}>{r.status}</span>
                {r.result_desc && r.status !== 'paid' && <small className="block muted">{r.result_desc}</small>}
              </td>
              <td className={td}>{r.receipt || '—'}</td>
              <td className={td + (r.status === 'paid' && !r.sale_no ? ' text-[var(--danger)] font-semibold' : '')}>
                {r.sale_no || (r.status === 'paid' ? 'Not linked' : '—')}
              </td>
            </tr>
          ))}
        </DataTable>
      )}
    </Panel>
  )
}
