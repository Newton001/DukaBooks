'use client'
import { useEffect, useRef, useState } from 'react'
import { getSupabaseBrowserClient } from '@/lib/supabase/client'
import type { BusinessAccess } from '@/lib/duka/tenant-client'
import { Action, Panel, Grid, Select, DataTable } from './operations'
type Plan = {
  id: string
  name: string
  monthly_amount: number
  yearly_amount: number
  max_users: number
  max_products: number | null
  max_monthly_sales: number | null
  features: Record<string, boolean>
}
type Payment = {
  id: string
  reference: string
  plan_id: string
  channel: string
  amount: number
  status: string
  created_at: string
  paid_at: string | null
}
type Snapshot = {
  plans: Plan[]
  subscription: {
    plan_id: string
    status: string
    billing_period: string
    current_period_end: string
    payment_channel: string | null
    cancel_at_period_end: boolean
  }
  payments: Payment[]
  configured: boolean
  entitlements: Record<string, unknown>
}
const money = (minor: number) =>
  new Intl.NumberFormat('en-KE', { style: 'currency', currency: 'KES', maximumFractionDigits: 0 }).format(
    minor / 100,
  )
const date = (s: string) =>
  new Date(s).toLocaleDateString('en-KE', { year: 'numeric', month: 'short', day: 'numeric' })
