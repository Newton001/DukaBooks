import 'server-only'
import { createClient } from '@supabase/supabase-js'
export function billingAdmin() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL,
    secret = process.env.SUPABASE_SECRET_KEY
  if (!url || !secret) throw Error('Secure billing service is unavailable.')
  return createClient(url, secret, { auth: { persistSession: false, autoRefreshToken: false } })
}
export function paystackConfig() {
  const secret = process.env.PAYSTACK_SECRET_KEY
  const publicKey = process.env.PAYSTACK_PUBLIC_KEY
  const webhook = process.env.PAYSTACK_WEBHOOK_URL
  if (
    !secret?.startsWith('sk_test_') ||
    !publicKey?.startsWith('pk_test_') ||
    !webhook ||
    !/^https:\/\//.test(webhook)
  )
    throw Error('Paystack test billing is not configured yet. No payment has been taken.')
  return { secret, webhook }
}
export async function paystack(path: string, body?: Record<string, unknown>) {
  const { secret } = paystackConfig()
  const r = await fetch('https://api.paystack.co' + path, {
    method: body ? 'POST' : 'GET',
    headers: { Authorization: `Bearer ${secret}`, 'Content-Type': 'application/json' },
    ...(body ? { body: JSON.stringify(body) } : {}),
    cache: 'no-store',
    signal: AbortSignal.timeout(20000),
  })
  const v = await r.json()
  if (!r.ok || !v.status) throw Error('Paystack could not complete this request. Try again later.')
  return v.data
}
export async function verifyCharge(reference: string) {
  const d = await paystack('/transaction/verify/' + encodeURIComponent(reference))
  if (
    d.domain !== 'test' ||
    d.status !== 'success' ||
    d.currency !== 'KES' ||
    !Number.isSafeInteger(d.amount) ||
    d.amount <= 0
  )
    throw Error('Payment could not be verified.')
  return d
}
