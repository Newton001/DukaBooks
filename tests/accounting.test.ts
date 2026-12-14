import { describe, expect, it } from 'vitest'
import type { Book } from '@/lib/duka/types'
import {
  addDaysStr,
  addTx,
  balOf,
  blank,
  parseBackup,
  plNums,
  replay,
  sample,
  todayStr,
  validateStock,
} from '@/lib/duka/engine'
import { debtors, planState, statement } from '@/lib/duka/deni'
import { rebase } from '@/lib/duka/offline'
import { stampBook } from '@/lib/duka/audit'
import { advanceBalances, assetsOf, budgetVsActual, dueDepreciation, postDueExpenses, withAdvance } from '@/lib/duka/assets'
import { payCalc } from '@/lib/duka/engine'
import { makeReport } from '@/lib/duka/reports'
import { deliveryNote } from '@/lib/duka/exports'
import { combos } from '@/lib/duka/assets'
import { ean13Check, isEan13, newCodes } from '@/lib/duka/labels'
import { advice } from '@/lib/duka/advice'
import { riskChecks } from '@/lib/duka/insights'
import { dailySummary } from '@/lib/duka/summary'

/* The books must always balance: every journal's debits equal its credits, so the
   sum of every account balance is zero. Each test also checks the specific money. */
const today = todayStr()
function trial(b: Book) {
  const R = replay(b)
  let dr = 0,
    cr = 0
  for (const j of R.J) {
    let jd = 0,
      jc = 0
    for (const l of j.lines || []) {
      jd += l.dr
      cr += l.cr
      jc += l.cr
      dr += l.dr
    }
    expect(Math.abs(jd - jc), `journal ${j.no} ${j.memo} unbalanced`).toBeLessThan(0.011)
  }
  expect(Math.abs(dr - cr)).toBeLessThan(0.05)
  return R
}
const bal = (b: Book, acc: string) => Math.round(balOf(replay(b), acc) * 100) / 100
function setup() {
  const b = sample()
  const it = b.items.find((i) => !i.raw)!
  return { b, it, wh: b.whs[0].id }
}

describe('ledger basics', () => {
  it('sample books balance and survive a backup round trip', () => {
    const b = sample()
    const R = trial(b)
    const back = parseBackup(JSON.stringify(b))!
    expect(back).not.toBeNull()
    expect(replay(back).J.length).toBe(R.J.length)
  })
  it('blank books balance', () => {
    trial(blank())
  })
  it('a cash sale moves cash, sales, stock and cost of sales', () => {
    const { b, it, wh } = setup()
    const before = replay(b)
    const avg = before.avg[it.id]
    addTx(b, { type: 'sale', lines: [{ item: it.id, qty: 2, price: 150 }], wh, pay: 'cash', customer: 'Walk-in' })
    const R = trial(b)
    expect(R.qty[it.id]).toBeCloseTo(before.qty[it.id] - 2)
    expect(balOf(R, '1000') - balOf(before, '1000')).toBeCloseTo(300)
    expect(-(balOf(R, '4000') - balOf(before, '4000'))).toBeCloseTo(300)
    expect(balOf(R, '5000') - balOf(before, '5000')).toBeCloseTo(2 * avg)
  })
  it('voided transactions leave no trace in the ledger', () => {
    const { b, it, wh } = setup()
    const n = replay(b).J.length
    const t = addTx(b, { type: 'sale', lines: [{ item: it.id, qty: 1, price: 100 }], wh, pay: 'cash', customer: 'Walk-in' })
    t.void = true
    expect(trial(b).J.length).toBe(n)
  })
  it('validateStock refuses to sell more than is on hand', () => {
    const { b, it, wh } = setup()
    expect(() => validateStock(b, [{ item: it.id, qty: 1e9 }], wh)).toThrow(/Not enough/)
  })
})

