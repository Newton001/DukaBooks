import 'server-only'
import type { SupabaseClient } from '@supabase/supabase-js'
const cell = (value: unknown) => {
  let s = typeof value === 'object' && value !== null ? JSON.stringify(value) : String(value ?? '')
  if (/^[\s\u0000-\u001f]*[=+@-]/.test(s)) s = "'" + s
  return '"' + s.replace(/"/g, '""') + '"'
}
function csv(rows: Record<string, unknown>[]) {
  const keys = [...new Set(rows.flatMap(Object.keys))]
  return (
    '\ufeff' +
    [keys, ...rows.map((r) => keys.map((k) => r[k]))].map((r) => r.map(cell).join(',')).join('\r\n')
  )
}
/** Caller must freshly authorize the selected owner before passing a service client. */
export async function businessExport(admin: SupabaseClient, business: string) {
  const files: { name: string; data: string }[] = []
  const add = (name: string, rows: Record<string, unknown>[]) =>
    files.push({ name: name + '.csv', data: csv(rows) })
  async function scoped(table: string, columns = '*', column = 'business_id') {
    const rows: Record<string, unknown>[] = []
    for (let offset = 0; ; offset += 500) {
      const r = await admin
        .from(table)
        .select(columns)
        .eq(column, business)
        .range(offset, offset + 499)
      if (r.error) throw Error('The full export could not be prepared. Please retry.')
      rows.push(...(r.data as unknown as Record<string, unknown>[]))
      if (r.data.length < 500) break
    }
    return rows
  }
  const businesses = await scoped('businesses', '*', 'id')
  add('businesses', businesses)
  const books = await scoped('duka_books')
  // Keep an exact JSON cell as well as separate CSV collections, including unknown future keys.
  add('duka_books', books)
  const document = (books[0]?.document || {}) as Record<string, unknown>
  const settings: Record<string, unknown>[] = []
  let n = 0
  for (const [key, value] of Object.entries(document)) {
    if (Array.isArray(value)) {
      add(
        `document_${++n}_${key.replace(/[^a-zA-Z0-9_-]/g, '_')}`,
        value.map((v, index) => ({ index, value: v })),
      )
    } else settings.push({ key, value })
  }
  add('document_settings', settings)
  add('memberships', await scoped('memberships'))
  add(
    'business_invitations',
    await scoped(
      'business_invitations',
      'id,business_id,contact,kind,expires_at,created_at,accepted_by,claimed_by,status',
    ),
  )
  const subscriptions = await scoped('subscriptions')
  add('subscriptions', subscriptions)
  // Provider payloads are deliberately excluded: they can contain reusable payment credentials.
  const payments = await scoped(
    'billing_payments',
    'id,business_id,reference,plan_id,billing_period,channel,amount,currency,status,created_at,paid_at',
  )
  add('billing_payments', payments)
  add('billing_sale_usage', await scoped('billing_sale_usage'))
  const ids = [...new Set([...subscriptions, ...payments].map((r) => String(r.plan_id)))]
  if (ids.length) {
    const p = await admin.from('plans').select('*').in('id', ids)
    if (p.error) throw Error('Plan catalogue could not be exported. Please retry.')
    add('plans', p.data)
  }
  files.push({
    name: 'README.txt',
    data: `Duka Books selected-business recovery export\nBusiness ID: ${business}\nGenerated: ${new Date().toISOString()}\n\nInventory:\n${files.map((f) => f.name).join('\n')}\n\nCSV files use UTF-8 BOM, quoted cells, and spreadsheet formula guards (a leading apostrophe). Nested values are lossless JSON cells. duka_books.csv includes the complete original document; numbered document files split every collection and document_settings.csv contains scalar/settings values. Empty tables have empty CSV files. All selected-business payments and usage are included. Global webhook deduplication references have no business ownership and are excluded. Invitation token hashes, Auth data, and raw provider payloads/credentials are excluded. No other business is included. Keep this archive private.\n`,
  })
  return { files, filename: `duka-business-${business}.zip` }
}
