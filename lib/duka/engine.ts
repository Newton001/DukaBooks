import { Book, RecordData, Replay } from './types'
export const num = (v: any) => {
  const n = parseFloat(v)
  return Number.isFinite(n) ? n : 0
}
export const r2 = (n: number) => Math.round(n * 100) / 100
export const n2 = (n: number) => r2(n).toLocaleString('en-KE', { maximumFractionDigits: 2 })
export const fmt = (n: number) => `${n < 0 ? '-' : ''}KES ${Math.abs(Math.round(n)).toLocaleString('en-KE')}`
export const fmt2 = (n: number) => 'KES ' + n2(n)
export const qf = (n: number) => String(r2(n))
export const uid = () => 'i' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8)
export const ymd = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
export const todayStr = () => ymd(new Date())
export const parse = (s: string) =>
  new Date(Number(s.slice(0, 4)), Number(s.slice(5, 7)) - 1, Number(s.slice(8, 10)))
export const addDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n)
export const addDaysStr = (s: string, n: number) => ymd(addDays(parse(s), n))
export const monthStart = () => todayStr().slice(0, 7) + '-01'
export const curMonth = () => todayStr().slice(0, 7)
export const label = (s: string) =>
  s ? parse(s).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) : ''
export const mname = (s: string) =>
  parse(s + '-01').toLocaleDateString('en-GB', { month: 'short', year: 'numeric' })
export const daysBetween = (a: string, b: string) => Math.round((+parse(b) - +parse(a)) / 864e5)
export const dueOn = (s: string) =>
  new Date(Number(s.slice(0, 4)), Number(s.slice(5, 7)), 20).toLocaleDateString('en-GB')
export const EXP: RecordData = {
  rent: ['6000', 'Rent'],
  wages: ['6010', 'Wages'],
  power: ['6020', 'Electricity and water'],
  transport: ['6030', 'Transport'],
  licence: ['6040', 'Licences and KRA'],
  airtime: ['6050', 'Airtime and internet'],
  other: ['6090', 'Other expenses'],
}
export const ACC: Record<string, string> = {
  '1000': 'Cash',
  '1010': 'M-Pesa',
  '1020': 'Bank',
  '1100': 'Debtors',
  '1150': 'Salesman shortages',
  '1160': 'Staff salary advances',
  '1200': 'Inventory',
  '1350': 'Withholding tax credit',
  '1500': 'Fixed assets (equipment, furniture, vehicles)',
  '1590': 'Accumulated depreciation',
  '2000': 'Creditors',
  '2110': 'PAYE payable',
  '2120': 'NSSF payable',
  '2130': 'SHIF payable',
  '2140': 'Housing Levy payable',
  '2150': 'Net salaries payable',
  '2200': 'Customer deposits (Lipa Pole Pole)',
  '2300': 'Loans payable',
  '3000': 'Owner’s capital',
  '3100': 'Owner’s drawings',
  '4000': 'Sales',
  '4900': 'Forfeited lay-by deposits',
  '4910': 'Gain on sale of assets',
  '5000': 'Cost of goods sold',
  '5100': 'Stock losses',
  '5300': 'Production labour and overhead applied',
  '6095': 'Cash over or short',
  '6100': 'Salaries and wages',
  '6110': 'Employer NSSF',
  '6120': 'Employer Housing Levy',
  '6200': 'Loan interest',
  '6300': 'Depreciation',
  '6310': 'Loss on sale of assets',
}
Object.values(EXP).forEach((e: any) => (ACC[e[0]] = e[1]))
export const COA_TYPES = [
  ['ca', 'Current asset'],
  ['fa', 'Fixed asset'],
  ['cl', 'Current liability'],
  ['ll', 'Long-term liability'],
  ['eq', 'Equity'],
  ['inc', 'Other income'],
  ['cos', 'Cost of sales'],
  ['exp', 'Expense'],
]
export const PFX: Record<string, string> = {
  creditnote: 'CN',
  vanclose: 'V',
  openbal: 'OB',
  sale: 'S',
  purchase: 'P',
  expense: 'E',
  receipt: 'R',
  supplierpay: 'SP',
  transfer: 'T',
  adjust: 'A',
  opening: 'O',
  capital: 'C',
  drawings: 'D',
  payroll: 'PR',
  salarypay: 'SA',
  remit: 'RM',
  produce: 'MF',
  cashdiff: 'CD',
  journal: 'J',
  laydep: 'LD',
  layrefund: 'LR',
  loan: 'L',
  loanpay: 'LP',
  preturn: 'SR',
  count: 'SC',
  asset: 'FA',
  depr: 'DP',
  assetsale: 'FD',
  advance: 'AD',
}
export function norm(s: any): Book {
  ;[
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
    'laybys',
    'recurring',
    'recs',
    'agreements',
    'porders',
    'recurringExp',
    'yearEnds',
  ].forEach((k) => {
    if (!Array.isArray(s[k])) s[k] = []
  })
  s.settings = s.settings || {}
  return s
}
export const blank = (): Book =>
  norm({ shop: 'My Duka', sample: false, seq: 0, whs: [{ id: 'w1', name: 'Shop' }], items: [], tx: [] })
