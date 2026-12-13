'use client'
import { getSupabaseBrowserClient } from '@/lib/supabase/client'
export type BusinessAccess = { id: string; name: string; role: 'owner' | 'staff' }
export async function tenantRequest(action: string, business?: string, body: Record<string, unknown> = {}) {
  const { data } = await getSupabaseBrowserClient().auth.getSession()
  if (!data.session) throw Error('Sign in again to continue.')
  const r = await fetch('/api/business', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${data.session.access_token}` },
    body: JSON.stringify({ action, business, ...body }),
    cache: 'no-store',
  })
  const value = await r.json()
  if (!r.ok) throw Error(value.error || 'Could not complete this action.')
  return value
}
