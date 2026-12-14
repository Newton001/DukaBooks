import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { parseBackup } from '@/lib/duka/engine'
import { mpesaPhone } from '@/lib/duka/mpesa'
import { sendSms, smsReady } from '@/lib/duka/sms'
import { dailySummary } from '@/lib/duka/summary'

export const dynamic = 'force-dynamic'
export const maxDuration = 300

/* Runs once a day (see vercel.json). Sends each business that switched on daily
   summaries an SMS with today's numbers. Vercel signs the call with CRON_SECRET. */
export async function GET(req: NextRequest) {
  const cron = process.env.CRON_SECRET
  if (!cron || req.headers.get('authorization') !== `Bearer ${cron}`) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const secret = process.env.SUPABASE_SECRET_KEY
  if (!secret || !smsReady()) return NextResponse.json({ skipped: 'SMS or database not configured' })
  const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, secret, { auth: { persistSession: false, autoRefreshToken: false } })
  const date = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Nairobi', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
  const rows = await admin
    .from('duka_books')
    .select('business_id,document')
    .eq('document->settings->>dailySummary', 'true')
    .limit(1000)
  if (rows.error) return NextResponse.json({ error: 'Could not read books' }, { status: 500 })
  let sent = 0,
    failed = 0
  for (const row of rows.data || []) {
    const book = parseBackup(JSON.stringify(row.document))
    if (!book) continue
    const to = String(book.settings.summaryPhones || '')
      .split(/[,;\s]+/)
      .map(mpesaPhone)
      .filter(Boolean) as string[]
    if (!to.length) continue
    try {
      const r = await sendSms(to.slice(0, 5), dailySummary(book, date, book.settings.summaryLang === 'sw' ? 'sw' : 'en'))
      sent += r.sent
      await admin.from('sms_log').insert(to.slice(0, 5).map((n) => ({ business_id: row.business_id, kind: 'summary', recipient: n, status: 'sent', detail: 'daily schedule' })))
    } catch (e) {
      failed++
      await admin.from('sms_log').insert({ business_id: row.business_id, kind: 'summary', recipient: to[0], status: 'failed', detail: e instanceof Error ? e.message.slice(0, 200) : '' })
    }
  }
  return NextResponse.json({ date, businesses: rows.data?.length || 0, sent, failed })
}