export function S(s: Book) {
  return {
    pexc: false,
    phone: '',
    pin: '',
    address: '',
    reorder: 5,
    pay: 'cash',
    wh: s.whs[0]?.id,
    tax: 'none',
    totRate: 1,
    vatRate: 16,
    vatRed: 8,
    cuInv: false,
    cuBill: false,
    lock: '',
    ...s.settings,
  }
}
export const accounts = (s: Book): Record<string, string> => ({
  ...ACC,
  ...Object.fromEntries(s.payaccs.map((p) => [p.code, p.name])),
  ...Object.fromEntries(s.coa.map((p) => [p.code, p.name])),
})
export const coaOf = (s: Book, type: string) => s.coa.filter((a) => a.type === type)
export const payOpts = (s: Book, credit?: string) => [
  ['cash', 'Cash'],
  ['mpesa', 'M-Pesa'],
  ['bank', 'Bank'],
  ...s.payaccs.map((p) => [p.id, p.name]),
  ...(credit ? [['credit', credit]] : []),
]
export const payAcc = (s: Book, p: string) =>
  ({
    cash: '1000',
    mpesa: '1010',
    bank: '1020',
    credit: '1100',
    deposit: '2200',
    ...Object.fromEntries(s.payaccs.map((a) => [a.id, a.code])),
  })[p]
export const cashCodes = (s: Book) => ['1000', '1010', '1020', ...s.payaccs.map((p) => p.code)]
export const cashSum = (s: Book, fn: (a: string) => number) => cashCodes(s).reduce((a, c) => a + fn(c), 0)
export const itemById = (s: Book, id: string) => s.items.find((i) => i.id === id)
export const whName = (s: Book, id: string) => s.whs.find((w) => w.id === id)?.name || id
export const contactByName = (s: Book, n: string) =>
  s.contacts.find((c) => c.name.toLowerCase() === (n || '').toLowerCase())
export const priceOf = (it: RecordData, tier?: string) =>
  tier && it.prices?.[tier] != null ? num(it.prices[tier]) : num(it.sell)
export const vatRateOf = (s: Book, it: RecordData) =>
  S(s).tax === 'vat' && S(s).pexc ? (it.vat === 'std' ? S(s).vatRate : it.vat === 'red' ? S(s).vatRed : 0) : 0
