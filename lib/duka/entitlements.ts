import 'server-only'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Book } from './types'

export type Entitlements = {
  plan_id: 'free' | 'duka' | 'biashara'
  name: string
  max_users: number | null
  max_products: number | null
  max_monthly_sales: number | null
  features: {
    low_stock_alerts: boolean
    reports: boolean
    csv_export: boolean
    all_exports: boolean
    multiple_branches: boolean
    priority_support: boolean
    recovery_export: boolean
    [feature: string]: boolean
  }
  current_period_end: string | null
  status: 'trialing' | 'active' | 'past_due' | 'expired'
  billing_period: 'monthly' | 'yearly'
  payment_channel: 'card' | 'mobile_money' | null
}

/** Uses the same effective-plan calculation as database mutation triggers.
 * Pass a user-scoped client; a service client requires fresh tenant authorization
 * by the caller first. Never send this helper or a service key to the browser.
 */
export async function getEntitlements(client: SupabaseClient, business: string): Promise<Entitlements> {
  const unavailable = 'Could not check your plan. Refresh and try again before creating records or upgrading.'
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(business)) {
    throw new Error(unavailable)
  }
  const { data, error } = await client.rpc('get_entitlements', { p_business: business })
  if (
    error ||
    !data ||
    !['free', 'duka', 'biashara'].includes(data.plan_id) ||
    !data.features ||
    typeof data.features !== 'object' ||
    !['max_users', 'max_products', 'max_monthly_sales'].every(
      (key) => data[key] === null || (Number.isSafeInteger(data[key]) && data[key] > 0),
    )
  ) {
    throw new Error(unavailable)
  }
  return data as Entitlements
}

const recordLists = [
  'items',
  'tx',
  'whs',
  'contacts',
  'emps',
  'boms',
  'notes',
  'shifts',
  'held',
  'quotes',
  'coa',
  'payaccs',
  'reps',
  'tiers',
  'cats',
] as const
export const planLimitMessage =
  'Plan limit reached. Upgrade to create records. Existing data and recovery downloads remain available.'
const usageMonth = () =>
  new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Nairobi',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  })
    .format(new Date())
    .slice(0, 7) + '-01'

/** Service client only, AFTER fresh actor/membership authorization. No private usage
 * table is exposed to browsers. Triggers remain the atomic concurrency boundary. */
export async function getPlanUsage(admin: SupabaseClient, business: string) {
  const [sales, users] = await Promise.all([
    admin
      .from('billing_sale_usage')
      .select('sale_id', { count: 'exact', head: true })
      .eq('business_id', business)
      .eq('usage_month', usageMonth()),
    admin.from('memberships').select('user_id', { count: 'exact', head: true }).eq('business_id', business),
  ])
  if (sales.error || users.error) throw Error('Could not check plan usage. Refresh before creating records.')
  return { monthly_sales: sales.count || 0, users: users.count || 0 }
}

/** Explicit API preflight mirrors DB quota triggers, including deleted/voided sale
 * usage. The database rechecks under locks; this preflight is not a substitute. */
export async function validateProposedBook(
  admin: SupabaseClient,
  business: string,
  existing: Book,
  proposed: Book,
  e: Entitlements,
) {
  const usage = await getPlanUsage(admin, business)
  const sales = [...new Set(proposed.tx.filter((t) => t.type === 'sale').map((t) => t.id))]
  let known = 0
  for (let i = 0; i < sales.length; i += 200) {
    const found = await admin
      .from('billing_sale_usage')
      .select('sale_id', { count: 'exact', head: true })
      .eq('business_id', business)
      .in('sale_id', sales.slice(i, i + 200))
    if (found.error) throw Error('Could not check plan sales usage. Refresh before creating records.')
    known += found.count || 0
  }
  const incoming = sales.length - known
  const fresh = recordLists.some((k) =>
    (proposed[k] || []).some(
      (a: any) =>
        !(existing[k] || []).some(
          (b: any) => (a?.id && b?.id === a.id) || JSON.stringify(a) === JSON.stringify(b),
        ),
    ),
  )
  const over =
    (e.max_products !== null && proposed.items.length > e.max_products) ||
    (e.max_users !== null && usage.users > e.max_users) ||
    (!e.features.multiple_branches && proposed.whs.length > 1) ||
    (e.max_monthly_sales !== null && usage.monthly_sales + incoming > e.max_monthly_sales)
  // Expiry falls back to Free, not blanket read-only: records within Free caps
  // remain writable; over-limit books can still be corrected or reduced.
  if (over && (fresh || incoming > 0)) throw Error(planLimitMessage)
}