describe('selling and money', () => {
  it('split payment debits each account', () => {
    const { b, it, wh } = setup()
    const m0 = bal(b, '1010'),
      c0 = bal(b, '1000')
    addTx(b, { type: 'sale', lines: [{ item: it.id, qty: 3, price: 100 }], wh, pay: 'split', splits: [{ pay: 'mpesa', amount: 120 }, { pay: 'cash', amount: 180 }], customer: 'Walk-in' })
    trial(b)
    expect(bal(b, '1010') - m0).toBeCloseTo(120)
    expect(bal(b, '1000') - c0).toBeCloseTo(180)
  })
  it('credit sale, part payment, statement and ageing agree', () => {
    const { b, it, wh } = setup()
    addTx(b, { type: 'sale', lines: [{ item: it.id, qty: 10, price: 100 }], wh, pay: 'credit', customer: 'Mary' }, addDaysStr(today, -40))
    addTx(b, { type: 'receipt', customer: 'Mary', amount: 400, wht: 0, pay: 'mpesa', allocations: {} }, addDaysStr(today, -1))
    const R = trial(b)
    expect(R.deb['Mary']).toBeCloseTo(600)
    const d = debtors(b, R, today).find((x) => x.name === 'Mary')!
    expect(d.balance).toBeCloseTo(600)
    expect(d.overdue).toBeCloseTo(600)
    expect(d.buckets[1]).toBeCloseTo(600)
    const st = statement(b, R, 'Mary', addDaysStr(today, -90), today)
    expect(st.rows.at(-1)!.c[5]).toBeCloseTo(600)
  })
  it('a repayment plan tracks expected vs paid', () => {
    const { b, it, wh } = setup()
    addTx(b, { type: 'sale', lines: [{ item: it.id, qty: 20, price: 100 }], wh, pay: 'credit', customer: 'Peter' }, addDaysStr(today, -30))
    const plan = { id: 'p', customer: 'Peter', amount: 2000, installment: 500, every: 'week', start: addDaysStr(today, -14), status: 'active' }
    addTx(b, { type: 'receipt', customer: 'Peter', amount: 700, wht: 0, pay: 'cash', allocations: {} }, addDaysStr(today, -3))
    const s = planState(b, plan, today)
    expect(s.expected).toBe(1500)
    expect(s.paid).toBe(700)
    expect(s.behind).toBe(800)
  })
  it('Lipa Pole Pole deposits sit as a liability until collection', () => {
    const { b } = setup()
    addTx(b, { type: 'laydep', layby: 'L1', amount: 500, pay: 'mpesa', customer: 'Ann' })
    trial(b)
    expect(bal(b, '2200')).toBeCloseTo(-500)
    addTx(b, { type: 'layrefund', layby: 'L1', amount: 450, fee: 50, pay: 'cash', customer: 'Ann' })
    trial(b)
    expect(bal(b, '2200')).toBeCloseTo(0)
    expect(bal(b, '4900')).toBeCloseTo(-50)
  })
  it('loan repayment splits principal and interest', () => {
    const { b } = setup()
    addTx(b, { type: 'loan', id2: 'x', lender: 'KCB', amount: 50000, pay: 'bank' })
    const loan = b.tx.at(-1)!
    addTx(b, { type: 'loanpay', loan: loan.id, principal: 10000, interest: 600, pay: 'bank' })
    const R = trial(b)
    expect(R.loans[loan.id]).toBeCloseTo(40000)
    expect(bal(b, '6200')).toBeCloseTo(600)
    expect(plNums(b, R, today, today).exp).toBeGreaterThanOrEqual(600)
  })
})

describe('buying and stock', () => {
  it('credit purchase, supplier return and stocktake keep stock and payables right', () => {
    const { b, it, wh } = setup()
    const q0 = replay(b).qty[it.id]
    addTx(b, { type: 'purchase', supplier: 'Bidco', wh, pay: 'credit', lines: [{ item: it.id, qty: 10, cost: 80, price: 0 }] })
    let R = trial(b)
    expect(R.cred['Bidco']).toBeCloseTo(800)
    expect(R.qty[it.id]).toBeCloseTo(q0 + 10)
    addTx(b, { type: 'preturn', supplier: 'Bidco', wh, pay: 'credit', note: 'damaged', lines: [{ item: it.id, qty: 2, cost: 80, price: 0 }] })
    R = trial(b)
    expect(R.cred['Bidco']).toBeCloseTo(640)
    expect(R.qty[it.id]).toBeCloseTo(q0 + 8)
    const other = b.items.filter((i) => !i.raw)[1]
    const q1 = R.qty[other.id]
    addTx(b, { type: 'count', wh, lines: [{ item: it.id, diff: -3 }, { item: other.id, diff: 2 }] })
    R = trial(b)
    expect(R.qty[it.id]).toBeCloseTo(q0 + 5)
    expect(R.qty[other.id]).toBeCloseTo(q1 + 2)
    expect(riskChecks(b, R, today, today).some((r) => r.kind === 'writeoff')).toBe(false) // net gain/loss checked below
  })
})

