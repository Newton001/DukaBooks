import { Book, Report, RecordData } from './types'
import { allReports, ReportFilters } from './reports'
import { todayStr, itemById, replay } from './engine'
export function download(data: BlobPart | Blob, filename: string, type = 'application/octet-stream') {
  const blob = data instanceof Blob ? data : new Blob([data], { type })
  const url = URL.createObjectURL(blob),
    a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 10000)
}
const safeName = (s: string) => s.replace(/[^a-z0-9 _.-]/gi, '_').slice(0, 100) || 'Duka Books'
export function exportBackup(book: Book) {
  download(JSON.stringify(book, null, 2), `${safeName(book.shop)}-${todayStr()}.json`, 'application/json')
}
export const backup = exportBackup
export function reportText(report: Report) {
  return [
    report.title || '',
    report.sub || '',
    report.cols.map((c) => c.t).join('\t'),
    ...report.rows.map((r) => r.c.join('\t')),
    ...(report.notes || []),
  ].join('\n')
}
export async function copyReport(report: Report) {
  if (!navigator.clipboard) throw Error('Clipboard unavailable. Use the download option.')
  await navigator.clipboard.writeText(reportText(report))
}
const csvCell = (v: unknown) => '"' + String(v ?? '').replace(/"/g, '""') + '"'
export function exportCSV(report: Report, filename?: string) {
  download(
    '\ufeff' +
      [report.cols.map((c) => c.t), ...report.rows.map((r) => r.c)]
        .map((r) => r.map((v) => csvCell(typeof v === 'string' && /^[=+@-]/.test(v) ? "'" + v : v)).join(','))
        .join('\r\n'),
    filename || `${safeName(report.title || 'Report')}.csv`,
    'text/csv;charset=utf-8',
  )
}
const enc = new TextEncoder()
const xml = (v: unknown) =>
  String(v ?? '')
    .replace(
      /[<>&"']/g,
      (c) =>
        (
          ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' }) as Record<string, string>
        )[c],
    )
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, '')
const crcTable = Array.from({ length: 256 }, (_, n) => {
  for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1
  return n >>> 0
})
function crc32(bytes: Uint8Array) {
  let c = 0xffffffff
  for (const b of bytes) c = crcTable[(c ^ b) & 255] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}
function join(chunks: Uint8Array[]) {
  const out = new Uint8Array(chunks.reduce((a, c) => a + c.length, 0))
  let n = 0
  chunks.forEach((c) => {
    out.set(c, n)
    n += c.length
  })
  return out
}
function header(size: number) {
  const a = new Uint8Array(size),
    v = new DataView(a.buffer)
  return {
    a,
    w: (p: number, n: number, len = 4) => (len === 2 ? v.setUint16(p, n, true) : v.setUint32(p, n, true)),
  }
}
/** Standards-compliant uncompressed ZIP keeps XLSX export dependency-free. */
export function zipFiles(files: { name: string; data: string | Uint8Array }[]): Uint8Array {
  const chunks: Uint8Array[] = [],
    central: Uint8Array[] = []
  let offset = 0
  for (const file of files) {
    const name = enc.encode(file.name),
      data = typeof file.data === 'string' ? enc.encode(file.data) : file.data,
      crc = crc32(data),
      h = header(30)
    h.w(0, 0x04034b50)
    h.w(4, 20, 2)
    h.w(14, crc)
    h.w(18, data.length)
    h.w(22, data.length)
    h.w(26, name.length, 2)
    chunks.push(h.a, name, data)
    const c = header(46)
    c.w(0, 0x02014b50)
    c.w(4, 20, 2)
    c.w(6, 20, 2)
    c.w(16, crc)
    c.w(20, data.length)
    c.w(24, data.length)
    c.w(28, name.length, 2)
    c.w(42, offset)
    central.push(c.a, name)
    offset += 30 + name.length + data.length
  }
  const cd = join(central),
    end = header(22)
  end.w(0, 0x06054b50)
  end.w(8, files.length, 2)
  end.w(10, files.length, 2)
  end.w(12, cd.length)
  end.w(16, offset)
  return join([...chunks, cd, end.a])
}
const colName = (n: number): string =>
  n < 26 ? String.fromCharCode(65 + n) : colName(Math.floor(n / 26) - 1) + String.fromCharCode(65 + (n % 26))
export type WorkbookSheet = { name: string; rows: (string | number)[][] }
export function workbookBytes(sheets: WorkbookSheet[]): Uint8Array {
  const names = new Set<string>()
  const titles = sheets.map((s, i) => {
    const base = s.name.replace(/[\\/?*\[\]:]/g, ' ').slice(0, 27) || 'Sheet'
    let n = base,
      k = 1
    while (names.has(n.toLowerCase())) n = base + ' ' + ++k
    names.add(n.toLowerCase())
    return n
  })
  const files = [
    {
      name: '[Content_Types].xml',
      data: `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>`,
    },
    {
      name: '_rels/.rels',
      data: '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>',
    },
    {
      name: 'xl/workbook.xml',
      data: `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${titles.map((t, i) => `<sheet name="${xml(t)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`,
    },
    {
      name: 'xl/_rels/workbook.xml.rels',
      data: `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}</Relationships>`,
    },
    ...sheets.map((s, i) => ({
      name: `xl/worksheets/sheet${i + 1}.xml`,
      data: `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${s.rows
        .map(
          (r, ri) =>
            `<row r="${ri + 1}">${r
              .map((c, ci) => {
                const a = colName(ci) + (ri + 1)
                return typeof c === 'number' && Number.isFinite(c)
                  ? `<c r="${a}"><v>${c}</v></c>`
                  : `<c r="${a}" t="inlineStr"><is><t xml:space="preserve">${xml(c)}</t></is></c>`
              })
              .join('')}</row>`,
        )
        .join('')}</sheetData></worksheet>`,
    })),
  ]
  return zipFiles(files)
}
function reportSheet(report: Report, book?: Book): WorkbookSheet {
  return {
    name: report.title || 'Report',
    rows: [
      ...(book
        ? [[book.shop], [book.settings.pin || '', book.settings.phone || ''], [book.settings.address || '']]
        : []),
      [report.title || ''],
      [report.sub || ''],
      report.cols.map((c) => c.t),
      ...report.rows.map((r) => r.c),
      ...(report.notes || []).map((s: string) => [s]),
    ],
  }
}
export function exportXLSX(report: Report, book?: Book) {
  const bytes = workbookBytes([reportSheet(report, book)])
  download(
    new Blob([bytes as BlobPart], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    }),
    `${safeName(report.title || 'Report')}.xlsx`,
  )
}
export function exportAllXLSX(book: Book, filters: ReportFilters = {}) {
  const bytes = workbookBytes(allReports(book, filters).map((x) => reportSheet(x.report, book)))
  download(
    new Blob([bytes as BlobPart], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    }),
    `${safeName(book.shop)}-all-reports.xlsx`,
  )
}
/** A real paginated PDF download, with repeated business/report header. */
export function pdfBytes(book: Book, report: Report): Uint8Array {
  const ascii = (s: string) => s.normalize('NFKD').replace(/[^\x20-\x7e]/g, '-')
  const literal = (s: string) => ascii(s).replace(/[\\()]/g, '\\$&')
  const width = Math.max(842, report.cols.length * 88),
    height = 595,
    usable = width - 64,
    maxChars = Math.floor(usable / 5.1),
    colWidth = Math.max(8, Math.floor(maxChars / Math.max(1, report.cols.length)))
  const format = (cells: (string | number)[]) =>
    cells
      .map((c) =>
        String(c ?? '')
          .slice(0, colWidth - 1)
          .padEnd(colWidth, ' '),
      )
      .join('')
  const lines: string[] = []
  for (const r of report.rows) {
    const vals = r.c.map((c) => String(c ?? ''))
    const count = Math.max(1, ...vals.map((v) => Math.ceil(v.length / (colWidth - 1))))
    for (let i = 0; i < count; i++)
      lines.push(format(vals.map((v) => v.slice(i * (colWidth - 1), (i + 1) * (colWidth - 1)))))
  }
  for (const note of report.notes || []) {
    for (let i = 0; i < note.length; i += maxChars) lines.push(note.slice(i, i + maxChars))
  }
  const pages = Math.max(1, Math.ceil(lines.length / 37)),
    objects: string[] = ['', '']
  for (let p = 0; p < pages; p++) {
    const head = [
      book.shop,
      [book.settings.pin && 'PIN ' + book.settings.pin, book.settings.phone, book.settings.address]
        .filter(Boolean)
        .join(' | '),
      report.title || 'Report',
      report.sub || '',
      format(report.cols.map((c) => c.t)),
    ]
    const text = [...head, ...lines.slice(p * 37, (p + 1) * 37), `Page ${p + 1} of ${pages} | Duka Books`]
    const stream =
      `BT /F1 9 Tf 32 ${height - 35} Td 13 TL ` +
      text.map((s, i) => `${i ? 'T* ' : ''}(${literal(s)}) Tj`).join('\n') +
      ' ET'
    const pageId = objects.length + 1,
      contentId = pageId + 1
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${width} ${height}] /Resources << /Font << /F1 ${3 + pages * 2} 0 R >> >> /Contents ${contentId} 0 R >>`,
      `<< /Length ${enc.encode(stream).length} >>\nstream\n${stream}\nendstream`,
    )
  }
  objects[0] = '<< /Type /Catalog /Pages 2 0 R >>'
  objects[1] = `<< /Type /Pages /Count ${pages} /Kids [${Array.from({ length: pages }, (_, i) => `${3 + i * 2} 0 R`).join(' ')}] >>`
  objects.push('<< /Type /Font /Subtype /Type1 /BaseFont /Courier >>')
  let doc = '%PDF-1.4\n',
    offsets = [0]
  objects.forEach((o, i) => {
    offsets.push(enc.encode(doc).length)
    doc += `${i + 1} 0 obj\n${o}\nendobj\n`
  })
  const start = enc.encode(doc).length
  doc +=
    `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n` +
    offsets
      .slice(1)
      .map((n) => String(n).padStart(10, '0') + ' 00000 n \n')
      .join('') +
    `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${start}\n%%EOF`
  return enc.encode(doc)
}
export function exportPDF(book: Book, report: Report) {
  download(
    new Blob([pdfBytes(book, report) as BlobPart], { type: 'application/pdf' }),
    `${safeName(report.title || 'Report')}.pdf`,
  )
}
/** Browser print retains private encoded logo and full Unicode, and offers Save as PDF. */
export function printReport(book: Book, report: Report) {
  const w = window.open('', '_blank')
  if (!w) throw Error('Allow pop-ups to print.')
  const logo = String(book.settings.logo || '')
  w.document.write(
    `<!doctype html><html><head><title>${xml(report.title)}</title><style>body{font:12px Arial;color:#16211d;padding:24px}h1{color:#1f6f4f}table{width:100%;border-collapse:collapse}td,th{padding:7px;border-bottom:1px solid #ddd;text-align:left}thead{display:table-header-group}.total{font-weight:bold}img{max-width:130px;max-height:70px}@media print{button{display:none}}</style></head><body>${/^data:image\/(png|jpeg|webp);base64,[a-z0-9+/=]+$/i.test(logo) ? `<img src="${logo}" alt="Business logo">` : ''}<h1>${xml(book.shop)}</h1><p>${xml([book.settings.pin, book.settings.phone, book.settings.address].filter(Boolean).join(' · '))}</p><h2>${xml(report.title)}</h2><p>${xml(report.sub)}</p><table><thead><tr>${report.cols.map((c) => `<th>${xml(c.t)}</th>`).join('')}</tr></thead><tbody>${report.rows.map((r) => `<tr class="${r.k === 'total' ? 'total' : ''}">${r.c.map((c) => `<td>${xml(c)}</td>`).join('')}</tr>`).join('')}</tbody></table>${(report.notes || []).map((n: string) => `<p>${xml(n)}</p>`).join('')}<button onclick="window.print()">Print / Save as PDF</button></body></html>`,
  )
  w.document.close()
  w.focus()
}
export function invoiceReport(book: Book, tx: RecordData): Report {
  const R = replay(book)
  return {
    title:
      (tx.type === 'creditnote' ? 'Credit note ' : tx.type === 'quote' ? 'Quotation ' : 'Invoice ') +
      (tx.no || ''),
    sub: [tx.date, tx.customer, tx.due && 'Due ' + tx.due, tx.cu && 'CU ' + tx.cu]
      .filter(Boolean)
      .join(' · '),
    cols: [{ t: 'Product' }, { t: 'Quantity' }, { t: 'Unit price' }, { t: 'Amount' }],
    rows: [
      ...(tx.lines || []).map((l: any) => ({
        c: [itemById(book, l.item)?.name || l.item, l.qty, l.price, l.qty * l.price],
      })),
      {
        k: 'total',
        c: [
          'Total',
          '',
          '',
          R.der[tx.id]?.total ?? (tx.lines || []).reduce((a: number, l: any) => a + l.qty * l.price, 0),
        ],
      },
    ],
    notes: [
      tx.note || '',
      tx.pay === 'credit' ? 'Payment is due as agreed.' : 'Payment method: ' + (tx.pay || 'Not specified'),
    ],
  }
}
/** Delivery note: what was handed over, without prices, with space for both signatures. */
export function deliveryNote(book: Book, tx: RecordData): Report {
  const c = book.contacts.find((x) => x.name === tx.customer)
  return {
    title: 'Delivery note DN-' + (tx.no || ''),
    sub: [tx.date, 'For ' + (tx.customer || 'Walk-in'), c?.phone, c?.address, 'Invoice ' + tx.no].filter(Boolean).join(' · '),
    cols: [{ t: 'Product' }, { t: 'Code' }, { t: 'Quantity' }, { t: 'Unit' }, { t: 'Received (tick)' }],
    rows: (tx.lines || []).map((l: any) => {
      const it = itemById(book, l.item)
      return { c: [it?.name || l.item, it?.code || '', l.qty, it?.unit || '', '[   ]'] }
    }),
    notes: [
      'Delivered by: ______________________   Signature: ____________   Date: __________',
      'Received in good order by: ______________________   Signature: ____________   Date: __________',
      tx.note || '',
    ],
  }
}
export function exportInvoice(book: Book, tx: RecordData) {
  exportPDF(book, invoiceReport(book, tx))
}
export function exportPayslip(book: Book, month: string, line: RecordData) {
  exportPDF(book, {
    title: 'Payslip · ' + (line.name || line.emp || ''),
    sub: month + ' · KSh',
    cols: [{ t: 'Description' }, { t: 'Amount' }],
    rows: ['gross', 'nssf', 'shif', 'hl', 'paye', ...(Number(line.adv) ? ['adv'] : []), 'net', 'ernssf', 'erhl'].map((k) => ({
      k: k === 'net' ? 'total' : undefined,
      c: [
        (
          {
            gross: 'Gross pay',
            nssf: 'NSSF',
            shif: 'SHIF',
            hl: 'Housing levy',
            paye: 'PAYE',
            adv: 'Salary advance recovered',
            net: 'Net pay',
            ernssf: 'Employer NSSF',
            erhl: 'Employer housing levy',
          } as Record<string, string>
        )[k],
        line[k] || 0,
      ],
    })),
    notes: ['Source payroll formulas; verify statutory rates independently.'],
  })
}