export function Billing({ business }: { business: BusinessAccess }) {
  const [data, setData] = useState<Snapshot | null>(null),
    [period, setPeriod] = useState('monthly'),
    [channel, setChannel] = useState('mpesa'),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [notice, setNotice] = useState('')
  const lock = useRef(false),
    scope = useRef(business.id)
  scope.current = business.id
  async function request(action: string, body: Record<string, unknown> = {}) {
    const { data: s } = await getSupabaseBrowserClient().auth.getSession()
    if (!s.session) throw Error('Sign in again to continue.')
    const r = await fetch('/api/billing', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${s.session.access_token}` },
      body: JSON.stringify({ action, business: business.id, ...body }),
      cache: 'no-store',
    })
    const v = await r.json()
    if (!r.ok) throw Error(v.error || 'Could not load billing.')
    return v
  }
  async function refresh() {
    const id = business.id
    setError('')
    setBusy(true)
    try {
      const v = await request('status')
      if (scope.current === id) setData(v)
    } catch (e) {
      if (scope.current === id) {
        setData(null)
        setError(e instanceof Error ? e.message : 'Billing is unavailable.')
      }
    } finally {
      if (scope.current === id) setBusy(false)
    }
  }
  useEffect(() => {
    setData(null)
    setNotice('')
    if (business.role === 'owner') void refresh()
  }, [business.id, business.role])
  async function run(action: string, body: Record<string, unknown> = {}) {
    if (lock.current) return
    lock.current = true
    setBusy(true)
    setError('')
    setNotice('')
    const id = business.id
    try {
      const r = await request(action, body)
      if (scope.current !== id) return
      if (r.authorization_url) {
        setNotice(
          'Checkout opened. Returning here does not activate your plan; wait for Paystack confirmation, then refresh.',
        )
        window.location.assign(r.authorization_url)
      } else {
        setNotice(r.notice || 'Request received.')
        await refresh()
      }
    } catch (e) {
      if (scope.current === id) setError(e instanceof Error ? e.message : 'Please try again.')
    } finally {
      lock.current = false
      if (scope.current === id) setBusy(false)
    }
  }
  if (business.role !== 'owner') return null
  const s = data?.subscription,
    days = s ? Math.max(0, Math.ceil((Date.parse(s.current_period_end) - Date.now()) / 86400000)) : 0
  const effective =
    s && (s.status === 'trialing' || s.status === 'active' || s.status === 'past_due') && days > 0
      ? s.plan_id
      : 'free'
  return (
    <div className="space-y-6">
      <Panel title="Subscription & billing">
        <div className="flex flex-wrap justify-between gap-4">
          <div>
            <p className="eyebrow">PAYSTACK · TEST MODE</p>
            <h3 className="text-xl font-semibold">A plan for your next chapter</h3>
            <p className="muted">
              Only verified payment confirmation activates paid access. Test payments are not live charges.
            </p>
          </div>
          <Action disabled={busy} onClick={refresh}>
            {busy ? 'Loading…' : 'Refresh billing'}
          </Action>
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
        {!data && !error && <p role="status">Opening your private billing details…</p>}
        {s && (
          <>
            <div className="grid gap-4 md:grid-cols-3">
              <div>
                <p className="muted">Current plan</p>
                <strong className="text-xl">
                  {data?.plans.find((p) => p.id === effective)?.name || effective}
                </strong>
                <p>
                  {s.status === 'trialing' && days > 0
                    ? `${days} trial days left`
                    : s.status.replace('_', ' ')}
                </p>
              </div>
              <div>
                <p className="muted">{s.status === 'trialing' ? 'Trial ends' : 'Current period ends'}</p>
                <strong>{date(s.current_period_end)}</strong>
                <p>
                  {s.cancel_at_period_end
                    ? 'Renewal stopped · Free at expiry'
                    : s.payment_channel === 'card'
                      ? 'Card automatic renewal'
                      : s.payment_channel === 'mobile_money'
                        ? 'M-Pesa · manual renewal'
                        : 'Free after trial unless paid'}
                </p>
              </div>
              <div>
                <p className="muted">Your data stays yours</p>
                <p>
                  Non-payment never deletes your books. Your basic backup/recovery download remains available
                  on every plan.
                </p>
              </div>
            </div>
            {s.payment_channel === 'mobile_money' && days <= 3 && days > 0 && (
              <p className="notice" role="status">
                Your M-Pesa access ends in {days} {days === 1 ? 'day' : 'days'}. M-Pesa does not auto-renew.
                Make a new payment to continue paid features.
              </p>
            )}
            {!data?.configured && (
              <p className="notice" role="status">
                Test checkout is unavailable until this environment has its Paystack test keys and HTTPS
                webhook URL configured. No payment has been taken.
              </p>
            )}
            <p className="muted">
              To return to Free, stop card renewal below. Trials and M-Pesa periods end automatically. Paid
              plan changes are available at period end to avoid overlapping subscriptions.
            </p>
            <Action
              disabled={busy || !data?.configured}
              onClick={() => {
                if (
                  confirm(
                    'Stop automatic renewal? Your current paid period and financial records will be kept.',
                  )
                )
                  void run('cancel')
              }}
            >
              Stop renewal / downgrade to Free at expiry
            </Action>
          </>
        )}
      </Panel>
      {data && (
        <>
          <Panel title="Choose your plan">
            <Grid>
              <Select
                label="Billing period"
                value={period}
                onChange={(e: any) => setPeriod(e.target.value)}
                options={[
                  ['monthly', 'Monthly'],
                  ['yearly', 'Yearly'],
                ]}
              />
              <Select
                label="Payment method"
                value={channel}
                onChange={(e: any) => setChannel(e.target.value)}
                options={[
                  ['mpesa', 'M-Pesa · one-off payment'],
                  ['card', 'Card · automatic renewal'],
                ]}
              />
            </Grid>
            <Grid>
              {data.plans.map((p) => (
                <div key={p.id} className="card border rounded-xl p-5 space-y-3">
                  <h3 className="text-xl font-semibold">
                    {p.name}
                    {effective === p.id ? ' · Current' : ''}
                  </h3>
                  <p>
                    <strong className="text-2xl">
                      {money(period === 'yearly' ? p.yearly_amount : p.monthly_amount)}
                    </strong>{' '}
                    / {period === 'yearly' ? 'year' : 'month'}
                  </p>
                  <ul className="space-y-1">
                    <li>
                      Up to {p.max_users} {p.max_users === 1 ? 'user' : 'users'}
                    </li>
                    <li>{p.max_products ?? 'Unlimited'} products</li>
                    <li>{p.max_monthly_sales ?? 'Unlimited'} sales per month</li>
                    {Object.entries(p.features || {})
                      .filter(([, v]) => v === true)
                      .map(([k]) => (
                        <li key={k}>{k.replaceAll('_', ' ')}</li>
                      ))}
                  </ul>
                  {p.id === 'free' ? (
                    <p className="muted">
                      Free after your trial or paid period ends. Basic recovery download included.
                    </p>
                  ) : (
                    <Action
                      disabled={busy || !data.configured}
                      onClick={() => void run('checkout', { plan: p.id, period, channel })}
                    >
                      {effective === p.id ? 'Renew / choose payment' : 'Choose ' + p.name}
                    </Action>
                  )}
                </div>
              ))}
            </Grid>
            <p className="muted">
              M-Pesa is a one-off payment and requires manual renewal. Card checkout creates a recurring
              Paystack subscription. A redirect or pending payment never changes access.
            </p>
          </Panel>
          <Panel title="Payment history">
            <DataTable head={['Date', 'Plan', 'Method', 'Amount', 'Status', 'Reference']}>
              {data.payments.map((p) => (
                <tr key={p.id}>
                  {[
                    date(p.paid_at || p.created_at),
                    p.plan_id,
                    p.channel,
                    money(p.amount),
                    p.status,
                    p.reference,
                  ].map((v, i) => (
                    <td className="border-b p-3" key={i}>
                      {v}
                    </td>
                  ))}
                </tr>
              ))}
            </DataTable>
            {!data.payments.length && (
              <p className="muted">No payments yet. Your trial does not require a payment.</p>
            )}
            {data.payments.some((p) => p.status === 'pending') && (
              <p className="notice">
                A pending checkout is not proof of payment. Refresh after completing checkout; your plan
                changes only after a verified webhook.
              </p>
            )}
          </Panel>
        </>
      )}
    </div>
  )
}
export default Billing
