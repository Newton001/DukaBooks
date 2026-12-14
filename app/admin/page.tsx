import { notFound } from 'next/navigation'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { billingAdmin } from '@/lib/duka/paystack'

export const dynamic = 'force-dynamic'
export const metadata = { title: 'Platform administration | Duka Books', robots: { index: false, follow: false } }

/* Platform administration: who uses Duka Books, on which plan, and the money coming in.
   Only users listed in public.platform_admins can open it; everyone else gets a 404.
   It reads summary data only and never opens a business's books. */

const kes = (cents: number) => 'KES ' + Math.round(cents / 100).toLocaleString('en-KE')
const td = 'border-b border-[var(--line)] p-2 text-sm'

export default async function AdminPage() {
  let allowed = false
  try {
    const client = await createSupabaseServerClient()
    const { data, error } = await client.auth.getUser()
    if (!error && data.user) {
      const result = await billingAdmin()
        .from('platform_admins')
        .select('user_id')
        .eq('user_id', data.user.id)
        .eq('role', 'super_admin')
        .maybeSingle()
      allowed = !result.error && Boolean(result.data)
    }
  } catch {
    // Fail closed, including missing server configuration and provider errors.
  }
  if (!allowed) notFound()

  const db = billingAdmin()
  const since = new Date(Date.now() - 30 * 86400000).toISOString()
  const [biz, members, subs, plans, pays, books, users, mpesa, sms] = await Promise.all([
    db.from('businesses').select('id,name,owner_id,created_at,deletion_requested_at').order('created_at', { ascending: false }).limit(500),
    db.from('memberships').select('business_id,role'),
    db.from('subscriptions').select('business_id,plan_id,status,billing_period,current_period_end'),
    db.from('plans').select('id,name,monthly_amount,yearly_amount'),
    db.from('billing_payments').select('business_id,amount,status,paid_at,plan_id,channel').eq('status', 'success').order('paid_at', { ascending: false }).limit(200),
    db.from('duka_books').select('business_id,revision'),
    db.auth.admin.listUsers({ page: 1, perPage: 1000 }),
    db.from('mpesa_requests').select('status', { count: 'exact', head: false }).gte('created_at', since),
    db.from('sms_log').select('id', { count: 'exact', head: true }).gte('created_at', since),
  ])
  const email = new Map((users.data?.users || []).map((u) => [u.id, u.email || u.phone || u.id]))
  const plan = new Map((plans.data || []).map((p) => [p.id, p]))
  const sub = new Map((subs.data || []).map((s) => [s.business_id, s]))
  const rev = new Map((books.data || []).map((b) => [b.business_id, Number(b.revision)]))
  const team = new Map<string, number>()
  for (const m of members.data || []) team.set(m.business_id, (team.get(m.business_id) || 0) + 1)
  const list = biz.data || []
  const active = (subs.data || []).filter((s) => s.status === 'active' && s.plan_id !== 'free')
  const mrr = active.reduce((sum, s) => {
    const p = plan.get(s.plan_id)
    return sum + (s.billing_period === 'yearly' ? Number(p?.yearly_amount || 0) / 12 : Number(p?.monthly_amount || 0))
  }, 0)
  const paid30 = (pays.data || []).filter((p) => p.paid_at && p.paid_at >= since).reduce((s, p) => s + Number(p.amount), 0)
  const newBiz = list.filter((b) => b.created_at >= since).length
  const paidMpesa = (mpesa.data || []).filter((r) => r.status === 'paid').length
  const kpis: [string, string][] = [
    ['Businesses', String(list.length)],
    ['New in 30 days', String(newBiz)],
    ['Users', String(users.data?.users.length ?? '—')],
    ['Paying businesses', String(active.length)],
    ['Trials', String((subs.data || []).filter((s) => s.status === 'trialing').length)],
    ['Monthly recurring revenue', kes(mrr)],
    ['Paid in 30 days', kes(paid30)],
    ['M-Pesa requests (30 days)', `${mpesa.data?.length || 0} · ${paidMpesa} paid`],
    ['SMS sent (30 days)', String(sms.count || 0)],
  ]
  return (
    <main className="mx-auto max-w-6xl space-y-8 p-6">
      <header>
        <h1 className="text-2xl font-bold">Duka Books · platform</h1>
        <p className="muted text-sm">Summary data only. Business books are never opened here.</p>
      </header>
      <section className="grid grid-cols-2 gap-3 md:grid-cols-3">
        {kpis.map(([k, v]) => (
          <div key={k} className="card rounded-xl border border-[var(--line)] bg-[var(--surface)] p-4">
            <small className="muted">{k}</small>
            <strong className="block text-xl">{v}</strong>
          </div>
        ))}
      </section>
      <section className="card overflow-x-auto rounded-xl border border-[var(--line)] bg-[var(--surface)] p-4">
        <h2 className="mb-3 text-lg font-semibold">Businesses</h2>
        <table className="w-full text-left">
          <thead>
            <tr>
              {['Business', 'Owner', 'Created', 'Plan', 'Status', 'Renews / ends', 'Members', 'Saves'].map((h) => (
                <th key={h} className={td}>
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {list.map((b) => {
              const s = sub.get(b.id)
              return (
                <tr key={b.id}>
                  <td className={td}>
                    {b.name}
                    {b.deletion_requested_at && <small className="block text-[var(--danger)]">Closure requested</small>}
                  </td>
                  <td className={td}>{email.get(b.owner_id) || '—'}</td>
                  <td className={td}>{b.created_at.slice(0, 10)}</td>
                  <td className={td}>{plan.get(s?.plan_id || 'free')?.name || 'Free'}</td>
                  <td className={td}>{s?.status || 'free'}</td>
                  <td className={td}>{s?.current_period_end?.slice(0, 10) || '—'}</td>
                  <td className={td}>{team.get(b.id) || 0}</td>
                  <td className={td}>{rev.get(b.id) ?? 0}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </section>
      <section className="card overflow-x-auto rounded-xl border border-[var(--line)] bg-[var(--surface)] p-4">
        <h2 className="mb-3 text-lg font-semibold">Recent payments</h2>
        <table className="w-full text-left">
          <thead>
            <tr>
              {['Paid', 'Business', 'Plan', 'Channel', 'Amount'].map((h) => (
                <th key={h} className={td}>
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {(pays.data || []).slice(0, 30).map((p, i) => (
              <tr key={i}>
                <td className={td}>{p.paid_at?.slice(0, 16).replace('T', ' ')}</td>
                <td className={td}>{list.find((b) => b.id === p.business_id)?.name || '—'}</td>
                <td className={td}>{plan.get(p.plan_id)?.name || p.plan_id}</td>
                <td className={td}>{p.channel}</td>
                <td className={td}>{kes(Number(p.amount))}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {!pays.data?.length && <p className="muted text-sm">No payments yet.</p>}
      </section>
    </main>
  )
}