export const toInc = (s: Book, it: RecordData, v: number) => r2(v * (1 + vatRateOf(s, it) / 100))
export const fromInc = (s: Book, it: RecordData, v: number) => r2(v / (1 + vatRateOf(s, it) / 100))
export const catAcc = (id: string, s: Book) => {
  const c = s.cats.find((c) => c.id === itemById(s, id)?.cat)
  return c ? { inc: c.inc, cos: c.cos } : { inc: '4000', cos: '5000' }
}
export function lockCheck(s: Book, date: string) {
  if (s.settings.lock && date <= s.settings.lock)
    throw Error('This date is in a closed period. Reopen it in Settings first.')
}
export function addTx(s: Book, tx: RecordData, date = todayStr()): any {
  lockCheck(s, date)
  s.seq = (s.seq || 0) + 1
  const x = {
    ...tx,
    id: uid(),
    ts: Date.now(),
    no: (PFX[tx.type] || 'T') + String(s.seq).padStart(4, '0'),
    date,
  }
  s.tx.push(x as any)
  return x
}
export function replay(s: Book): Replay {
  const stock: RecordData = {},
    avg: RecordData = {},
    qty: RecordData = {},
    J: RecordData[] = [],
    deb: RecordData = {},
    cred: RecordData = {},
    debQ: RecordData = {},
    credQ: RecordData = {},
    der: RecordData = {},
    moves: RecordData[] = [],
    layPaid: RecordData = {},
    loans: RecordData = {}
  let cur: any
  s.items.forEach((i) => {
    stock[i.id] = Object.fromEntries(s.whs.map((w) => [w.id, 0]))
    avg[i.id] = 0
    qty[i.id] = 0
  })
  const bump = (i: string, w: string, q: number) => {
    if (stock[i]) stock[i][w] = (stock[i][w] || 0) + q
  }
  const recv = (i: string, w: string, q: number, c: number) => {
    if (!stock[i]) return
    const t = qty[i]
    avg[i] = t > 0 ? (t * avg[i] + q * c) / (t + q) : c
    qty[i] += q
    bump(i, w, q)
    moves.push({
      k: cur.type,
      date: cur.date,
      no: cur.no,
      item: i,
      wh: w,
      q,
      cost: c,
      avg: avg[i],
      p: cur.supplier || '',
    })
  }
  const je = (tx: any, memo: string, lines: any[]) =>
    J.push({
      date: tx.date,
      no: tx.no,
      memo,
      lines: lines
        .map((l) => ({ acc: l[0], dr: r2(l[1] || 0), cr: r2(l[2] || 0) }))
        .filter((l) => l.dr || l.cr),
    })
  const pa = (p: string, c: string) => (p === 'credit' ? c : payAcc(s, p))
  const clear = (Q: RecordData, n: string, a: number) => {
    const q = Q[n] || []
    while (a > 0 && q.length) {
      const p = Math.min(a, q[0].amt)
      q[0].amt -= p
      a -= p
      if (q[0].amt <= 0) q.shift()
    }
  }
  for (const tx of s.tx) {
    if (tx.void) continue
    cur = tx
    let t = 0,
      c = 0
    const ls = tx.lines || []
    switch (tx.type) {
      case 'opening':
        ls.forEach((l: any) => {
          recv(l.item, tx.wh, l.qty, l.cost)
          t += l.qty * l.cost
        })
        je(tx, 'Opening stock', [
          ['1200', t, 0],
          ['3000', 0, t],
        ])
        break
      case 'capital':
        je(tx, 'Capital introduced', [
          [payAcc(s, tx.pay), tx.amount, 0],
          ['3000', 0, tx.amount],
        ])
        break
      case 'drawings':
        je(tx, 'Owner drawings', [
          ['3100', tx.amount, 0],
          [payAcc(s, tx.pay), 0, tx.amount],
        ])
        break
      case 'purchase':
        ls.forEach((l: any) => {
          recv(l.item, tx.wh, l.qty, l.cost)
          t += l.qty * l.cost
        })
        je(tx, 'Purchase from ' + tx.supplier, [
          ['1200', t, 0],
          [pa(tx.pay, '2000'), 0, t],
        ])
        if (tx.pay === 'credit') {
          cred[tx.supplier] = (cred[tx.supplier] || 0) + t
          ;(credQ[tx.supplier] ??= []).push({ date: tx.date, amt: t })
        }
        der[tx.id] = { total: t }
        break
      case 'sale':
      case 'creditnote': {
        const sg = tx.type === 'sale' ? 1 : -1,
          rv: RecordData = {},
          cg: RecordData = {}
        ls.forEach((l: any) => {
          const ac = catAcc(l.item, s),
            v = l.qty * l.price,
            cost = avg[l.item] || 0,
            cc = l.qty * cost
          t += v
          c += cc
          rv[ac.inc] = (rv[ac.inc] || 0) + v
          cg[ac.cos] = (cg[ac.cos] || 0) + cc
          if (sg === 1) {
            moves.push({
              k: 'sale',
              date: tx.date,
              no: tx.no,
              item: l.item,
              wh: tx.wh,
              q: -l.qty,
              cost,
              avg: cost,
              p: tx.customer || 'Walk-in',
            })
            bump(l.item, tx.wh, -l.qty)
            qty[l.item] -= l.qty
          } else recv(l.item, tx.wh, l.qty, cost)
        })
        // A split sale debits each paying account for its share; any rounding sits on the first.
        const paid: any[] =
          sg === 1 && Array.isArray(tx.splits) && tx.splits.length
            ? tx.splits.map((x: any, i: number) => [
                payAcc(s, x.pay),
                num(x.amount) +
                  (i === 0 ? t - tx.splits.reduce((a: number, y: any) => a + num(y.amount), 0) : 0),
                0,
              ])
            : [[pa(tx.pay, '1100'), t, 0]]
        const lines =
          sg === 1
            ? [
                ...paid,
                ...Object.keys(rv).map((k) => [k, 0, rv[k]]),
                ...Object.keys(cg).map((k) => [k, cg[k], 0]),
                ['1200', 0, c],
              ]
            : [
                ...Object.keys(rv).map((k) => [k, rv[k], 0]),
                [pa(tx.pay, '1100'), 0, t],
                ['1200', c, 0],
                ...Object.keys(cg).map((k) => [k, 0, cg[k]]),
              ]
        je(tx, (sg === 1 ? 'Sale to ' : 'Credit note to ') + (tx.customer || 'Walk-in'), lines)
        if (tx.pay === 'credit') {
          deb[tx.customer] = (deb[tx.customer] || 0) + sg * t
          if (sg === 1) (debQ[tx.customer] ??= []).push({ date: tx.date, amt: t })
          else clear(debQ, tx.customer, t)
        }
        der[tx.id] = { total: t, cogs: c }
        break
      }
      case 'openbal':
        if (tx.party === 'customer') {
          je(tx, 'Opening balance: ' + tx.name, [
            ['1100', tx.amount, 0],
            ['3000', 0, tx.amount],
          ])
          deb[tx.name] = (deb[tx.name] || 0) + tx.amount
          ;(debQ[tx.name] ??= []).push({ date: tx.date, amt: tx.amount })
        } else {
          je(tx, 'Opening balance: ' + tx.name, [
            ['3000', tx.amount, 0],
            ['2000', 0, tx.amount],
          ])
          cred[tx.name] = (cred[tx.name] || 0) + tx.amount
          ;(credQ[tx.name] ??= []).push({ date: tx.date, amt: tx.amount })
        }
        break
      case 'receipt': {
        const wt = tx.wht || 0
        je(tx, 'Payment from ' + tx.customer, [
          [payAcc(s, tx.pay), tx.amount, 0],
          ['1350', wt, 0],
          ['1100', 0, tx.amount + wt],
        ])
        deb[tx.customer] = (deb[tx.customer] || 0) - tx.amount - wt
        clear(debQ, tx.customer, tx.amount + wt)
        break
      }
      case 'supplierpay':
        je(tx, 'Payment to ' + tx.supplier, [
          ['2000', tx.amount, 0],
          [payAcc(s, tx.pay), 0, tx.amount],
        ])
        cred[tx.supplier] = (cred[tx.supplier] || 0) - tx.amount
        clear(credQ, tx.supplier, tx.amount)
        break
      case 'expense':
        je(tx, tx.note || EXP[tx.cat]?.[1] || 'Expense', [
          [EXP[tx.cat]?.[0] || '6090', tx.amount, 0],
          [payAcc(s, tx.pay), 0, tx.amount],
        ])
        break
      case 'transfer':
        ;(tx.lines || [{ item: tx.item, qty: tx.qty }]).forEach((l: any) => {
          bump(l.item, tx.from, -l.qty)
          bump(l.item, tx.to, l.qty)
          for (const [wh, w2, q] of [
            [tx.from, tx.to, -l.qty],
            [tx.to, tx.from, l.qty],
          ])
            moves.push({
              k: 'transfer',
              date: tx.date,
              no: tx.no,
              item: l.item,
              wh,
              w2,
              q,
              cost: avg[l.item],
              avg: avg[l.item],
            })
        })
        break
      case 'preturn': {
        // Goods sent back to a supplier: stock leaves at average cost, the supplier is
        // credited (or refunds) the agreed return value, and any difference is a stock loss/gain.
        ls.forEach((l: any) => {
          const unit = avg[l.item] || 0
          c += l.qty * unit
          t += l.qty * l.cost
          moves.push({ k: 'preturn', date: tx.date, no: tx.no, item: l.item, wh: tx.wh, q: -l.qty, cost: unit, avg: unit, p: tx.supplier })
          bump(l.item, tx.wh, -l.qty)
          qty[l.item] -= l.qty
        })
        const gap = t - c
        je(tx, 'Return to ' + tx.supplier, [
          [pa(tx.pay, '2000'), t, 0],
          ['1200', 0, c],
          ...(gap > 0 ? [['5100', 0, gap]] : gap < 0 ? [['5100', -gap, 0]] : []),
        ])
        if (tx.pay === 'credit') {
          cred[tx.supplier] = (cred[tx.supplier] || 0) - t
          clear(credQ, tx.supplier, t)
        }
        der[tx.id] = { total: t, cogs: c }
        break
      }
      case 'asset':
        // Buying equipment, furniture or a vehicle: it becomes an asset, not an expense.
        je(tx, 'Asset bought: ' + (tx.name || ''), [
          ['1500', num(tx.amount), 0],
          [pa(tx.pay, '2000'), 0, num(tx.amount)],
        ])
        if (tx.pay === 'credit' && tx.supplier) {
          cred[tx.supplier] = (cred[tx.supplier] || 0) + num(tx.amount)
          ;(credQ[tx.supplier] ??= []).push({ date: tx.date, amt: num(tx.amount) })
        }
        der[tx.id] = { total: num(tx.amount) }
        break
      case 'depr': {
        const d = ls.reduce((a: number, l: any) => a + num(l.amount), 0)
        je(tx, 'Depreciation ' + (tx.month || ''), [
          ['6300', d, 0],
          ['1590', 0, d],
        ])
        der[tx.id] = { total: d }
        break
      }
      case 'assetsale': {
        // Selling or scrapping an asset: remove its cost and depreciation; the rest is a gain or loss.
        const cost = num(tx.cost),
          acc = num(tx.accum),
          got = num(tx.amount),
          gl = got + acc - cost
        je(tx, 'Asset disposed: ' + (tx.name || ''), [
          ...(got ? [[pa(tx.pay, '1000'), got, 0]] : []),
          ...(acc ? [['1590', acc, 0]] : []),
          ['1500', 0, cost],
          ...(gl > 0 ? [['4910', 0, gl]] : gl < 0 ? [['6310', -gl, 0]] : []),
        ])
        der[tx.id] = { total: got }
        break
      }
      case 'count': {
        // Stocktake: each line holds the difference between counted and recorded stock.
        let loss = 0,
          gain = 0
        ls.forEach((l: any) => {
          const d = num(l.diff)
          if (!d) return
          if (d < 0) {
            const unit = avg[l.item] || 0
            loss += -d * unit
            moves.push({ k: 'count', date: tx.date, no: tx.no, item: l.item, wh: tx.wh, q: d, cost: unit, avg: unit, p: 'stocktake' })
            bump(l.item, tx.wh, d)
            qty[l.item] += d
          } else {
            const unit = avg[l.item] || num(itemById(s, l.item)?.buy)
            gain += d * unit
            recv(l.item, tx.wh, d, unit)
          }
        })
        je(tx, 'Stocktake adjustment', [
          ...(loss ? [['5100', loss, 0], ['1200', 0, loss]] : []),
          ...(gain ? [['1200', gain, 0], ['5100', 0, gain]] : []),
        ])
        der[tx.id] = { total: r2(gain - loss) }
        break
      }
      case 'adjust':
        c = tx.qty * (avg[tx.item] || 0)
        moves.push({
          k: 'adjust',
          date: tx.date,
          no: tx.no,
          item: tx.item,
          wh: tx.wh,
          q: -tx.qty,
          cost: avg[tx.item],
          avg: avg[tx.item],
          p: tx.reason || 'loss',
        })
        bump(tx.item, tx.wh, -tx.qty)
        qty[tx.item] -= tx.qty
        je(tx, 'Stock written off', [
          ['5100', c, 0],
          ['1200', 0, c],
        ])
        break
      case 'vanclose':
        ls.forEach((l: any) => {
          if (!stock[l.item]) return
          const have = stock[l.item][tx.van] || 0,
            sh = have - l.counted,
            cost = avg[l.item] || 0
          bump(l.item, tx.van, -have)
          bump(l.item, tx.to, l.counted)
          qty[l.item] -= sh
          c += sh * cost
          for (const [wh, w2, q] of [
            [tx.van, tx.to, -l.counted],
            [tx.to, tx.van, l.counted],
          ])
            moves.push({ k: 'transfer', date: tx.date, no: tx.no, item: l.item, wh, w2, q, cost, avg: cost })
          if (sh)
            moves.push({
              k: 'adjust',
              date: tx.date,
              no: tx.no,
              item: l.item,
              wh: tx.van,
              q: -sh,
              cost,
              avg: cost,
              p: 'van closing ' + (tx.rep || ''),
            })
        })
        if (Math.abs(c) >= 0.005)
          je(tx, 'Van closing ' + (tx.rep || ''), [
            ['1150', Math.max(0, c), Math.max(0, -c)],
            ['1200', Math.max(0, -c), Math.max(0, c)],
          ])
        der[tx.id] = { total: c }
        break
      case 'laydep':
        je(tx, 'Lay-by deposit from ' + (tx.customer || ''), [
          [payAcc(s, tx.pay), tx.amount, 0],
          ['2200', 0, tx.amount],
        ])
        layPaid[tx.layby] = (layPaid[tx.layby] || 0) + tx.amount
        break
      case 'layrefund': {
        const fee = num(tx.fee)
        je(tx, 'Lay-by cancelled for ' + (tx.customer || ''), [
          ['2200', tx.amount + fee, 0],
          [payAcc(s, tx.pay), 0, tx.amount],
          ['4900', 0, fee],
        ])
        layPaid[tx.layby] = (layPaid[tx.layby] || 0) - tx.amount - fee
        der[tx.id] = { total: tx.amount + fee }
        break
      }
      case 'loan':
        je(tx, 'Loan from ' + tx.lender, [
          [payAcc(s, tx.pay), tx.amount, 0],
          ['2300', 0, tx.amount],
        ])
        loans[tx.id] = (loans[tx.id] || 0) + tx.amount
        break
      case 'loanpay': {
        const pr = num(tx.principal),
          int = num(tx.interest)
        je(tx, 'Loan repayment ' + (tx.lender || ''), [
          ['2300', pr, 0],
          ['6200', int, 0],
          [payAcc(s, tx.pay), 0, pr + int],
        ])
        loans[tx.loan] = (loans[tx.loan] || 0) - pr
        der[tx.id] = { total: pr + int }
        break
      }
      case 'journal':
        je(
          tx,
          tx.memo || 'Journal',
          ls.map((l: any) => [l.acc, l.dr, l.cr]),
        )
        break
      case 'payroll': {
        const sum = (k: string) => ls.reduce((a: number, l: any) => a + num(l[k]), 0)
        je(tx, 'Payroll ' + tx.month, [
          ['6100', sum('gross'), 0],
          ['6110', sum('ernssf'), 0],
          ['6120', sum('erhl'), 0],
          ['2110', 0, sum('paye')],
          ['2120', 0, sum('nssf') + sum('ernssf')],
          ['2130', 0, sum('shif')],
          ['2140', 0, sum('hl') + sum('erhl')],
          ['2150', 0, sum('net')],
          // Salary advances already paid out are recovered from net pay.
          ['1160', 0, sum('adv')],
        ])
        der[tx.id] = { total: sum('gross'), net: sum('net') }
        break
      }
      case 'advance':
        je(tx, 'Salary advance: ' + (tx.name || ''), [
          ['1160', num(tx.amount), 0],
          [payAcc(s, tx.pay), 0, num(tx.amount)],
        ])
        der[tx.id] = { total: num(tx.amount) }
        break
      case 'salarypay':
      case 'remit':
        je(tx, 'Payment ' + (tx.acc || 'salaries'), [
          [tx.type === 'salarypay' ? '2150' : tx.acc, tx.amount, 0],
          [payAcc(s, tx.pay), 0, tx.amount],
        ])
        break
      case 'cashdiff':
        // A count difference on the till (1000) or another cash account such as petty cash.
        je(tx, 'Cash difference ' + (tx.note || ''), [
          [tx.acc || '1000', Math.max(0, tx.amount), Math.max(0, -tx.amount)],
          ['6095', Math.max(0, -tx.amount), Math.max(0, tx.amount)],
        ])
        break
      case 'produce':
        tx.mats.forEach((m: any) => {
          const cost = avg[m.item] || 0
          c += m.qty * cost
          moves.push({
            k: 'produce',
            date: tx.date,
            no: tx.no,
            item: m.item,
            wh: tx.wh,
            q: -m.qty,
            cost,
            avg: cost,
            p: 'production',
          })
          bump(m.item, tx.wh, -m.qty)
          qty[m.item] -= m.qty
        })
        t = c + (tx.labour || 0) + (tx.overhead || 0)
        recv(tx.out, tx.wh, tx.outQty, t / tx.outQty)
        je(tx, 'Production', [
          ['1200', t, 0],
          ['1200', 0, c],
          ['5300', 0, t - c],
        ])
        der[tx.id] = { total: t, mat: c, conv: t - c, unit: t / tx.outQty }
        break
    }
  }
  return { stock, avg, qty, J, deb, cred, debQ, credQ, der, moves, layPaid, loans }
}
export function accSum(J: RecordData[], acc: string, from?: string | null, to?: string | null) {
  let dr = 0,
    cr = 0
  J.forEach((e) => {
    if ((from && e.date < from) || (to && e.date > to)) return
    e.lines.forEach((l: any) => {
      if (l.acc === acc) {
        dr += l.dr
        cr += l.cr
      }
    })
  })
  return { dr, cr }
}
export const usedAccs = (J: RecordData[]) =>
  Array.from(new Set<string>(J.flatMap((e) => e.lines.map((l: any) => l.acc)))).sort()
