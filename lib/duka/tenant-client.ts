'use client'
import { getSupabaseBrowserClient } from '@/lib/supabase/client'
import { OfflineError } from './offline'
export type BusinessAccess = { id: string; name: string; role: 'owner' | 'staff' | 'accountant' }
export async function tenantRequest(action: string, business?: string, body: Record<string, unknown> = {}) {
  const { data } = await getSupabaseBrowserClient().auth.getSession()
  if (!data.session) throw Error('Sign in again to continue.')
  if (typeof navigator !== 'undefined' && navigator.onLine === false) throw new OfflineError()
  let r: Response
  try {
    r = await fetch('/api/business', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${data.session.access_token}` },
      body: JSON.stringify({ action, business, ...body }),
      cache: 'no-store',
    })
  } catch {
    throw new OfflineError()
  }
  if (r.status === 503 && r.headers.get('x-duka-offline')) throw new OfflineError()
  const value = await r.json().catch(() => ({}))
  if (!r.ok) {
    const err = Error(value.error || 'Could not complete this action.')
    ;(err as any).status = r.status
    throw err
  }
  return value
}
