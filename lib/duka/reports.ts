import { Book, Replay, Report, RecordData } from './types'
import {
  replay,
  accounts,
  accSum,
  balOf,
  usedAccs,
  plNums,
  num,
  r2,
  todayStr,
  monthStart,
  daysBetween,
  itemById,
  whName,
  S,
  cashCodes,
  EXP,
} from './engine'
export const REPORTS = [
  ['salesman', 'Sales by salesman'],
  ['empties', 'Returnable empties'],
  ['van', 'Van closings'],
  ['tags', 'Expenses by tag'],
  ['pl', 'Profit and loss'],
  ['bs', 'Balance sheet'],
  ['sales', 'Sales register'],
  ['product', 'Sales by product'],
  ['customer', 'Sales by customer'],
  ['purchase', 'Purchase register'],
  ['expenses', 'Expenses'],
  ['tax', 'Tax summary'],
  ['ar', 'Aged receivables'],
  ['ap', 'Aged payables'],
  ['partner', 'Partner ledger'],
  ['stock', 'Stock ledger'],
  ['valuation', 'Inventory valuation'],
  ['warehouse', 'Warehouse balances'],
  ['gl', 'General ledger'],
  ['tb', 'Trial balance'],
  ['ratios', 'Health ratios'],
  ['cashflow', 'Cash flow'],
  ['audit', 'Audit trail'],
  ['payroll', 'Payroll summary'],
  ['production', 'Production'],
] as const
export type ReportId = (typeof REPORTS)[number][0]
export type ReportFilters = {
  from?: string
  to?: string
  asAt?: string
  account?: string
  item?: string
  wh?: string
  partner?: string
  rep?: string
  tag?: string
}
const aliases: Record<string, string> = {
  pnl: 'pl',
  balance: 'bs',
  agedAR: 'ar',
  agedAP: 'ap',
  inventory: 'valuation',
  warehouses: 'warehouse',
  ledger: 'gl',
  trial: 'tb',
  vanclosings: 'van',
  tagexpenses: 'tags',
  stockledger: 'stock',
  partners: 'partner',
}
export function makeReport(
  book: Book,
  id: string,
  filters: ReportFilters = {},
  suppliedReplay?: Replay,
): Report {
  id = aliases[id] || id
  const from = filters.from || monthStart(),
    to = filters.to || todayStr(),
    at = filters.asAt || to
  const all = suppliedReplay || replay(book),
    asBook = { ...book, tx: book.tx.filter((x) => x.date <= at) },
    R = replay(asBook),
    names = accounts(book)
  const tx = book.tx.filter(
      (x) =>
        !x.void &&
        x.date >= from &&
        x.date <= to &&
        (!filters.wh ||
          x.wh === filters.wh ||
          x.van === filters.wh ||
          x.from === filters.wh ||
          x.to === filters.wh) &&
        (!filters.partner ||
          x.customer === filters.partner ||
          x.supplier === filters.partner ||
          x.name === filters.partner),
    ),
    J = all.J.filter((x) => x.date >= from && x.date <= to)
  const title = REPORTS.find((x) => x[0] === id)?.[1]
  if (!title) throw Error('Unknown report: ' + id)
  const out: Report = { title, cols: [], rows: [], sub: `${from} to ${to} · KSh`, notes: [] }
  const setup = (...cols: string[]) => {
    out.cols = cols.map((t, i) => ({ t, a: i ? 'right' : 'left' }))
  }
  const row = (c: (string | number)[], k?: string) =>
    out.rows.push({ c: c.map((v) => (typeof v === 'number' ? r2(v) : v)), ...(k ? { k } : {}) })
  const total = (c: (string | number)[]) => row(c, 'total')
  const balance = (a: string) => balOf(R, a)
  const group = (list: RecordData[], key: (x: RecordData) => string, val: (x: RecordData) => number) => {
    const m: Record<string, number> = Object.create(null)
    list.forEach((x) => {
      const k = key(x) || 'Unassigned'
      m[k] = (m[k] || 0) + val(x)
    })
    return m
  }
  const printGroup = (m: Record<string, number>) => {
    Object.entries(m)
      .sort((a, b) => b[1] - a[1])
      .forEach(([k, v]) => row([k, v]))
    total(['Total', Object.values(m).reduce((a, b) => a + b, 0)])
  }
  const sales = tx.filter((x) => x.type === 'sale' || x.type === 'creditnote')
  const value = (x: RecordData) => all.der[x.id]?.total || 0
  const signed = (x: RecordData) => value(x) * (x.type === 'creditnote' ? -1 : 1)
  const bs = () => {
    const p = plNums(book, R, '0000-01-01', at)
    const asset = [
      '1000',
      '1010',
      '1020',
      '1100',
      '1150',
      '1160',
      '1200',
      '1350',
      '1500',
      '1590',
      ...book.payaccs.map((x) => x.code),
      ...book.coa.filter((x) => ['ca', 'fa'].includes(x.type)).map((x) => x.code),
    ]
    const liabilities = [
      '2000',
      '2110',
      '2120',
      '2130',
      '2140',
      '2150',
      '2200',
      '2300',
      ...book.coa.filter((x) => ['cl', 'll'].includes(x.type)).map((x) => x.code),
    ]
    const equity = ['3000', '3100', ...book.coa.filter((x) => x.type === 'eq').map((x) => x.code)]
    return { p, asset, liabilities, equity }
  }
  switch (id) {
    case 'salesman':
      setup('Salesman', 'Sales', 'Cost of sales', 'Gross profit')
      {
        const m: RecordData = Object.create(null)
        sales
          .filter((x) => !filters.rep || x.rep === filters.rep)
          .forEach((x) => {
            const k = book.reps.find((r) => r.id === x.rep)?.name || x.rep || 'Unassigned',
              sg = x.type === 'creditnote' ? -1 : 1
            m[k] ??= [0, 0]
            m[k][0] += signed(x)
            m[k][1] += (all.der[x.id]?.cogs || 0) * sg
          })
        let a = 0,
          b = 0
        Object.entries(m).forEach(([k, v]: any) => {
          row([k, v[0], v[1], v[0] - v[1]])
          a += v[0]
          b += v[1]
        })
        total(['Total', a, b, a - b])
      }
      break
    case 'empties':
      setup('Customer', 'Product', 'Issued', 'Returned', 'Outstanding')
      {
        out.sub = `As at ${at} · units`
        const m: RecordData = Object.create(null)
        book.tx
          .filter((x) => !x.void && x.date <= at && (!filters.partner || x.customer === filters.partner))
          .forEach((x) =>
            (x.lines || []).forEach((l: any) => {
              const it = itemById(book, l.item)
              if (!it?.returnable || !['sale', 'creditnote'].includes(x.type)) return
              const k = (x.customer || 'Walk-in') + '\u0000' + l.item
              m[k] ??= [0, 0]
              m[k][x.type === 'sale' ? 0 : 1] += num(l.qty)
            }),
          )
        Object.entries(m).forEach(([k, v]: any) => {
          const [name, it] = k.split('\u0000')
          row([name, itemById(book, it)?.name || it, v[0], v[1], v[0] - v[1]])
        })
      }
      break
    case 'van':
      setup('Date', 'Reference', 'Van', 'Salesman', 'Shortage value')
      {
        let sum = 0
        tx.filter((x) => x.type === 'vanclose' && (!filters.wh || x.van === filters.wh)).forEach((x) => {
          const v = value(x)
          sum += v
          row([
            x.date,
            x.no,
            whName(book, x.van),
            book.reps.find((r) => r.id === x.rep)?.name || x.rep || '',
            v,
          ])
        })
        total(['Total', '', '', '', sum])
        out.notes = ['Positive shortages are charged to salesman shortages, not automatically written off.']
      }
      break
    case 'tags':
      setup('Tag', 'Expense')
      printGroup(
        group(
          tx.filter((x) => x.type === 'expense' && (!filters.tag || x.tag === filters.tag)),
          (x) => x.tag,
          (x) => num(x.amount),
        ),
      )
      break
    case 'pl': {
      setup('Account', 'Amount')
      const p = plNums(book, all, from, to)
      const cats = new Set(book.cats.map((x) => x.inc))
      const amount = (a: string) => {
        const v = accSum(J, a)
        return v.dr - v.cr
      }
      row(['Revenue'], 'section')
      for (const a of [
        '4000',
        ...book.coa.filter((x) => x.type === 'inc' && cats.has(x.code)).map((x) => x.code),
      ])
        row([names[a] || a, -amount(a)])
      total(['Total sales', p.sales])
      for (const a of ['5000', ...book.coa.filter((x) => x.type === 'cos').map((x) => x.code)])
        row([names[a] || a, amount(a)])
      total(['Gross profit', p.gp])
      book.coa
        .filter((x) => x.type === 'inc' && !cats.has(x.code))
        .forEach((x) => row([x.name, -amount(x.code)]))
      row(['Operating expenses'], 'section')
      for (const a of [
        '5100',
        '5300',
        '6095',
        '6100',
        '6110',
        '6120',
        ...Object.values(EXP).map((x: any) => x[0]),
        ...book.coa.filter((x) => x.type === 'exp').map((x) => x.code),
      ])
        if (amount(a)) row([names[a] || a, amount(a)])
      total(['Total expenses', p.exp])
      total(['Net profit / (loss)', p.net])
      break
    }
    case 'bs': {
      setup('Account', 'Amount')
      out.sub = `As at ${at} · KSh`
      const b = bs()
      for (const [label, codes, sg] of [
        ['Assets', b.asset, 1],
        ['Liabilities', b.liabilities, -1],
        ['Equity', b.equity, -1],
      ] as [string, string[], number][]) {
        row([label], 'section')
        let sum = 0
        codes.forEach((a) => {
          const v = balance(a) * sg
          sum += v
          if (v) row([names[a] || a, v])
        })
        if (label === 'Equity') {
          // After a year-end close, show earlier years' profit separately from this year's.
          const closed = ((book.yearEnds || []) as RecordData[])
            .map((y) => String(y.end))
            .filter((d) => d < at)
            .sort()
            .at(-1)
          if (closed) {
            const before = plNums(book, R, '0000-01-01', closed).net
            row(['Retained earnings (closed years to ' + closed + ')', before])
            row(['Profit since ' + closed, b.p.net - before])
          } else row(['Retained earnings / current profit', b.p.net])
          sum += b.p.net
        }
        total(['Total ' + label.toLowerCase(), sum])
      }
      total([
        'Balance check',
        b.asset.reduce((a, c) => a + balance(c), 0) +
          b.liabilities.reduce((a, c) => a + balance(c), 0) +
          b.equity.reduce((a, c) => a + balance(c), 0) -
          b.p.net,
      ])
      break
    }
    case 'sales':
    case 'purchase': {
      setup(
        'Date',
        'Reference',
        id === 'sales' ? 'Customer' : 'Supplier',
        'Payment',
        'CU / reference',
        'Amount',
      )
      const list = id === 'sales' ? sales : tx.filter((x) => x.type === 'purchase')
      let sum = 0
      list.forEach((x) => {
        const v = id === 'sales' ? signed(x) : value(x)
        sum += v
        row([x.date, x.no, x.customer || x.supplier || 'Walk-in', x.pay || '', x.cu || x.ref || '', v])
      })
      total(['Total', '', '', '', '', sum])
      break
    }
    case 'product': {
      setup('Product', 'Quantity', 'Sales', 'Cost', 'Gross profit')
      let q = 0,
        v = 0,
        c = 0
      book.items
        .filter((i) => !filters.item || i.id === filters.item)
        .forEach((i) => {
          let iq = 0,
            iv = 0,
            ic = 0
          sales.forEach((x) => {
            const sg = x.type === 'creditnote' ? -1 : 1
            ;(x.lines || [])
              .filter((l: any) => l.item === i.id)
              .forEach((l: any) => {
                iq += l.qty * sg
                iv += l.qty * l.price * sg
              })
            all.moves
              .filter((m) => m.no === x.no && m.item === i.id)
              .forEach((m) => {
                ic -= m.q * m.cost
              })
          })
          if (iq || iv) {
            row([i.name, iq, iv, ic, iv - ic])
            q += iq
            v += iv
            c += ic
          }
        })
      total(['Total', q, v, c, v - c])
      break
    }
    case 'customer':
      setup('Customer', 'Sales')
      printGroup(group(sales, (x) => x.customer || 'Walk-in', signed))
      break
    case 'expenses':
      setup('Category', 'Expense')
      printGroup(
        group(
          tx.filter((x) => x.type === 'expense'),
          (x) => EXP[x.cat]?.[1] || x.cat,
          (x) => num(x.amount),
        ),
      )
      break
    case 'tax': {
      setup('Tax / disclosure', 'Amount')
      const cfg = S(book)
      let gross = 0,
        output = 0,
        input = 0
      sales.forEach((x) =>
        (x.lines || []).forEach((l: any) => {
          const sg = x.type === 'sale' ? 1 : -1,
            it = itemById(book, l.item),
            rate = it?.vat === 'std' ? cfg.vatRate : it?.vat === 'red' ? cfg.vatRed : 0
          gross += l.qty * l.price * sg
          output += ((l.qty * l.price * rate) / (100 + rate)) * sg
        }),
      )
      tx.filter((x) => x.type === 'purchase').forEach((x) =>
        (x.lines || []).forEach((l: any) => {
          const it = itemById(book, l.item),
            rate = it?.vat === 'std' ? cfg.vatRate : it?.vat === 'red' ? cfg.vatRed : 0
          input += (l.qty * l.cost * rate) / (100 + rate)
        }),
      )
      row(['Gross sales', gross])
      row(['Output VAT included in sales', cfg.tax === 'vat' ? output : 0])
      row(['Input VAT included in purchases (estimate)', cfg.tax === 'vat' ? input : 0])
      row(['Indicative VAT difference', cfg.tax === 'vat' ? output - input : 0])
      row(['Turnover tax estimate', cfg.tax === 'tot' ? (gross * cfg.totRate) / 100 : 0])
      row([
        'Withholding tax credits received',
        tx.filter((x) => x.type === 'receipt').reduce((a, x) => a + num(x.wht), 0),
      ])
      out.notes = [
        'Bookkeeping estimates only. Verify tax rates, input eligibility and filing obligations. No eTIMS filing is performed.',
      ]
      break
    }
    case 'ar':
    case 'ap': {
      setup('Partner', 'Current / 0–30', '31–60', '61–90', 'Over 90', 'Total')
      out.sub = `As at ${at} · KSh`
      const qs = id === 'ar' ? R.debQ : R.credQ,
        balances = id === 'ar' ? R.deb : R.cred,
        tot = [0, 0, 0, 0, 0]
      Object.keys(balances)
        .sort()
        .forEach((n) => {
          if (filters.partner && n !== filters.partner) return
          const a = [0, 0, 0, 0]
          ;(qs[n] || []).forEach((x: any) => {
            const d = daysBetween(x.date, at)
            a[d <= 30 ? 0 : d <= 60 ? 1 : d <= 90 ? 2 : 3] += x.amt
          })
          const b = num(balances[n])
          a[0] += b - a.reduce((a, b) => a + b, 0)
          row([n, ...a, b])
          ;[...a, b].forEach((v, i) => (tot[i] += v))
        })
      total(['Total', ...tot])
      out.notes = ['Ageing is from transaction date; receipts settle the oldest outstanding balances.']
      break
    }
    case 'partner': {
      setup('Date', 'Reference', 'Description', 'Debit', 'Credit', 'Balance')
      const partner = filters.partner || ''
      let running = 0
      const entries = all.J.filter((e) => {
        const x = book.tx.find((x) => x.no === e.no)
        return x && (x.customer === partner || x.supplier === partner || x.name === partner)
      })
      entries
        .filter((e) => e.date < from)
        .forEach((e) =>
          e.lines
            .filter((l: any) => ['1100', '2000'].includes(l.acc))
            .forEach((l: any) => (running += l.dr - l.cr)),
        )
      row([from, '', 'Opening balance', 0, 0, running])
      entries
        .filter((e) => e.date >= from && e.date <= to)
        .forEach((e) =>
          e.lines
            .filter((l: any) => ['1100', '2000'].includes(l.acc))
            .forEach((l: any) => {
              running += l.dr - l.cr
              row([e.date, e.no, e.memo, l.dr, l.cr, running])
            }),
        )
      total(['Closing balance', '', '', '', '', running])
      out.notes = ['Debit balances are receivable; credit balances are payable. Select a partner.']
      break
    }
    case 'stock': {
      setup('Date', 'Reference', 'Product', 'Location', 'Movement', 'Unit cost', 'Balance')
      const moves = all.moves.filter(
        (m) => (!filters.item || m.item === filters.item) && (!filters.wh || m.wh === filters.wh),
      )
      const running: RecordData = {}
      moves.forEach((m) => {
        const key = m.item + '|' + m.wh
        running[key] = (running[key] || 0) + m.q
        if (m.date >= from && m.date <= to)
          row([
            m.date,
            m.no,
            itemById(book, m.item)?.name || m.item,
            whName(book, m.wh),
            m.q,
            m.cost,
            running[key],
          ])
      })
      out.notes = ['Costs are weighted-average costs at the time of movement.']
      break
    }
    case 'valuation': {
      setup('Product', 'Unit', 'Quantity', 'Weighted-average cost', 'Value')
      out.sub = `As at ${at} · KSh`
      let sum = 0
      book.items
        .filter((i) => !filters.item || i.id === filters.item)
        .forEach((i) => {
          const q = filters.wh ? num(R.stock[i.id]?.[filters.wh]) : num(R.qty[i.id]),
            c = num(R.avg[i.id])
          row([i.name, i.unit, q, c, q * c])
          sum += q * c
        })
      total(['Total', '', '', '', sum])
      break
    }
    case 'warehouse': {
      setup('Location', 'Product', 'Quantity', 'Value')
      out.sub = `As at ${at} · KSh`
      let sum = 0
      book.whs
        .filter((w) => !filters.wh || w.id === filters.wh)
        .forEach((w) =>
          book.items
            .filter((i) => !filters.item || i.id === filters.item)
            .forEach((i) => {
              const q = num(R.stock[i.id]?.[w.id])
              if (q) {
                row([w.name, i.name, q, q * num(R.avg[i.id])])
                sum += q * num(R.avg[i.id])
              }
            }),
        )
      total(['Total', '', '', sum])
      break
    }
    case 'gl': {
      setup('Date', 'Reference', 'Account', 'Memo', 'Debit', 'Credit', 'Balance')
      const ac = filters.account
      const running: RecordData = {}
      all.J.filter((e) => e.date < from).forEach((e) =>
        e.lines.forEach((l: any) => (running[l.acc] = (running[l.acc] || 0) + l.dr - l.cr)),
      )
      if (ac) row([from, '', names[ac] || ac, 'Opening balance', 0, 0, running[ac] || 0])
      let dr = 0,
        cr = 0
      J.forEach((e) =>
        e.lines
          .filter((l: any) => !ac || l.acc === ac)
          .forEach((l: any) => {
            running[l.acc] = (running[l.acc] || 0) + l.dr - l.cr
            dr += l.dr
            cr += l.cr
            row([e.date, e.no, `${l.acc} ${names[l.acc] || ''}`, e.memo, l.dr, l.cr, running[l.acc]])
          }),
      )
      total(['Total', '', '', '', dr, cr, ac ? running[ac] || 0 : dr - cr])
      break
    }
    case 'tb': {
      setup('Code', 'Account', 'Debit', 'Credit')
      out.sub = `As at ${at} · KSh`
      let dr = 0,
        cr = 0
      usedAccs(R.J).forEach((a) => {
        const v = balance(a)
        if (Math.abs(v) < 0.005) return
        const d = Math.max(0, v),
          c = Math.max(0, -v)
        dr += d
        cr += c
        row([a, names[a] || a, d, c])
      })
      total(['Total', '', dr, cr])
      total(['Difference', '', dr - cr, ''])
      break
    }
    case 'ratios': {
      setup('Measure', 'Value')
      const p = plNums(book, all, from, to),
        cash = cashCodes(book).reduce((a, c) => a + balance(c), 0),
        b = bs(),
        ca = b.asset
          .filter((a) => !book.coa.some((x) => x.code === a && x.type === 'fa'))
          .reduce((a, c) => a + balance(c), 0),
        cl = -b.liabilities
          .filter((a) => !book.coa.some((x) => x.code === a && x.type === 'll'))
          .reduce((a, c) => a + balance(c), 0)
      const ratio = (a: number, b: number) => (b ? r2(a / b) : '—')
      row(['Gross margin %', p.sales ? r2((p.gp / p.sales) * 100) : '—'])
      row(['Net margin %', p.sales ? r2((p.net / p.sales) * 100) : '—'])
      row(['Current ratio', ratio(ca, cl)])
      row(['Quick ratio', ratio(ca - balance('1200'), cl)])
      row(['Cash balance', cash])
      row(['Receivables', balance('1100')])
      row(['Payables', -balance('2000')])
      row(['Inventory value', balance('1200')])
      out.notes = [
        'Ratios combine period profit with closing balances. A dash means the denominator is zero.',
      ]
      break
    }
    case 'cashflow': {
      setup('Account', 'Opening', 'Receipts', 'Payments', 'Closing')
      let opening = 0,
        dr = 0,
        cr = 0
      cashCodes(book).forEach((a) => {
        const op = all.J.filter((e) => e.date < from).reduce(
            (s, e) =>
              s + e.lines.filter((l: any) => l.acc === a).reduce((s: number, l: any) => s + l.dr - l.cr, 0),
            0,
          ),
          n = accSum(J, a)
        opening += op
        dr += n.dr
        cr += n.cr
        row([names[a] || a, op, n.dr, n.cr, op + n.dr - n.cr])
      })
      total(['Total', opening, dr, cr, opening + dr - cr])
      out.notes = ['Cash-account movement report; includes transfers between payment accounts.']
      break
    }
    case 'audit':
      setup('Date', 'Reference', 'Type', 'Status', 'Recorded at', 'Amount')
      book.tx
        .filter((x) => x.date >= from && x.date <= to)
        .forEach((x) =>
          row([
            x.date,
            x.no,
            x.type,
            x.void ? 'VOID' : 'Posted',
            x.ts ? new Date(x.ts).toISOString() : '',
            all.der[x.id]?.total ?? num(x.amount),
          ]),
        )
      out.notes = ['Voided transactions remain in the audit trail and are excluded from accounting replay.']
      break
    case 'payroll': {
      setup(
        'Month',
        'Employee',
        'Gross',
        'NSSF',
        'SHIF',
        'Housing levy',
        'PAYE',
        'Net',
        'Employer NSSF',
        'Employer levy',
      )
      const sums = Array(8).fill(0)
      tx.filter((x) => x.type === 'payroll').forEach((x) =>
        (x.lines || []).forEach((l: any) => {
          const vals = ['gross', 'nssf', 'shif', 'hl', 'paye', 'net', 'ernssf', 'erhl'].map((k) => num(l[k]))
          vals.forEach((v, i) => (sums[i] += v))
          row([
            x.month,
            l.name || book.emps.find((e) => e.id === (l.emp || l.id))?.name || l.emp || '',
            ...vals,
          ])
        }),
      )
      total(['Total', '', ...sums])
      out.notes = ['Uses source payroll formulas, not independently verified statutory advice.']
      break
    }
    case 'production': {
      setup(
        'Date',
        'Batch',
        'Product',
        'Location',
        'Output',
        'Materials',
        'Conversion',
        'Total cost',
        'Unit cost',
      )
      let mat = 0,
        conv = 0,
        cost = 0
      tx.filter(
        (x) =>
          x.type === 'produce' &&
          (!filters.item || x.out === filters.item) &&
          (!filters.wh || x.wh === filters.wh),
      ).forEach((x) => {
        const d = all.der[x.id] || {}
        mat += num(d.mat)
        conv += num(d.conv)
        cost += num(d.total)
        row([
          x.date,
          x.no,
          itemById(book, x.out)?.name || x.out,
          whName(book, x.wh),
          x.outQty,
          num(d.mat),
          num(d.conv),
          num(d.total),
          num(d.unit),
        ])
      })
      total(['Total', '', '', '', '', mat, conv, cost, ''])
      break
    }
  }
  return out
}
export const allReports = (book: Book, filters: ReportFilters = {}) => {
  const R = replay(book)
  return REPORTS.map(([id]) => ({ id, report: makeReport(book, id, filters, R) }))
}
export const buildReport = makeReport
