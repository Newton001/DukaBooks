import type { Book } from './types'
import { num, plNums, r2, replay } from './engine'

/** Short end-of-day summary for SMS (kept near one or two SMS pages). */
export function dailySummary(b: Book, date: string, lang: 'en' | 'sw' = 'en') {
  const R = replay(b)
  let sales = 0,
    cash = 0,
    mpesa = 0,
    credit = 0,
    count = 0
  for (const t of b.tx) {
    if (t.void || t.date !== date || t.type !== 'sale') continue
    const total = num(R.der[t.id]?.total)
    sales += total
    count++
    if (Array.isArray(t.splits) && t.splits.length)
      for (const s of t.splits) {
        if (s.pay === 'cash') cash += num(s.amount)
        else if (s.pay === 'mpesa') mpesa += num(s.amount)
      }
    else if (t.pay === 'cash') cash += total
    else if (t.pay === 'mpesa') mpesa += total
    else if (t.pay === 'credit') credit += total
  }
  const pl = plNums(b, R, date, date)
  const owed = Object.values(R.deb).reduce((s: number, v: any) => s + Math.max(0, num(v)), 0)
  const low = b.items.filter((i) => !i.raw && num(R.qty[i.id]) <= num(i.reorder)).length
  const k = (n: number) => 'KES ' + Math.round(n).toLocaleString('en-KE')
  const profit = r2(num(pl.gp))
  return lang === 'sw'
    ? `${b.shop} ${date}: Mauzo ${k(sales)} (${count}). Taslimu ${k(cash)}, M-Pesa ${k(mpesa)}, mkopo ${k(credit)}. Matumizi ${k(num(pl.exp))}. Faida ghafi ${k(profit)}. Wateja wanadaiwa ${k(owed)}.${low ? ` Bidhaa ${low} zinakwisha.` : ''}`
    : `${b.shop} ${date}: Sales ${k(sales)} (${count}). Cash ${k(cash)}, M-Pesa ${k(mpesa)}, credit ${k(credit)}. Expenses ${k(num(pl.exp))}. Gross profit ${k(profit)}. Customers owe ${k(owed)}.${low ? ` ${low} product(s) low on stock.` : ''}`
}