describe('expenses, petty cash and assets', () => {
  it('recurring expenses catch up missed months', () => {
    const b = blank()
    b.recurringExp = [{ id: 'r', cat: 'rent', amount: 10000, pay: 'bank', every: 'month', next: addDaysStr(today, -65), active: true }]
    const n = postDueExpenses(b, today)
    expect(n).toBeGreaterThanOrEqual(2)
    expect(n).toBeLessThanOrEqual(3)
    expect(bal(b, '6000')).toBeCloseTo(10000 * n)
    expect(b.recurringExp[0].next > today).toBe(true)
    trial(b)
  })
  it('petty cash top-up, spending and count balance', () => {
    const b = blank()
    b.payaccs.push({ id: 'petty', name: 'Petty cash', code: '1030', petty: true })
    addTx(b, { type: 'capital', amount: 5000, pay: 'cash' })
    addTx(b, { type: 'journal', memo: 'top-up', lines: [{ acc: '1030', dr: 1000, cr: 0 }, { acc: '1000', dr: 0, cr: 1000 }] })
    addTx(b, { type: 'expense', cat: 'transport', amount: 300, pay: 'petty', note: 'boda' })
    expect(bal(b, '1030')).toBeCloseTo(700)
    addTx(b, { type: 'cashdiff', amount: -50, acc: '1030', note: 'count' })
    trial(b)
    expect(bal(b, '1030')).toBeCloseTo(650)
    expect(bal(b, '6095')).toBeCloseTo(50)
  })
  it('depreciation runs monthly and disposal books the gain or loss', () => {
    const b = blank()
    addTx(b, { type: 'capital', amount: 100000, pay: 'bank' })
    addTx(b, { type: 'asset', name: 'Fridge', amount: 36000, life: 36, salvage: 0, pay: 'bank' }, addDaysStr(today, -100))
    const due = dueDepreciation(b, today)
    expect(due.length).toBeGreaterThanOrEqual(2)
    for (const m of due) addTx(b, { type: 'depr', month: m.month, lines: m.lines }, m.date)
    trial(b)
    expect(dueDepreciation(b, today).length).toBe(0)
    const a = assetsOf(b)[0]
    expect(a.monthly).toBe(1000)
    expect(a.accum).toBe(1000 * due.length)
    addTx(b, { type: 'assetsale', asset: a.id, name: a.name, cost: a.cost, accum: a.accum, amount: 40000, pay: 'cash' })
    const R = trial(b)
    expect(balOf(R, '1500')).toBeCloseTo(0)
    expect(balOf(R, '1590')).toBeCloseTo(0)
    expect(-balOf(R, '4910')).toBeCloseTo(40000 - a.nbv)
    expect(assetsOf(b)[0].disposed).toBe(today)
  })
  it('budget vs actual reads the month’s expenses', () => {
    const b = blank()
    b.settings.budget = { sales: 50000, exp: { rent: 8000 } }
    addTx(b, { type: 'expense', cat: 'rent', amount: 9000, pay: 'cash' })
    const v = budgetVsActual(b, replay(b), today.slice(0, 7))
    expect(v.rows.find((r) => r.cat === 'rent')).toMatchObject({ budget: 8000, actual: 9000 })
    expect(v.sales.budget).toBe(50000)
  })
})

