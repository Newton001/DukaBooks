import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'

export const dynamic = 'force-dynamic'

/* Permanently deletes the signed-in user's account.
   - The password is checked again; two-step users must be at aal2.
   - Businesses this user owns are deleted with all their records, but only when
     nobody else is a member (shared books are never deleted from under a team).
   - Refused while a card subscription would keep renewing, or a closure is pending.
   Memberships in other people's businesses are removed with the account. */
export async function POST(req: NextRequest) {
  const respond = (v: unknown, status = 200) => NextResponse.json(v, { status, headers: { 'Cache-Control': 'no-store' } })
  try {
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL!,
      key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
      secret = process.env.SUPABASE_SECRET_KEY
    if (!secret) return respond({ error: 'Account service is unavailable.' }, 503)
    const token = req.headers.get('authorization') || ''
    if (!token.startsWith('Bearer ')) return respond({ error: 'Sign in again to delete your account.' }, 401)
    const c = createClient(url, key, { global: { headers: { Authorization: token } }, auth: { persistSession: false, autoRefreshToken: false } })
    const { data, error } = await c.auth.getUser()
    const user = data.user
    if (error || !user?.email) return respond({ error: 'Sign in again to delete your account.' }, 401)
    if ((user.factors || []).some((f) => f.status === 'verified')) {
      let aal = ''
      try {
        aal = JSON.parse(Buffer.from(token.slice(7).split('.')[1], 'base64url').toString()).aal
      } catch {}
      if (aal !== 'aal2') return respond({ error: 'Enter your two-step code first (log out and in again).' }, 401)
    }
    const body = await req.json().catch(() => ({}))
    if (body.confirmation !== 'DELETE' || typeof body.password !== 'string')
      return respond({ error: 'Type DELETE and enter your password.' }, 400)
    const fresh = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } })
    const re = await fresh.auth.signInWithPassword({ email: user.email, password: body.password })
    if (re.error || re.data.user?.id !== user.id) return respond({ error: 'Password confirmation failed. Nothing was deleted.' }, 403)
    await fresh.auth.signOut().catch(() => undefined)

    const admin = createClient(url, secret, { auth: { persistSession: false, autoRefreshToken: false } })
    const owned = await admin.from('businesses').select('id,name,deletion_requested_at').eq('owner_id', user.id)
    if (owned.error) throw Error()
    const ids = (owned.data || []).map((b) => b.id)
    if (ids.length) {
      const others = await admin.from('memberships').select('business_id').in('business_id', ids).neq('user_id', user.id)
      if (others.error) throw Error()
      const shared = (owned.data || []).filter((b) => (others.data || []).some((m) => m.business_id === b.id))
      if (shared.length)
        return respond(
          { error: `Remove the other members of ${shared.map((b) => b.name).join(', ')} first (Business → Your team). Shared books are never deleted. Nothing was deleted.` },
          409,
        )
      const closing = (owned.data || []).filter((b) => b.deletion_requested_at)
      if (closing.length)
        return respond({ error: `Cancel the pending closure of ${closing.map((b) => b.name).join(', ')} in Settings first. Nothing was deleted.` }, 409)
      const subs = await admin.from('subscriptions').select('business_id,status,payment_channel,cancel_at_period_end,paystack_subscription_code').in('business_id', ids)
      const renewing = (subs.data || []).filter((s) => s.status === 'active' && s.payment_channel === 'card' && s.paystack_subscription_code && !s.cancel_at_period_end)
      if (renewing.length)
        return respond({ error: 'Stop the card renewal in Billing first so you are not charged again. Nothing was deleted.' }, 409)
      const del = await admin.from('businesses').delete().in('id', ids)
      if (del.error) return respond({ error: 'Could not delete your business records. Nothing else was deleted.' }, 500)
    }
    const gone = await admin.auth.admin.deleteUser(user.id)
    if (gone.error) return respond({ error: 'Your business records were deleted, but the login could not be removed. Try again.' }, 500)
    return respond({ deleted: true, businesses: ids.length })
  } catch {
    return respond({ error: 'Could not complete deletion. Nothing was deleted.' }, 500)
  }
}
