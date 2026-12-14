'use client'
import JsBarcode from 'jsbarcode'
import type { Book, RecordData } from './types'
import { num } from './engine'

/* Barcode labels: EAN-13 when the code is a valid 13-digit EAN, Code 128 otherwise.
   Printed through the browser on an A4 label sheet or a label-printer roll. */

export const LABEL_FORMATS: [string, string][] = [
  ['a4-24', 'A4 sheet · 24 labels (70 × 37 mm)'],
  ['a4-40', 'A4 sheet · 40 labels (52 × 29 mm)'],
  ['roll-50', 'Label printer roll · 50 × 25 mm'],
  ['roll-38', 'Label printer roll · 38 × 25 mm'],
]

/** EAN-13 check digit for the first 12 digits. */
export function ean13Check(d12: string) {
  const sum = [...d12].reduce((s, c, i) => s + Number(c) * (i % 2 ? 3 : 1), 0)
  return String((10 - (sum % 10)) % 10)
}
export const isEan13 = (code: string) => /^\d{13}$/.test(code) && ean13Check(code.slice(0, 12)) === code[12]

/** New in-store codes (EAN-13, prefix 20 = reserved for internal use), unique in the book. */
export function newCodes(b: Book, count: number) {
  const used = new Set(b.items.map((i) => String(i.code || '')))
  let seq = num(b.settings.barcodeSeq) || 1
  const out: string[] = []
  while (out.length < count) {
    const d12 = '20' + String(seq++).padStart(10, '0')
    const code = d12 + ean13Check(d12)
    if (!used.has(code)) out.push(code)
  }
  return { codes: out, next: seq }
}

function barcodeSvg(code: string, height: number, small: boolean) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  JsBarcode(svg, code, {
    format: isEan13(code) ? 'EAN13' : 'CODE128',
    height,
    width: small ? 1.2 : 1.5,
    margin: 0,
    fontSize: small ? 11 : 13,
    textMargin: 1,
    displayValue: true,
  })
  svg.setAttribute('preserveAspectRatio', 'xMidYMid meet')
  return svg.outerHTML
}
const esc = (s: unknown) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)

export function labelsHtml(b: Book, picks: { item: RecordData; copies: number; price: number }[], format: string, showPrice: boolean) {
  const roll = format.startsWith('roll'),
    small = format === 'a4-40' || format === 'roll-38'
  const size =
    format === 'a4-24' ? { w: 70, h: 37 } : format === 'a4-40' ? { w: 52, h: 29.7 } : format === 'roll-50' ? { w: 50, h: 25 } : { w: 38, h: 25 }
  const labels: string[] = []
  for (const p of picks) {
    const code = String(p.item.code || '')
    if (!code) continue
    const svg = barcodeSvg(code, small ? 26 : 34, small)
    for (let i = 0; i < Math.max(0, Math.min(500, p.copies)); i++)
      labels.push(
        `<div class="l"><div class="n">${esc(p.item.name)}</div>${showPrice ? `<div class="p">KES ${esc(num(p.price).toLocaleString('en-KE'))}</div>` : ''}<div class="b">${svg}</div></div>`,
      )
  }
  const page = roll
    ? `@page{size:${size.w}mm ${size.h}mm;margin:0}.sheet{display:block}.l{page-break-after:always}`
    : `@page{size:A4;margin:${format === 'a4-24' ? '0 0' : '10.5mm 0'}}.sheet{display:grid;grid-template-columns:repeat(${format === 'a4-24' ? 3 : 4},${size.w}mm);justify-content:center}`
  return `<!doctype html><html><head><meta charset="utf-8"><title>Labels · ${esc(b.shop)}</title><style>
*{box-sizing:border-box}body{margin:0;font:11px Arial,sans-serif;color:#000}
${page}
.l{width:${size.w}mm;height:${size.h}mm;padding:1.5mm 2mm;display:flex;flex-direction:column;align-items:center;justify-content:center;overflow:hidden;text-align:center}
.n{font-weight:bold;font-size:${small ? 9 : 11}px;line-height:1.15;max-height:2.4em;overflow:hidden}
.p{font-size:${small ? 10 : 13}px;font-weight:bold;margin:.3mm 0}
.b{width:100%;flex:1;min-height:0;display:flex;align-items:center;justify-content:center}.b svg{max-width:100%;max-height:100%;height:auto}
@media screen{body{background:#eee}.sheet{background:#fff;margin:10px auto;width:fit-content}.l{outline:1px dashed #ccc}.bar{text-align:center;padding:8px}}
@media print{.bar{display:none}}
</style></head><body><div class="bar"><button onclick="window.print()">Print ${labels.length} label(s)</button></div><div class="sheet">${labels.join('')}</div></body></html>`
}

export function printLabels(b: Book, picks: { item: RecordData; copies: number; price: number }[], format: string, showPrice: boolean) {
  const w = window.open('', '_blank', 'width=900,height=800')
  if (!w) throw Error('Allow pop-ups for this site to print labels.')
  w.document.open()
  w.document.write(labelsHtml(b, picks, format, showPrice))
  w.document.close()
}
