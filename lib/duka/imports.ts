import { Book, RecordData, Item } from './types'
import { norm, replay, uid, num, addTx, lockCheck, todayStr } from './engine'
import { download, workbookBytes } from './exports'
export type ImportRow = {
  row: number
  name: string
  code: string
  unit: string
  buy: number
  sell: number
  qty: number
  reorder: number
  vat: string
  raw: boolean
  returnable: boolean
  packs: RecordData[]
  [key: string]: any
}
export type ImportPreview = {
  rows: ImportRow[]
  errors: string[]
  warnings: string[]
  matches: { row: number; itemId: string; name: string }[]
  newCount: number
  existingCount: number
  openingValue: number
}
const MAX_SIZE = 20 * 1024 * 1024
/** RFC4180 quoting, embedded newlines, CRLF, BOM, tab/semicolon separated exports. */
export function parseCSV(text: string): string[][] {
  text = text.replace(/^\ufeff/, '')
  const first = text.split(/\r?\n/, 1)[0],
    delimiter = [',', '\t', ';'].sort((a, b) => first.split(b).length - first.split(a).length)[0]
  const rows: string[][] = []
  let row: string[] = [],
    cell = '',
    quoted = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (c === '"') {
      if (quoted && text[i + 1] === '"') {
        cell += '"'
        i++
      } else if (quoted || cell === '') quoted = !quoted
      else cell += c
    } else if (c === delimiter && !quoted) {
      row.push(cell)
      cell = ''
    } else if ((c === '\n' || c === '\r') && !quoted) {
      if (c === '\r' && text[i + 1] === '\n') i++
      row.push(cell)
      if (row.some((c) => c.trim())) rows.push(row)
      row = []
      cell = ''
    } else cell += c
  }
  if (quoted) throw Error('Unclosed quoted CSV field.')
  row.push(cell)
  if (row.some((c) => c.trim())) rows.push(row)
  return rows
}
const decoder = new TextDecoder()
async function unzip(bytes: Uint8Array): Promise<Map<string, string>> {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  let end = -1
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65557); i--)
    if (v.getUint32(i, true) === 0x06054b50) {
      end = i
      break
    }
  if (end < 0) throw Error('Invalid XLSX ZIP archive.')
  let p = v.getUint32(end + 16, true),
    expanded = 0
  const count = v.getUint16(end + 10, true),
    files = new Map<string, string>()
  if (count > 2000) throw Error('Workbook has too many files.')
  for (let n = 0; n < count; n++) {
    if (p + 46 > bytes.length || v.getUint32(p, true) !== 0x02014b50) throw Error('Invalid XLSX directory.')
    const method = v.getUint16(p + 10, true),
      size = v.getUint32(p + 20, true),
      uncompressed = v.getUint32(p + 24, true),
      nl = v.getUint16(p + 28, true),
      el = v.getUint16(p + 30, true),
      cl = v.getUint16(p + 32, true),
      off = v.getUint32(p + 42, true),
      name = decoder.decode(bytes.slice(p + 46, p + 46 + nl))
    p += 46 + nl + el + cl
    expanded += uncompressed
    if (expanded > 80 * 1024 * 1024) throw Error('Workbook expands beyond the supported size.')
    if (!name.endsWith('.xml') && !name.endsWith('.rels')) continue
    if (off + 30 > bytes.length || v.getUint32(off, true) !== 0x04034b50)
      throw Error('Invalid XLSX file entry.')
    const start = off + 30 + v.getUint16(off + 26, true) + v.getUint16(off + 28, true)
    if (start + size > bytes.length) throw Error('Truncated workbook.')
    let data = bytes.slice(start, start + size)
    if (method === 8) {
      if (typeof DecompressionStream === 'undefined')
        throw Error('This browser cannot decompress XLSX; save your sheet as CSV.')
      const stream = new Blob([data as BlobPart])
        .stream()
        .pipeThrough(new DecompressionStream('deflate-raw' as CompressionFormat))
      data = new Uint8Array(await new Response(stream).arrayBuffer())
    } else if (method !== 0) throw Error('Unsupported workbook compression. Save as CSV.')
    if (data.length > 80 * 1024 * 1024) throw Error('Workbook entry is too large.')
    files.set(name, decoder.decode(data))
  }
  return files
}
function parseXML(text: string) {
  const x = new DOMParser().parseFromString(text, 'application/xml')
  if (x.getElementsByTagName('parsererror').length) throw Error('Malformed spreadsheet XML.')
  return x
}
const nodes = (root: Document | Element, tag: string) => Array.from(root.getElementsByTagNameNS('*', tag))
/** Reads first worksheet, shared strings and inline strings; never evaluates formulas. */
export async function parseXLSX(buffer: ArrayBuffer): Promise<string[][]> {
  if (buffer.byteLength > MAX_SIZE) throw Error('Workbook is larger than 20 MB.')
  const files = await unzip(new Uint8Array(buffer)),
    sharedText = files.get('xl/sharedStrings.xml'),
    shared = sharedText
      ? nodes(parseXML(sharedText), 'si').map((si) =>
          nodes(si, 't')
            .map((t) => t.textContent || '')
            .join(''),
        )
      : []
  let path = 'xl/worksheets/sheet1.xml'
  const wb = files.get('xl/workbook.xml'),
    rels = files.get('xl/_rels/workbook.xml.rels')
  if (wb && rels) {
    const sheet = nodes(parseXML(wb), 'sheet')[0],
      id = sheet?.getAttribute('r:id')
    const rel = nodes(parseXML(rels), 'Relationship').find((r) => r.getAttribute('Id') === id),
      target = rel?.getAttribute('Target')
    if (target) {
      path = target.startsWith('/') ? target.slice(1) : 'xl/' + target
      path = path.replace(/\/\.\//g, '/')
    }
  }
  const content = files.get(path)
  if (!content) throw Error('The first worksheet is missing.')
  const rows: string[][] = []
  for (const r of nodes(parseXML(content), 'row')) {
    const row: string[] = []
    for (const c of nodes(r, 'c')) {
      const ref = c.getAttribute('r') || 'A1',
        letters = ref.match(/^[A-Z]+/i)?.[0] || 'A'
      let col = 0
      for (const letter of letters.toUpperCase()) col = col * 26 + letter.charCodeAt(0) - 64
      col--
      if (col > 500) throw Error('Too many spreadsheet columns.')
      const type = c.getAttribute('t'),
        v = nodes(c, 'v')[0]?.textContent || ''
      row[col] =
        type === 's'
          ? shared[Number(v)] || ''
          : type === 'inlineStr'
            ? nodes(c, 't')
                .map((n) => n.textContent || '')
                .join('')
            : v
    }
    if (row.some((c) => c?.trim())) rows.push(Array.from({ length: row.length }, (_, i) => row[i] || ''))
    if (rows.length > 50000) throw Error('Import exceeds 50,000 rows.')
  }
  return rows
}
export async function parseImportFile(file: File): Promise<string[][]> {
  if (file.size > MAX_SIZE) throw Error('File is larger than 20 MB.')
  if (/\.xlsx$/i.test(file.name)) return parseXLSX(await file.arrayBuffer())
  if (/\.xls$/i.test(file.name)) throw Error('Save this older .xls workbook as .xlsx or CSV first.')
  return parseCSV(await file.text())
}
const key = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '')
const aliases: Record<string, string> = {
  product: 'name',
  productname: 'name',
  item: 'name',
  itemname: 'name',
  name: 'name',
  sku: 'code',
  barcode: 'code',
  code: 'code',
  unit: 'unit',
  baseunit: 'unit',
  cost: 'buy',
  buy: 'buy',
  buyprice: 'buy',
  buyingprice: 'buy',
  unitcost: 'buy',
  sellingprice: 'sell',
  sellprice: 'sell',
  price: 'sell',
  sell: 'sell',
  openingqty: 'qty',
  openingquantity: 'qty',
  quantity: 'qty',
  qty: 'qty',
  stock: 'qty',
  reorder: 'reorder',
  reorderlevel: 'reorder',
  vat: 'vat',
  vatclass: 'vat',
  raw: 'raw',
  rawmaterial: 'raw',
  returnable: 'returnable',
  packs: 'packs',
  packname: 'packName',
  packsize: 'packSize',
  packprice: 'packPrice',
  category: 'category',
}
function finite(value: string, label: string, row: number, errors: string[]) {
  if (!value.trim()) return 0
  const clean = value.replace(/,/g, '').replace(/^KSh\s*/i, '')
  const n = Number(clean)
  if (!Number.isFinite(n) || n < 0) {
    errors.push(`Row ${row}: ${label} must be a non-negative number.`)
    return 0
  }
  return n
}
export function previewImport(table: string[][], book: Book): ImportPreview {
  const out: ImportPreview = {
    rows: [],
    errors: [],
    warnings: [],
    matches: [],
    newCount: 0,
    existingCount: 0,
    openingValue: 0,
  }
  if (table.length < 2) {
    out.errors.push('Include column headers and at least one product.')
    return out
  }
  const headers = table[0].map((h) => aliases[key(h)] || key(h))
  if (!headers.includes('name')) {
    out.errors.push('A Name / Product column is required.')
    return out
  }
  const seen = new Set<string>()
  table.slice(1).forEach((cells, index) => {
    if (!cells.some((c) => c?.trim())) return
    const n = index + 2,
      r: Record<string, string> = {}
    headers.forEach((h, i) => (r[h] = String(cells[i] || '').trim()))
    const name = r.name || '',
      code = r.code || ''
    if (!name) {
      out.errors.push(`Row ${n}: name is required.`)
      return
    }
    const token = (code ? 'code:' + code : 'name:' + name).toLowerCase()
    if (seen.has(token)) out.errors.push(`Row ${n}: duplicate product in this file.`)
    seen.add(token)
    const byCode = code
        ? book.items.filter((i) => String(i.code || '').toLowerCase() === code.toLowerCase())
        : [],
      byName = book.items.filter((i) => i.name.toLowerCase() === name.toLowerCase()),
      matches = byCode.length ? byCode : byName
    if (matches.length > 1)
      out.errors.push(`Row ${n}: multiple existing products match; resolve duplicates first.`)
    const match = matches[0]
    if (match && code && match.code && match.code !== code && byName.length)
      out.errors.push(`Row ${n}: name matches an existing product with a different code.`)
    let packs: RecordData[] = []
    if (r.packs) {
      try {
        const p = JSON.parse(r.packs)
        if (!Array.isArray(p) || p.some((x) => !x.name || !(Number(x.size || x.qty) > 0))) throw Error()
        packs = p
      } catch {
        out.errors.push(`Row ${n}: Packs must be a JSON array with name and positive size.`)
      }
    }
    if (r.packName) {
      const size = finite(r.packSize || '', 'pack size', n, out.errors)
      if (!size) out.errors.push(`Row ${n}: pack size must be above zero.`)
      packs.push({ name: r.packName, size, price: finite(r.packPrice || '', 'pack price', n, out.errors) })
    }
    const row: ImportRow = {
      row: n,
      name,
      code,
      unit: r.unit || 'pc',
      buy: finite(r.buy || '', 'cost', n, out.errors),
      sell: finite(r.sell || '', 'price', n, out.errors),
      qty: finite(r.qty || '', 'opening quantity', n, out.errors),
      reorder: finite(r.reorder || '', 'reorder', n, out.errors),
      vat: r.vat || 'none',
      raw: /^(yes|true|1)$/i.test(r.raw || ''),
      returnable: /^(yes|true|1)$/i.test(r.returnable || ''),
      packs,
      provided: headers,
      category: r.category || '',
    }
    out.rows.push(row)
    if (match) {
      out.existingCount++
      out.matches.push({ row: n, itemId: match.id, name: match.name })
      if (row.qty)
        out.warnings.push(
          `Row ${n}: existing ${match.name}; opening quantity ${row.qty} will NOT be added again.`,
        )
    } else {
      out.newCount++
      out.openingValue += row.qty * row.buy
    }
  })
  return out
}
/** Pure draft operation. Caller must show preview, obtain consent, and await shared durable mutation. */
export function applyImport(
  book: Book,
  preview: ImportPreview,
  options: { wh?: string; date?: string; updateExisting?: boolean } = {},
): void {
  if (preview.errors.length) throw Error('Resolve import errors before applying.')
  const wh = options.wh || book.whs[0]?.id,
    date = options.date || todayStr()
  if (!book.whs.some((w) => w.id === wh)) throw Error('Choose an existing opening-stock location.')
  lockCheck(book, date)
  const opening: RecordData[] = []
  for (const r of preview.rows) {
    const matched = preview.matches.find((m) => m.row === r.row),
      existing = matched && book.items.find((i) => i.id === matched.itemId)
    if (matched && !existing) throw Error('A matched product changed. Preview the import again.')
    if (existing) {
      if (options.updateExisting !== false) {
        const fields = r.provided || []
        for (const field of [
          'name',
          'code',
          'unit',
          'buy',
          'sell',
          'reorder',
          'vat',
          'raw',
          'returnable',
          'packs',
        ])
          if (fields.includes(field)) existing[field] = r[field]
      }
      continue
    }
    if (
      book.items.some((i) => (r.code && i.code === r.code) || i.name.toLowerCase() === r.name.toLowerCase())
    )
      throw Error('Products changed since preview. Preview the file again.')
    const { row, qty, provided, category, ...data } = r
    const item = { ...data, id: uid() } as Item
    const cat = book.cats.find((c) => c.name.toLowerCase() === String(category).toLowerCase())
    if (cat) item.cat = cat.id
    book.items.push(item)
    if (qty) opening.push({ item: item.id, qty, cost: r.buy })
  }
  if (opening.length) addTx(book, { type: 'opening', wh, lines: opening }, date)
}
export const previewProducts = previewImport
export const parseSpreadsheet = parseImportFile
export const IMPORT_HEADERS = [
  'Name',
  'Code',
  'Unit',
  'Buy',
  'Sell',
  'Opening qty',
  'Reorder',
  'VAT',
  'Raw material',
  'Returnable',
  'Pack name',
  'Pack size',
  'Pack price',
]
export function exportTemplate(format: 'csv' | 'xlsx' = 'xlsx') {
  const rows = [
    IMPORT_HEADERS,
    ['Example product', 'SKU001', 'pc', 50, 75, 0, 5, 'std', 'no', 'no', 'Box', 12, 900],
  ]
  if (format === 'csv')
    download(
      rows.map((r) => r.map((v) => '"' + String(v).replace(/"/g, '""') + '"').join(',')).join('\r\n'),
      'duka-products-template.csv',
      'text/csv;charset=utf-8',
    )
  else
    download(
      new Blob([workbookBytes([{ name: 'Products', rows }]) as BlobPart], {
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      }),
      'duka-products-template.xlsx',
    )
}
export type BackupPreview = {
  book: Book
  summary: { shop: string; products: number; transactions: number; contacts: number; locations: number }
  warnings: string[]
}
/** Validation preserves unknown extension fields, source IDs, sequence, voids and timestamps. */
export function previewBackup(text: string): BackupPreview {
  if (text.length > MAX_SIZE) throw Error('Backup exceeds 20 MB.')
  let input: any
  try {
    input = JSON.parse(text)
  } catch {
    throw Error('This is not valid JSON.')
  }
  if (
    !input ||
    typeof input !== 'object' ||
    Array.isArray(input) ||
    typeof input.shop !== 'string' ||
    !Array.isArray(input.items) ||
    !Array.isArray(input.tx) ||
    !Array.isArray(input.whs) ||
    !input.whs.length
  )
    throw Error('Not a Duka Books backup.')
  const assertIds = (rows: any[], label: string) => {
    const ids = new Set<string>()
    for (const r of rows) {
      if (!r || typeof r !== 'object' || typeof r.id !== 'string' || !r.id || ids.has(r.id))
        throw Error(`Invalid or duplicate ${label} ID.`)
      ids.add(r.id)
    }
    return ids
  }
  const items = assertIds(input.items, 'product'),
    whs = assertIds(input.whs, 'location')
  assertIds(input.tx, 'transaction')
  if (!Number.isInteger(input.seq) || input.seq < 0) throw Error('Invalid transaction sequence.')
  const types = new Set([
    'creditnote',
    'vanclose',
    'openbal',
    'sale',
    'purchase',
    'expense',
    'receipt',
    'supplierpay',
    'transfer',
    'adjust',
    'opening',
    'capital',
    'drawings',
    'payroll',
    'salarypay',
    'remit',
    'produce',
    'cashdiff',
    'journal',
  ])
  for (const t of input.tx) {
    if (!types.has(t.type) || !/^\d{4}-\d{2}-\d{2}$/.test(t.date) || !Number.isFinite(Date.parse(t.date)))
      throw Error('Invalid transaction type or date.')
    if (typeof t.no !== 'string') throw Error('Missing transaction reference.')
    for (const f of ['wh', 'from', 'to', 'van'])
      if (t[f] && !whs.has(t[f])) throw Error(`Unknown location in ${t.no}.`)
    for (const l of [...(t.lines || []), ...(t.mats || [])])
      if (l.item && !items.has(l.item)) throw Error(`Unknown product in ${t.no}.`)
    if (t.item && !items.has(t.item)) throw Error(`Unknown product in ${t.no}.`)
    if (t.out && !items.has(t.out)) throw Error(`Unknown output product in ${t.no}.`)
    for (const f of ['amount', 'qty', 'outQty', 'labour', 'overhead', 'wht'])
      if (t[f] != null && (typeof t[f] !== 'number' || !Number.isFinite(t[f])))
        throw Error(`Invalid ${f} in ${t.no}.`)
    for (const l of [...(t.lines || []), ...(t.mats || [])])
      for (const f of ['qty', 'cost', 'price', 'dr', 'cr', 'gross', 'net'])
        if (l[f] != null && (typeof l[f] !== 'number' || !Number.isFinite(l[f])))
          throw Error(`Invalid line ${f} in ${t.no}.`)
    if (t.type === 'journal') {
      const difference = (t.lines || []).reduce((a: number, l: any) => a + num(l.dr) - num(l.cr), 0)
      if (Math.abs(difference) > 0.01) throw Error(`Unbalanced journal ${t.no}.`)
    }
  }
  const walk = (v: any, depth = 0) => {
    if (depth > 80) throw Error('Backup nesting is too deep.')
    if (v && typeof v === 'object')
      for (const k of Object.keys(v)) {
        if (['__proto__', 'prototype', 'constructor'].includes(k)) throw Error('Unsafe backup property.')
        walk(v[k], depth + 1)
      }
    else if (typeof v === 'number' && !Number.isFinite(v)) throw Error('Invalid numeric value.')
  }
  walk(input)
  for (const k of [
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
  ])
    if (input[k] != null && !Array.isArray(input[k])) throw Error(`Invalid ${k} list.`)
  if (input.settings != null && (typeof input.settings !== 'object' || Array.isArray(input.settings)))
    throw Error('Invalid settings.')
  const book = norm(input)
  const R = replay(book)
  for (const e of R.J)
    if (e.lines.some((l: any) => !Number.isFinite(l.dr) || !Number.isFinite(l.cr)))
      throw Error('Backup contains invalid accounting amounts.')
  return {
    book,
    summary: {
      shop: book.shop,
      products: book.items.length,
      transactions: book.tx.length,
      contacts: book.contacts.length,
      locations: book.whs.length,
    },
    warnings: [
      'Restoring replaces all of your current books. Download a backup first.',
      ...(book.sample ? ['This backup contains sample records.'] : []),
    ],
  }
}
export function parseBackup(text: string): Book | null {
  try {
    return previewBackup(text).book
  } catch {
    return null
  }
}
