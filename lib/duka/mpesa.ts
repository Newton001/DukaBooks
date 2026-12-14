import 'server-only'
import { createHash, randomBytes } from 'node:crypto'

/* Safaricom Daraja: M-Pesa Express (STK push) and its status query.
   Keys come from the environment; sandbox unless MPESA_ENV is "production". */

const base = () =>
  process.env.MPESA_ENV === 'production' ? 'https://api.safaricom.co.ke' : 'https://sandbox.safaricom.co.ke'

export function mpesaReady() {
  return !!(
    process.env.MPESA_CONSUMER_KEY &&
    process.env.MPESA_CONSUMER_SECRET &&
    process.env.MPESA_SHORTCODE &&
    process.env.MPESA_PASSKEY
  )
}
export const isSandbox = () => process.env.MPESA_ENV !== 'production'

let cached: { token: string; until: number } | null = null
async function token() {
  if (cached && cached.until > Date.now() + 60_000) return cached.token
  const auth = Buffer.from(`${process.env.MPESA_CONSUMER_KEY}:${process.env.MPESA_CONSUMER_SECRET}`).toString('base64')
  const r = await fetch(base() + '/oauth/v1/generate?grant_type=client_credentials', {
    headers: { Authorization: 'Basic ' + auth },
    cache: 'no-store',
  })
  const v: any = await r.json().catch(() => ({}))
  if (!r.ok || !v.access_token) throw Error('M-Pesa sign-in failed. Check the M-Pesa keys in Vercel.')
  cached = { token: v.access_token, until: Date.now() + Number(v.expires_in || 3000) * 1000 }
  return cached.token
}

/** Daraja timestamp in Kenya time: YYYYMMDDHHmmss. */
function stamp() {
  const p = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Africa/Nairobi',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).formatToParts(new Date())
  const g = (t: string) => p.find((x) => x.type === t)?.value || '00'
  return `${g('year')}${g('month')}${g('day')}${g('hour') === '24' ? '00' : g('hour')}${g('minute')}${g('second')}`
}
function password(ts: string) {
  return Buffer.from(`${process.env.MPESA_SHORTCODE}${process.env.MPESA_PASSKEY}${ts}`).toString('base64')
}

/** 2547XXXXXXXX / 2541XXXXXXXX from common Kenyan formats, or null. */
export function mpesaPhone(raw: unknown): string | null {
  const d = String(raw || '').replace(/\D/g, '')
  if (/^254[17]\d{8}$/.test(d)) return d
  if (/^0[17]\d{8}$/.test(d)) return '254' + d.slice(1)
  if (/^[17]\d{8}$/.test(d)) return '254' + d
  return null
}

export function newSecret() {
  const raw = randomBytes(24).toString('hex')
  return { raw, hash: createHash('sha256').update(raw).digest('hex') }
}
export const hashSecret = (raw: string) => createHash('sha256').update(raw).digest('hex')

export async function stkPush(o: { phone: string; amount: number; reference: string; description: string; callback: string }) {
  const ts = stamp()
  const r = await fetch(base() + '/mpesa/stkpush/v1/processrequest', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + (await token()), 'Content-Type': 'application/json' },
    body: JSON.stringify({
      BusinessShortCode: process.env.MPESA_SHORTCODE,
      Password: password(ts),
      Timestamp: ts,
      TransactionType: 'CustomerPayBillOnline',
      Amount: o.amount,
      PartyA: o.phone,
      PartyB: process.env.MPESA_SHORTCODE,
      PhoneNumber: o.phone,
      CallBackURL: o.callback,
      AccountReference: o.reference.slice(0, 12) || 'Duka',
      TransactionDesc: o.description.slice(0, 13) || 'Payment',
    }),
    cache: 'no-store',
  })
  const v: any = await r.json().catch(() => ({}))
  if (!r.ok || v.ResponseCode !== '0')
    throw Error(v.errorMessage || v.ResponseDescription || 'M-Pesa did not accept the payment request.')
  return { checkoutId: String(v.CheckoutRequestID), merchantId: String(v.MerchantRequestID || '') }
}

/** Asks Safaricom for the outcome when the callback has not arrived. */
export async function stkQuery(checkoutId: string): Promise<{ done: boolean; code?: number; desc?: string }> {
  const ts = stamp()
  const r = await fetch(base() + '/mpesa/stkpushquery/v1/query', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + (await token()), 'Content-Type': 'application/json' },
    body: JSON.stringify({
      BusinessShortCode: process.env.MPESA_SHORTCODE,
      Password: password(ts),
      Timestamp: ts,
      CheckoutRequestID: checkoutId,
    }),
    cache: 'no-store',
  })
  const v: any = await r.json().catch(() => ({}))
  // While the customer has not answered, Daraja returns an error such as "being processed".
  if (v.ResultCode === undefined || v.ResultCode === null) return { done: false }
  return { done: true, code: Number(v.ResultCode), desc: String(v.ResultDesc || '') }
}

/** Result codes: 0 paid; 1032 cancelled by the customer; others failed (timeout, wrong PIN, no funds). */
export const statusOf = (code: number) => (code === 0 ? 'paid' : code === 1032 ? 'cancelled' : 'failed')
