import 'server-only'
import type { SupabaseClient, User } from '@supabase/supabase-js'
import { NextResponse } from 'next/server'
import type { Book } from './types'
import { isSandbox, mpesaPhone, mpesaReady, newSecret, statusOf, stkPush, stkQuery } from './mpesa'
import { sendSms, smsReady, smsSandbox } from './sms'
import { dailySummary } from './summary'

type Ctx = {
  action: string
  x: any
  user: User
  business: string
  owner: boolean
  admin: SupabaseClient
  origin: string
  respond: (v: unknown, status?: number) => NextResponse
  readBook: () => Promise<Book>
}
export const STAFF_ACTIONS = ['integrations', 'mpesa-stk', 'mpesa-status', 'sms']
const SMS_DAILY_CAP = 300
const label = (u: User) => u.email || u.phone || 'User'

/** Handles M-Pesa and SMS actions; returns null when the action is not one of these. */
export async function integrationAction(c: Ctx): Promise<NextResponse | null> {
  const { action, x, user, business, owner, admin, respond } = c

  if (action === 'integrations')
    return respond({
      mpesa: mpesaReady() ? (isSandbox() ? 'sandbox' : 'live') : 'off',
      sms: smsReady() ? (smsSandbox() ? 'sandbox' : 'live') : 'off',
    })

  if (action === 'mpesa-stk') {
    if (!mpesaReady()) return respond({ error: 'M-Pesa is not connected yet.' }, 503)
    const phone = mpesaPhone(x.phone)
    const amount = Math.ceil(Number(x.amount))
    if (!phone) return respond({ error: 'Enter a Safaricom number like 0712 345 678.' }, 400)
    if (!Number.isFinite(amount) || amount < 1 || amount > 250000)
      return respond({ error: 'M-Pesa requests must be between KES 1 and KES 250,000.' }, 400)
    const since = new Date(Date.now() - 60_000).toISOString()
    const recent = await admin
      .from('mpesa_requests')
      .select('id', { count: 'exact', head: true })
      .eq('business_id', business)
      .gte('created_at', since)
    if ((recent.count || 0) >= 12) return respond({ error: 'Too many payment requests. Wait a minute and try again.' }, 429)
    const secret = newSecret()
    const reference = String(x.reference || 'Duka').replace(/[^A-Za-z0-9 -]/g, '').slice(0, 12) || 'Duka'
    const row = await admin
      .from('mpesa_requests')
      .insert({ business_id: business, created_by: user.id, phone, amount, reference, secret_hash: secret.hash })
      .select('id')
      .single()
    if (row.error || !row.data) throw Error('Could not start the M-Pesa request.')
    const id = row.data.id as string
    try {
      const r = await stkPush({
        phone,
        amount,
        reference,
        description: 'Payment',
        callback: `${c.origin}/api/mpesa/callback?r=${id}&k=${secret.raw}`,
      })
      await admin.from('mpesa_requests').update({ checkout_id: r.checkoutId, merchant_id: r.merchantId }).eq('id', id)
      return respond({ id, amount, phone, sandbox: isSandbox() })
    } catch (e) {
      const desc = e instanceof Error ? e.message : 'M-Pesa request failed.'
      await admin.from('mpesa_requests').update({ status: 'failed', result_desc: desc, updated_at: new Date().toISOString() }).eq('id', id)
      return respond({ error: desc }, 502)
    }
  }

  if (action === 'mpesa-status') {
    const r = await admin
      .from('mpesa_requests')
      .select('id,status,amount,receipt,result_desc,checkout_id,created_at,created_by,paid_phone')
      .eq('id', String(x.id || ''))
      .eq('business_id', business)
      .maybeSingle()
    if (r.error || !r.data) return respond({ error: 'Payment request not found.' }, 404)
    let row: any = r.data
    if (!owner && row.created_by !== user.id) return respond({ error: 'Payment request not found.' }, 404)
    // If Safaricom's callback is late, ask Daraja directly (not more than every few seconds).
    if (row.status === 'pending' && row.checkout_id && Date.now() - Date.parse(row.created_at) > 12_000) {
      try {
        const q = await stkQuery(row.checkout_id)
        if (q.done && q.code !== 0) {
          const u = await admin
            .from('mpesa_requests')
            .update({ status: statusOf(q.code!), result_code: q.code, result_desc: q.desc, updated_at: new Date().toISOString() })
            .eq('id', row.id)
            .eq('status', 'pending')
            .select('id,status,amount,receipt,result_desc')
            .maybeSingle()
          if (u.data) row = { ...row, ...u.data }
        }
        // A successful query has no receipt number; the callback supplies it, so keep waiting briefly.
        if (q.done && q.code === 0 && Date.now() - Date.parse(row.created_at) > 90_000) {
          const u = await admin
            .from('mpesa_requests')
            .update({ status: 'paid', result_code: 0, result_desc: q.desc, updated_at: new Date().toISOString() })
            .eq('id', row.id)
            .eq('status', 'pending')
            .select('id,status,amount,receipt,result_desc')
            .maybeSingle()
          if (u.data) row = { ...row, ...u.data }
        }
      } catch {}
    }
    return respond({ id: row.id, status: row.status, amount: row.amount, receipt: row.receipt, desc: row.result_desc, phone: row.paid_phone })
  }

  if (action === 'mpesa-link') {
    if (!owner) return respond({ error: 'Only business owners can use this action.' }, 403)
    await admin
      .from('mpesa_requests')
      .update({ sale_no: String(x.sale || '').slice(0, 20), updated_at: new Date().toISOString() })
      .eq('id', String(x.id || ''))
      .eq('business_id', business)
      .eq('status', 'paid')
      .is('sale_no', null)
    return respond({ ok: true })
  }

  if (action === 'mpesa-list') {
    if (!owner) return respond({ error: 'Only business owners can use this action.' }, 403)
    const r = await admin
      .from('mpesa_requests')
      .select('id,phone,amount,reference,status,receipt,result_desc,sale_no,created_at')
      .eq('business_id', business)
      .order('created_at', { ascending: false })
      .limit(100)
    if (r.error) throw Error('Could not load M-Pesa requests.')
    return respond({ requests: r.data })
  }

  if (action === 'sms' || action === 'sms-summary') {
    if (!smsReady()) return respond({ error: 'SMS is not connected yet.' }, 503)
    let kind = String(x.kind || 'custom'),
      message = String(x.message || '').trim(),
      to: string[] = (Array.isArray(x.to) ? x.to : [x.to]).map(mpesaPhone).filter(Boolean) as string[]
    if (action === 'sms-summary') {
      if (!owner) return respond({ error: 'Only business owners can use this action.' }, 403)
      const book = await c.readBook()
      kind = 'summary'
      const phones = String(book.settings.summaryPhones || '')
        .split(/[,;\s]+/)
        .map(mpesaPhone)
        .filter(Boolean) as string[]
      if (!phones.length) return respond({ error: 'Add the phone number for daily summaries first.' }, 400)
      to = phones
      message = dailySummary(book, String(x.date || ''), book.settings.summaryLang === 'sw' ? 'sw' : 'en')
    }
    if (!owner && (kind !== 'receipt' || to.length !== 1)) return respond({ error: 'Staff can only send a receipt to one customer.' }, 403)
    if (!to.length) return respond({ error: 'Enter a valid Kenyan phone number.' }, 400)
    if (to.length > 100) return respond({ error: 'Send to at most 100 numbers at a time.' }, 400)
    if (!message || message.length > 640) return respond({ error: 'The message must be 1 to 640 characters.' }, 400)
    const start = new Date(Date.now() - 86_400_000).toISOString()
    const used = await admin
      .from('sms_log')
      .select('id', { count: 'exact', head: true })
      .eq('business_id', business)
      .gte('created_at', start)
    if ((used.count || 0) + to.length > SMS_DAILY_CAP)
      return respond({ error: `Daily SMS limit reached (${SMS_DAILY_CAP} in 24 hours).` }, 429)
    let result: Awaited<ReturnType<typeof sendSms>>
    try {
      result = await sendSms(to, message)
    } catch (e) {
      await admin.from('sms_log').insert(
        to.map((n) => ({ business_id: business, sent_by: user.id, kind, recipient: n, status: 'failed', detail: e instanceof Error ? e.message.slice(0, 200) : '' })),
      )
      return respond({ error: e instanceof Error ? e.message : 'SMS failed.' }, 502)
    }
    await admin.from('sms_log').insert(
      to.map((n) => ({
        business_id: business,
        sent_by: user.id,
        kind,
        recipient: n,
        status: result.failed.some((f) => f.includes(n)) ? 'failed' : 'sent',
        detail: result.detail.slice(0, 200),
      })),
    )
    return respond({ sent: result.sent, failed: result.failed, sandbox: smsSandbox(), by: label(user) })
  }

  if (action === 'sms-log') {
    if (!owner) return respond({ error: 'Only business owners can use this action.' }, 403)
    const r = await admin
      .from('sms_log')
      .select('kind,recipient,status,detail,created_at')
      .eq('business_id', business)
      .order('created_at', { ascending: false })
      .limit(100)
    return respond({ log: r.data || [] })
  }
  return null
}

/** Cashier sale paid by STK push: the request must be this user's, paid, unused and enough. */
export async function claimMpesa(admin: SupabaseClient, business: string, user: string, id: string, total: number) {
  const r = await admin
    .from('mpesa_requests')
    .select('id,status,amount,receipt,sale_no,created_by')
    .eq('id', id)
    .eq('business_id', business)
    .maybeSingle()
  if (r.error || !r.data || r.data.created_by !== user) throw Error('M-Pesa payment not found. Send the request again.')
  if (r.data.status !== 'paid') throw Error('The M-Pesa payment has not been confirmed yet.')
  if (r.data.sale_no) throw Error('This M-Pesa payment is already used for sale ' + r.data.sale_no + '.')
  if (Number(r.data.amount) + 0.005 < total) throw Error('The M-Pesa payment is less than the sale total.')
  return { receipt: String(r.data.receipt || '') }
}