describe('offline merge, audit log and reports', () => {
  it('rebase keeps both devices’ sales with unique numbers and still balances', () => {
    const { b: base, it, wh } = setup()
    const local = structuredClone(base),
      server = structuredClone(base)
    const a = addTx(local, { type: 'sale', lines: [{ item: it.id, qty: 1, price: 100 }], wh, pay: 'cash', customer: 'Walk-in' })
    const s = addTx(server, { type: 'sale', lines: [{ item: it.id, qty: 1, price: 100 }], wh, pay: 'mpesa', customer: 'Walk-in' })
    expect(a.no).toBe(s.no)
    const { book, conflicts } = rebase(server, base, local)
    expect(conflicts).toBe(0)
    expect(new Set(book.tx.map((t) => t.no)).size).toBe(book.tx.length)
    expect(book.tx.some((t) => t.id === a.id) && book.tx.some((t) => t.id === s.id)).toBe(true)
    trial(book)
  })
  it('the server log records creates, voids and price changes, and stamps the author', () => {
    const { b: before, it, wh } = setup()
    const after = structuredClone(before)
    addTx(after, { type: 'sale', lines: [{ item: it.id, qty: 1, price: 100 }], wh, pay: 'cash', customer: 'Walk-in' })
    after.tx[0].void = true
    after.items[0].sell = num(after.items[0].sell) + 5
    const out = stampBook(before, after, { id: 'u1', label: 'owner@test' })
    const kinds = (out.log as any[]).map((e) => e.kind)
    expect(kinds).toEqual(expect.arrayContaining(['create', 'void', 'price']))
    expect(out.tx.at(-1)!.created_by).toBe('u1')
    expect(out.tx[0].voidBy).toBe('u1')
  })
  it('insights and the daily summary run on real books', () => {
    const b = sample()
    expect(Array.isArray(advice(b, replay(b), today))).toBe(true)
    expect(dailySummary(b, today)).toMatch(/Sales KES/)
  })
})

describe('payroll, year end and documents', () => {
  it('a salary advance is recovered from the next payroll and the books balance', () => {
    const b = blank()
    b.emps.push({ id: 'e1', name: 'Wanjiru', basic: 30000, active: true })
    addTx(b, { type: 'capital', amount: 100000, pay: 'bank' })
    addTx(b, { type: 'advance', emp: 'e1', name: 'Wanjiru', amount: 5000, pay: 'cash' })
    expect(advanceBalances(b).e1).toBe(5000)
    const line = withAdvance({ emp: 'e1', name: 'Wanjiru', ...payCalc(30000) }, advanceBalances(b))
    expect(line.adv).toBe(5000)
    expect(line.net).toBeCloseTo(payCalc(30000).net - 5000)
    addTx(b, { type: 'payroll', month: today.slice(0, 7), lines: [line] })
    trial(b)
    expect(advanceBalances(b).e1).toBe(0)
    expect(bal(b, '1160')).toBeCloseTo(0)
    expect(-bal(b, '2150')).toBeCloseTo(line.net)
  })
  it('after a year-end close the balance sheet splits earlier profit and still balances', () => {
    const { b, it, wh } = setup()
    const end = addDaysStr(today, -10)
    b.yearEnds = [{ id: 'y', start: '2000-01-01', end, net: 0 }]
    addTx(b, { type: 'sale', lines: [{ item: it.id, qty: 1, price: 500 }], wh, pay: 'cash', customer: 'Walk-in' })
    const rep = makeReport(b, 'bs', { asAt: today })
    const labels = rep.rows.map((r) => String(r.c[0]))
    expect(labels.some((l) => l.startsWith('Retained earnings (closed years'))).toBe(true)
    expect(labels.some((l) => l.startsWith('Profit since'))).toBe(true)
    expect(Math.abs(Number(rep.rows.find((r) => r.c[0] === 'Balance check')!.c[1]))).toBeLessThan(0.05)
  })
  it('a delivery note lists quantities without prices', () => {
    const { b, it, wh } = setup()
    const t = addTx(b, { type: 'sale', lines: [{ item: it.id, qty: 4, price: 99 }], wh, pay: 'credit', customer: 'Otieno' })
    const dn = deliveryNote(b, t)
    expect(dn.title).toBe('Delivery note DN-' + t.no)
    expect(dn.rows[0].c).toEqual([it.name, it.code || '', 4, it.unit, '[   ]'])
    expect(JSON.stringify(dn.rows)).not.toContain('99')
  })
})

