import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { hashSecret, statusOf } from '@/lib/duka/mpesa'

export const dynamic = 'force-dynamic'

/* Safaricom posts the STK push outcome here. The URL carries the request id and a
   one-time secret whose hash was stored when the request was made; anything that
   does not match is ignored. Safaricom always gets an "accepted" reply. */
const ack = () => NextResponse.json({ ResultCode: 0, ResultDesc: 'Accepted' })

export async function POST(req: NextRequest) {
  try {
    const id = req.nextUrl.searchParams.get('r') || '',
      key = req.nextUrl.searchParams.get('k') || ''
    const secret = process.env.SUPABASE_SECRET_KEY
    if (!secret || !/^[0-9a-f-]{36}$/i.test(id) || !/^[0-9a-f]{48}$/.test(key)) return ack()
    const body = await req.json().catch(() => null)
    const cb = body?.Body?.stkCallback
    if (!cb) return ack()
    const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, secret, {
      auth: { persistSession: false, autoRefreshToken: false },
    })
    const row = await admin.from('mpesa_requests').select('id,secret_hash,checkout_id,status').eq('id', id).maybeSingle()
    if (!row.data || row.data.secret_hash !== hashSecret(key)) return ack()
    if (row.data.checkout_id && cb.CheckoutRequestID && row.data.checkout_id !== cb.CheckoutRequestID) return ack()
    const code = Number(cb.ResultCode)
    const items: any[] = cb.CallbackMetadata?.Item || []
    const meta = (n: string) => items.find((i) => i?.Name === n)?.Value
    await admin
      .from('mpesa_requests')
      .update({
        status: statusOf(code),
        result_code: code,
        result_desc: String(cb.ResultDesc || '').slice(0, 200),
        receipt: meta('MpesaReceiptNumber') ? String(meta('MpesaReceiptNumber')) : null,
        paid_amount: meta('Amount') ?? null,
        paid_phone: meta('PhoneNumber') ? String(meta('PhoneNumber')) : null,
        updated_at: new Date().toISOString(),
      })
      .eq('id', id)
      .in('status', ['pending', 'paid'])
    return ack()
  } catch {
    return ack()
  }
}
