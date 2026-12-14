'use client'
import type { Book, RecordData } from './types'
import { itemById, num, payOpts } from './engine'

const esc = (s: unknown) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)
const money = (n: number) => num(n).toLocaleString('en-KE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

/** Receipt sized for a 58 mm or 80 mm thermal roll, printed through the browser. */
export function receiptHtml(b: Book, sale: RecordData, width: 58 | 80 = 58) {
  const s = b.settings,
    pays = Object.fromEntries(payOpts(b, 'Credit'))
  const lines = (sale.lines || []) as RecordData[]
  const total = lines.reduce((t, l) => t + num(l.qty) * num(l.price), 0)
  const paid =
    sale.pay === 'split'
      ? (sale.splits || []).map((x: RecordData) => `<tr><td>${esc(pays[x.pay] || x.pay)}</td><td class="r">${money(x.amount)}</td></tr>`).join('')
      : `<tr><td>${esc(sale.pay === 'deposit' ? 'Lipa Pole Pole' : pays[sale.pay] || sale.pay)}</td><td class="r">${money(total)}</td></tr>`
  const logo = String(s.logo || '')
  return `<!doctype html><html><head><meta charset="utf-8"><title>Receipt ${esc(sale.no)}</title><style>
@page{size:${width}mm auto;margin:0}
*{box-sizing:border-box}
body{width:${width}mm;margin:0;padding:3mm ${width === 58 ? 2 : 4}mm;font:${width === 58 ? 11 : 12}px/1.35 'Courier New',monospace;color:#000}
h1{font-size:1.25em;margin:0;text-align:center}
.c{text-align:center}.r{text-align:right;white-space:nowrap}
table{width:100%;border-collapse:collapse}td{vertical-align:top;padding:1px 0}
hr{border:0;border-top:1px dashed #000;margin:2mm 0}
.t td{font-weight:bold;font-size:1.15em}
img{display:block;max-width:60%;max-height:18mm;margin:0 auto 1mm}
@media screen{body{margin:10px auto;box-shadow:0 0 6px #0003}button{display:block;margin:8px auto;padding:8px 14px}}
@media print{button{display:none}}
</style></head><body>
${/^data:image\/(png|jpeg|webp);base64,[a-z0-9+/=]+$/i.test(logo) ? `<img src="${logo}" alt="">` : ''}
<h1>${esc(b.shop)}</h1>
<div class="c">${[s.address, s.phone, s.pin && 'PIN ' + s.pin].filter(Boolean).map(esc).join('<br>')}</div>
<hr>
<table><tr><td>Receipt</td><td class="r">${esc(sale.no)}</td></tr>
<tr><td>Date</td><td class="r">${esc(new Date(sale.ts || Date.now()).toLocaleString('en-KE', { dateStyle: 'short', timeStyle: 'short' }))}</td></tr>
${sale.customer && sale.customer !== 'Walk-in' ? `<tr><td>Customer</td><td class="r">${esc(sale.customer)}</td></tr>` : ''}</table>
<hr>
<table>${lines
    .map((l) => {
      const it = itemById(b, l.item)
      return `<tr><td colspan="2">${esc(it?.name || 'Item')}</td></tr><tr><td>&nbsp;${esc(l.qty)} ${esc(it?.unit || '')} × ${money(l.price)}</td><td class="r">${money(num(l.qty) * num(l.price))}</td></tr>`
    })
    .join('')}</table>
<hr>
<table class="t"><tr><td>TOTAL KES</td><td class="r">${money(total)}</td></tr></table>
<table>${paid}${sale.mpesaRef ? `<tr><td>M-Pesa code</td><td class="r">${esc(sale.mpesaRef)}</td></tr>` : ''}${sale.cu ? `<tr><td>CU (eTIMS)</td><td class="r">${esc(sale.cu)}</td></tr>` : ''}</table>
<hr>
<div class="c">${esc(s.receiptFooter || 'Asante kwa kununua! Thank you.')}</div>
<button onclick="window.print()">Print</button>
<script>window.addEventListener('load',function(){setTimeout(function(){window.print()},250)})</script>
</body></html>`
}

export function printReceipt(b: Book, sale: RecordData) {
  const width = Number(b.settings.receiptWidth) === 80 ? 80 : 58
  const w = window.open('', '_blank', `width=${width === 58 ? 300 : 400},height=640`)
  if (!w) throw Error('Allow pop-ups for this site to print receipts.')
  w.document.open()
  w.document.write(receiptHtml(b, sale, width))
  w.document.close()
}