describe('barcodes and variants', () => {
  it('EAN-13 check digits are correct', () => {
    expect(ean13Check('400638133393')).toBe('1') // 4006381333931 is a real EAN
    expect(isEan13('4006381333931')).toBe(true)
    expect(isEan13('4006381333932')).toBe(false)
  })
  it('new in-store codes are valid, unique and skip codes already used', () => {
    const b = blank()
    const first = newCodes(b, 1).codes[0]
    b.items.push({ id: 'x', name: 'X', unit: 'pc', sell: 1, reorder: 0, packs: [], code: first } as any)
    const { codes } = newCodes(b, 3)
    expect(codes).toHaveLength(3)
    expect(codes.every(isEan13)).toBe(true)
    expect(codes).not.toContain(first)
    expect(new Set(codes).size).toBe(3)
  })
  it('variant combinations cover every pair', () => {
    expect(combos([['S', 'M'], ['Red', 'Blue']])).toEqual(['S / Red', 'S / Blue', 'M / Red', 'M / Blue'])
    expect(combos([[' 1L ', '', '2L'], []])).toEqual(['1L', '2L'])
  })
})

describe('random transactions never unbalance the books', () => {
  it('300 random entries', () => {
    let seed = 42
    const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648)
    const b = sample()
    const items = b.items.filter((i) => !i.raw),
      wh = b.whs[0].id
    const pays = ['cash', 'mpesa', 'bank']
    for (let i = 0; i < 300; i++) {
      const it = items[Math.floor(rnd() * items.length)],
        pay = pays[Math.floor(rnd() * 3)],
        qty = 1 + Math.floor(rnd() * 5),
        roll = rnd()
      const R = replay(b)
      if (roll < 0.35 && R.qty[it.id] >= qty) addTx(b, { type: 'sale', lines: [{ item: it.id, qty, price: 50 + Math.floor(rnd() * 200) }], wh, pay: rnd() < 0.2 ? 'credit' : pay, customer: rnd() < 0.5 ? 'Walk-in' : 'Kamau' })
      else if (roll < 0.55) addTx(b, { type: 'purchase', supplier: 'Bidco', wh, pay: rnd() < 0.3 ? 'credit' : pay, lines: [{ item: it.id, qty: qty * 3, cost: 40 + Math.floor(rnd() * 60), price: 0 }] })
      else if (roll < 0.65) addTx(b, { type: 'expense', cat: 'transport', amount: 50 + Math.floor(rnd() * 500), pay })
      else if (roll < 0.72 && num(R.deb['Kamau']) > 1) addTx(b, { type: 'receipt', customer: 'Kamau', amount: Math.min(num(R.deb['Kamau']), 100), wht: 0, pay, allocations: {} })
      else if (roll < 0.78 && R.qty[it.id] >= 1) addTx(b, { type: 'adjust', item: it.id, wh, qty: 1, reason: 'damaged' })
      else if (roll < 0.84 && R.qty[it.id] >= 1) addTx(b, { type: 'count', wh, lines: [{ item: it.id, diff: rnd() < 0.5 ? -1 : 2 }] })
      else if (roll < 0.9 && R.qty[it.id] >= 1) addTx(b, { type: 'creditnote', lines: [{ item: it.id, qty: 1, price: 100 }], wh, pay: 'cash', customer: 'Walk-in' })
      else if (b.tx.length) b.tx[Math.floor(rnd() * b.tx.length)].void = true
    }
    const R = trial(b)
    for (const it of items) expect(Number.isFinite(R.qty[it.id])).toBe(true)
    const p = plNums(b, R, '2000-01-01', today)
    expect(p.net).toBeCloseTo(p.sales - p.cogs + p.oinc - p.exp)
  })
})

function num(v: unknown) {
  return Number.isFinite(Number(v)) ? Number(v) : 0
}