export const balOf = (R: Replay, a: string, t?: string) => {
  const x = accSum(R.J, a, null, t)
  return x.dr - x.cr
}
export const dc = (v: number) => n2(Math.abs(v)) + (v < -0.004 ? ' Cr' : ' Dr')
export const inRange = (x: any, f: string, t: string) => !x.void && x.date >= f && x.date <= t
export function plNums(s: Book, R: Replay, f: string, t: string) {
  const b = (a: string) => balOf({ ...R, J: R.J.filter((e) => e.date >= f && e.date <= t) }, a)
  let sales = -b('4000'),
    cogs = b('5000'),
    exp = 0,
    oi = -b('4900') - b('4910')
  const cats = s.cats.map((c) => c.inc)
  s.coa.forEach((a) => {
    if (a.type === 'inc') {
      if (cats.includes(a.code)) sales -= b(a.code)
      else oi -= b(a.code)
    }
    if (a.type === 'cos') cogs += b(a.code)
    if (a.type === 'exp') exp += b(a.code)
  })
  ;['5100', '5300', '6095', '6200', '6300', '6310', '6100', '6110', '6120', ...Object.values(EXP).map((x: any) => x[0])].forEach(
    (a) => (exp += b(a)),
  )
  return { sales, cogs, gp: sales - cogs, oinc: oi, exp, net: sales - cogs + oi - exp }
}
export const PR = {
  relief: 2400,
  bands: [
    [24000, 0.1],
    [8333, 0.25],
    [467667, 0.3],
    [300000, 0.325],
    [1e18, 0.35],
  ],
  nssfRate: 0.06,
  lel: 9000,
  uel: 108000,
  shif: 0.0275,
  shifMin: 300,
  hl: 0.015,
  asOf: '27 Nov 2026 (source formulas; not independently verified)',
}
export function payCalc(gross: number) {
  gross = r2(gross)
  const nssf = r2(Math.min(gross, PR.uel) * PR.nssfRate),
    shif = gross > 0 ? r2(Math.max(PR.shifMin, gross * PR.shif)) : 0,
    hl = r2(gross * PR.hl),
    taxable = r2(gross - nssf - shif - hl)
  let tax = 0,
    rem = Math.max(0, taxable)
  PR.bands.forEach(([limit, rate]) => {
    const x = Math.min(rem, limit)
    tax += x * rate
    rem -= x
  })
  const paye = r2(Math.max(0, tax - PR.relief))
  return {
    gross,
    nssf,
    shif,
    hl,
    taxable,
    tax: r2(tax),
    paye,
    net: r2(gross - nssf - shif - hl - paye),
    ernssf: nssf,
    erhl: hl,
  }
}
export function validateStock(s: Book, lines: RecordData[], wh: string) {
  const R = replay(s),
    need: RecordData = {}
  lines.forEach((l) => {
    if (!(l.qty > 0) || !Number.isFinite(l.qty)) throw Error('Enter quantities above zero.')
    need[l.item] = (need[l.item] || 0) + l.qty
  })
  for (const id in need)
    if (need[id] > ((R.stock[id] || {})[wh] || 0) + 1e-9)
      throw Error('Not enough ' + (itemById(s, id)?.name || 'product') + ' in ' + whName(s, wh) + '.')
}
export function parseBackup(text: string): Book | null {
  try {
    const s = JSON.parse(text)
    if (
      !s ||
      typeof s.shop !== 'string' ||
      !Array.isArray(s.items) ||
      !Array.isArray(s.tx) ||
      !Array.isArray(s.whs) ||
      !s.whs.length
    )
      return null
    const ids = new Set(s.items.map((i: any) => i.id))
    if (ids.size !== s.items.length) return null
    for (const x of s.tx) {
      if (!PFX[x.type] || !/^\d{4}-\d{2}-\d{2}$/.test(x.date)) return null
    }
    const b = norm(s)
    replay(b)
    return b
  } catch {
    return null
  }
}
export function sample(): Book {
  const s = blank()
  s.shop = 'Sample Duka'
  s.sample = true
  s.sv = 5
  s.whs.push({ id: 'store', name: 'Store' })
  ;[
    ['Unga', 'kg', 85, 100],
    ['Sugar 1kg', 'pc', 150, 175],
    ['Cooking oil', '100ml', 24, 30],
    ['Rice', 'kg', 140, 165],
    ['Bread 400g', 'pc', 55, 65],
    ['Milk 500ml', 'pc', 50, 58],
    ['Eggs', 'egg', 12, 16],
  ].forEach((a: any, i) =>
    s.items.push({ id: 's' + i, name: a[0], unit: a[1], buy: a[2], sell: a[3], reorder: 10, packs: [] }),
  )
  addTx(s, { type: 'capital', pay: 'cash', amount: 30000 }, addDaysStr(todayStr(), -30))
  addTx(
    s,
    { type: 'opening', wh: 'w1', lines: s.items.map((i) => ({ item: i.id, qty: 150, cost: i.buy })) },
    addDaysStr(todayStr(), -30),
  )
  for (let d = 29; d > 0; d--)
    addTx(
      s,
      {
        type: 'sale',
        wh: 'w1',
        pay: d % 3 ? 'cash' : 'mpesa',
        customer: 'Walk-in',
        lines: s.items.map((i) => ({ item: i.id, qty: 1 + (d % 3), price: i.sell })),
      },
      addDaysStr(todayStr(), -d),
    )
  return s
}
export const txDesc = (s: Book, x: any, R: Replay) => [
  x.type === 'sale'
    ? (x.inv ? 'Invoice' : 'Sale') + ' · ' + (x.customer || 'Walk-in')
    : x.type === 'purchase'
      ? 'Purchase · ' + x.supplier
      : x.memo || x.note || x.type,
  R.der[x.id]?.total ?? x.amount,
]
