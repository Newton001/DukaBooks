/**
 * Reports, ported from the prototype (rpPL, rpBS, ...). Each returns a table of formatted cells so the
 * same output feeds the screen, PDF and xlsx export. Money is computed in cents and formatted at the end.
 */
import {
  EXPENSE_CATS,
  FIXED_EXPENSE_ACCOUNTS,
  PAYROLL_LIABILITIES,
  buildChart,
  payOptions,
  type Chart,
} from './accounts';
import { replay, sortedTx } from './engine';
import {
  addDays,
  c2,
  daysBetween,
  dc,
  dueOn,
  fmt,
  isoDateAt,
  label,
  mname,
  n2,
  qf,
  stamp,
} from './format';
import type { AccountCode, Book, Cents, IsoDate, JournalEntry, ReplayResult, Tx } from './types';

export type Align = 'l' | 'r';
export interface Col {
  t: string;
  a?: Align;
}
/** h = heading, t = total, b = brought forward, n = note */
export interface Row {
  k?: 'h' | 't' | 'b' | 'n';
  c: string[];
}
export interface Report {
  cols: Col[];
  rows: Row[];
  sub: string;
  /** checks, in cents: must be 0 */
  diff?: Cents;
  cfdiff?: Cents;
  total?: Cents;
}

export const REPORTS = [
  ['srep', 'Sales by salesman'],
  ['empl', 'Empties held by customers'],
  ['vanr', 'Van closings and shortages'],
  ['etag', 'Expenses by tag'],
  ['pl', 'Profit and loss'],
  ['bs', 'Balance sheet'],
  ['sales', 'Sales report'],
  ['prod', 'Sales by product'],
  ['cus', 'Sales by customer'],
  ['purch', 'Purchase report'],
  ['exp', 'Expense list'],
  ['tax', 'Tax report'],
  ['ar', 'Aged receivable'],
  ['ap', 'Aged payable'],
  ['pt', 'Partner ledger'],
  ['sl', 'Stock ledger'],
  ['inv', 'Inventory valuation'],
  ['wh', 'Stock balance by warehouse'],
  ['gl', 'General ledger'],
  ['tb', 'Trial balance'],
  ['ratios', 'Financial ratios'],
  ['cf', 'Cash flow statement'],
  ['audit', 'Audit log'],
  ['payr', 'Payroll summary'],
  ['mfg', 'Production report'],
] as const;
export type ReportId = (typeof REPORTS)[number][0];

export interface ReportOptions {
  from: IsoDate;
  to: IsoDate;
  /** general ledger: account code or 'all' */
  acc?: string;
  /** partner ledger: 'all', 'c|Name' or 's|Name' */
  partner?: string;
  /** stock ledger filters */
  sitem?: string;
  swh?: string;
  /** organisation time zone, used for audit timestamps */
  timeZone?: string;
  /** shown on the payroll summary, from the statutory rate table */
  statutoryAsOf?: string;
}

interface Ctx {
  book: Book;
  R: ReplayResult;
  ch: Chart;
  tx: Tx[];
  o: Required<Pick<ReportOptions, 'from' | 'to' | 'timeZone'>> & ReportOptions;
}

// ---------- helpers ----------

export function accSum(
  J: JournalEntry[],
  acc: AccountCode,
  from?: IsoDate | null,
  to?: IsoDate | null,
) {
  let dr = 0;
  let cr = 0;
  for (const e of J) {
    if ((from && e.date < from) || (to && e.date > to)) continue;
    for (const l of e.lines)
      if (l.acc === acc) {
        dr += l.dr;
        cr += l.cr;
      }
  }
  return { dr, cr };
}

export function usedAccounts(J: JournalEntry[]): AccountCode[] {
  const m = new Set<string>();
  for (const e of J) for (const l of e.lines) m.add(l.acc);
  return [...m].sort();
}

export function balanceOf(R: ReplayResult, acc: AccountCode, to?: IsoDate | null): Cents {
  const x = accSum(R.J, acc, null, to ?? null);
  return x.dr - x.cr;
}

const inRange = (x: Tx, f: IsoDate, t: IsoDate) => !x.void && x.date >= f && x.date <= t;
const noRows = (cols: Col[], msg: string): Row[] => [{ c: [msg, ...cols.slice(1).map(() => '')] }];
const nz = (c: number) => Math.abs(c) > 0.4;

function settingsOf(book: Book) {
  const s = book.settings;
  return {
    tax: s.tax ?? 'none',
    totRate: s.totRate ?? 1,
    vatRate: s.vatRate ?? 16,
    vatRed: s.vatRed ?? 8,
  };
}

function itemById(book: Book, id: string) {
  return book.items.find((i) => i.id === id);
}
function whName(book: Book, id: string | undefined) {
  const w = book.whs.find((x) => x.id === id);
  return w ? w.name : (id ?? '');
}
function payBy(book: Book, n: number): Record<string, number[]> {
  const o: Record<string, number[]> = {};
  for (const [k] of payOptions(book)) o[k] = Array(n).fill(0);
  o.credit = Array(n).fill(0);
  return o;
}
function payLabel(ch: Chart, p: string) {
  return ch.payLabel[p] ?? p;
}

export function plNums(book: Book, R: ReplayResult, ch: Chart, f: IsoDate, t: IsoDate) {
  const v = (a: string, s: number) => {
    const x = accSum(R.J, a, f, t);
    return s > 0 ? x.cr - x.dr : x.dr - x.cr;
  };
  let sales = v('4000', 1);
  let cogs = v('5000', -1);
  let e = 0;
  let oi = 0;
  const ci = book.cats.map((c) => c.inc);
  for (const a of ch.ofType('cos')) cogs += v(a.code, -1);
  for (const a of ch.ofType('inc')) {
    if (ci.includes(a.code)) sales += v(a.code, 1);
    else oi += v(a.code, 1);
  }
  for (const a of [...FIXED_EXPENSE_ACCOUNTS, ...ch.ofType('exp').map((x) => x.code)])
    e += v(a, -1);
  return { sales, cogs, gp: sales - cogs, oinc: oi, exp: e, net: sales - cogs + oi - e };
}

/** One-line description and amount of a transaction (prototype txDesc). Amount in cents or null. */
export function describeTx(book: Book, R: ReplayResult, ch: Chart, tx: Tx): [string, Cents | null] {
  const d = R.der[tx.id];
  const total = d?.total ?? 0;
  const pl = (p: string) => payLabel(ch, p).toLowerCase();
  switch (tx.type) {
    case 'sale':
      if (tx.inv)
        return ['Invoice · ' + (tx.customer || '') + ' · due ' + label(tx.due || tx.date), total];
      return [
        'Sale ' +
          pl(tx.pay) +
          ' · ' +
          (tx.customer || 'Walk-in') +
          ' · ' +
          tx.lines.length +
          ' item' +
          (tx.lines.length === 1 ? '' : 's'),
        total,
      ];
    case 'purchase':
      return ['Purchase · ' + (tx.supplier || 'supplier') + ' · ' + pl(tx.pay), total];
    case 'expense':
      return [(tx.note || EXPENSE_CATS[tx.cat][1]) + ' · ' + pl(tx.pay), tx.amount];
    case 'receipt':
      return ['Received from ' + tx.customer, tx.amount];
    case 'supplierpay':
      return ['Paid ' + tx.supplier, tx.amount];
    case 'capital':
      return ['Capital introduced', tx.amount];
    case 'drawings':
      return ['Drawings', tx.amount];
    case 'creditnote':
      return [
        'Credit note · ' +
          (tx.customer || '') +
          (tx.empties ? ' · empties returned' : '') +
          (tx.ref ? ' · for ' + tx.ref : ''),
        total,
      ];
    case 'openbal':
      return ['Opening balance · ' + tx.name + ' (' + tx.party + ')', tx.amount];
    case 'vanclose':
      return [
        'Van closed · ' +
          whName(book, tx.van) +
          (tx.rep ? ' · ' + tx.rep : '') +
          (Math.abs(total) >= 50
            ? (total > 0 ? ' · short ' : ' · extra ') + fmt(Math.abs(total))
            : ' · nothing missing'),
        null,
      ];
    case 'transfer': {
      if (tx.lines)
        return [
          'Moved ' +
            tx.lines.length +
            ' item' +
            (tx.lines.length === 1 ? '' : 's') +
            ' ' +
            whName(book, tx.from) +
            ' to ' +
            whName(book, tx.to) +
            (tx.rep ? ' · ' + tx.rep : ''),
          null,
        ];
      const it = itemById(book, tx.item ?? '');
      return [
        'Moved ' +
          qf(tx.qty ?? 0) +
          ' ' +
          (it ? it.name : '') +
          ' ' +
          whName(book, tx.from) +
          ' to ' +
          whName(book, tx.to),
        null,
      ];
    }
    case 'adjust': {
      const it = itemById(book, tx.item);
      return [
        'Wrote off ' + qf(tx.qty) + ' ' + (it ? it.name : '') + ' (' + (tx.reason || 'loss') + ')',
        null,
      ];
    }
    case 'opening':
      return ['Opening stock · ' + whName(book, tx.wh), null];
    case 'journal':
      return ['Journal · ' + (tx.memo || ''), tx.lines.reduce((a, l) => a + (l.dr || 0), 0)];
    case 'payroll':
      return ['Payroll ' + tx.month + ' · ' + tx.lines.length + ' staff', total];
    case 'salarypay':
      return ['Salaries paid · ' + pl(tx.pay), tx.amount];
    case 'remit':
      return ['Paid ' + (ch.name[tx.acc] ?? tx.acc) + ' · ' + pl(tx.pay), tx.amount];
    case 'cashdiff':
      return [
        'Cash ' + (tx.amount >= 0 ? 'over' : 'short') + ' · ' + (tx.note || ''),
        Math.abs(tx.amount),
      ];
    case 'produce': {
      const po = itemById(book, tx.out);
      return ['Produced ' + qf(tx.outQty) + ' ' + (po ? po.name : ''), total];
    }
  }
}

// ---------- reports ----------

function rpPL({ R, ch, o: { from: f, to: t } }: Ctx): Report {
  const rows: Row[] = [];
  const v = (a: string, s: number) => {
    const x = accSum(R.J, a, f, t);
    return s > 0 ? x.cr - x.dr : x.dr - x.cr;
  };
  const sales = v('4000', 1);
  const cogs = v('5000', -1);
  let oi = 0,
    cs = 0,
    te = 0;
  rows.push({ k: 'h', c: ['Income'] }, { c: ['Sales', c2(sales)] });
  for (const a of ch.ofType('inc')) {
    const x = v(a.code, 1);
    if (nz(x)) {
      rows.push({ c: [a.name, c2(x)] });
      oi += x;
    }
  }
  rows.push({ k: 't', c: ['Total income', c2(sales + oi)] });
  rows.push({ k: 'h', c: ['Cost of sales'] }, { c: ['Cost of goods sold', c2(cogs)] });
  for (const a of ch.ofType('cos')) {
    const x = v(a.code, -1);
    if (nz(x)) {
      rows.push({ c: [a.name, c2(x)] });
      cs += x;
    }
  }
  const gp = sales + oi - cogs - cs;
  const ti = sales + oi;
  rows.push(
    { k: 't', c: ['Gross profit' + (ti ? ' (' + Math.round((gp / ti) * 100) + '%)' : ''), c2(gp)] },
    { k: 'h', c: ['Expenses'] },
  );
  for (const [acc, lab] of Object.values(EXPENSE_CATS)) {
    const x = v(acc, -1);
    if (nz(x)) {
      rows.push({ c: [lab, c2(x)] });
      te += x;
    }
  }
  const sl = v('5100', -1);
  if (nz(sl)) {
    rows.push({ c: ['Stock losses', c2(sl)] });
    te += sl;
  }
  for (const a of ['6095', '6100', '6110', '6120', '5300']) {
    const x = v(a, -1);
    if (nz(x)) {
      rows.push({ c: [ch.name[a]!, c2(x)] });
      te += x;
    }
  }
  for (const a of ch.ofType('exp')) {
    const x = v(a.code, -1);
    if (nz(x)) {
      rows.push({ c: [a.name, c2(x)] });
      te += x;
    }
  }
  rows.push({ k: 't', c: ['Total expenses', c2(te)] }, { k: 't', c: ['Net profit', c2(gp - te)] });
  return {
    cols: [{ t: 'Profit and loss', a: 'l' }, { t: 'KSh' }],
    rows,
    sub: 'From ' + f + ' to ' + t,
    total: gp - te,
  };
}

function rpBS({ R, ch, o: { to: t } }: Ctx): Report {
  const rows: Row[] = [];
  const bal = (a: string) => balanceOf(R, a, t);
  const cash = bal('1000'),
    mp = bal('1010'),
    bk = bal('1020');
  const xp = ch.extraPay.map((k) => bal(ch.payAcc[k]!));
  const deb = bal('1100'),
    inv = bal('1200'),
    cr0 = -bal('2000'),
    cap = -bal('3000'),
    dr = bal('3100');
  const sh = bal('1150'),
    wt = bal('1350');
  let pr = 0;
  const PL = [
    '4000',
    '5000',
    '5100',
    '5300',
    '6095',
    '6100',
    '6110',
    '6120',
    ...Object.values(EXPENSE_CATS).map((e) => e[0]),
  ];
  for (const ty of ['inc', 'cos', 'exp'] as const) for (const a of ch.ofType(ty)) PL.push(a.code);
  for (const a of PL) pr -= bal(a);
  let cr = cr0;
  for (const a of PAYROLL_LIABILITIES) cr += -bal(a);
  const cas = ch.ofType('ca'),
    fas = ch.ofType('fa'),
    cls = ch.ofType('cl'),
    lls = ch.ofType('ll'),
    eqs = ch.ofType('eq');
  let oa = 0,
    fx = 0,
    ol = 0,
    oe = 0;
  for (const a of cas) oa += bal(a.code);
  for (const a of fas) fx += bal(a.code);
  for (const a of [...cls, ...lls]) ol += -bal(a.code);
  for (const a of eqs) oe += -bal(a.code);
  const ta = cash + mp + bk + xp.reduce((a, b) => a + b, 0) + deb + inv + oa + fx + sh + wt;
  const liab = cr + ol;
  const eq = cap - dr + oe + pr;
  rows.push({ k: 'h', c: ['Assets'] }, { c: ['Cash', c2(cash)] }, { c: ['M-Pesa', c2(mp)] });
  if (nz(bk)) rows.push({ c: ['Bank', c2(bk)] });
  ch.extraPay.forEach((k, i) => {
    if (nz(xp[i]!)) rows.push({ c: [ch.payLabel[k]!, c2(xp[i]!)] });
  });
  rows.push({ c: ['Debtors', c2(deb)] }, { c: ['Inventory', c2(inv)] });
  if (nz(sh)) rows.push({ c: [ch.name['1150']!, c2(sh)] });
  if (nz(wt)) rows.push({ c: [ch.name['1350']!, c2(wt)] });
  for (const a of [...cas, ...fas]) {
    const x = bal(a.code);
    if (nz(x)) rows.push({ c: [a.name, c2(x)] });
  }
  rows.push({ k: 't', c: ['Total assets', c2(ta)] });
  rows.push({ k: 'h', c: ['Liabilities'] }, { c: ['Creditors', c2(cr0)] });
  for (const a of PAYROLL_LIABILITIES) {
    const x = -bal(a);
    if (nz(x)) rows.push({ c: [ch.name[a]!, c2(x)] });
  }
  for (const a of [...cls, ...lls]) {
    const x = -bal(a.code);
    if (nz(x)) rows.push({ c: [a.name, c2(x)] });
  }
  rows.push({ k: 't', c: ['Total liabilities', c2(liab)] });
  rows.push(
    { k: 'h', c: ['Owner’s equity'] },
    { c: ['Capital introduced', c2(cap)] },
    { c: ['Less drawings', c2(-dr)] },
  );
  for (const a of eqs) {
    const x = -bal(a.code);
    if (nz(x)) rows.push({ c: [a.name, c2(x)] });
  }
  rows.push({ c: ['Profit to date', c2(pr)] }, { k: 't', c: ['Total equity', c2(eq)] });
  rows.push(
    { k: 't', c: ['Liabilities plus equity', c2(liab + eq)] },
    { c: ['Difference (should be 0)', c2(ta - liab - eq)] },
  );
  return {
    cols: [{ t: 'Balance sheet', a: 'l' }, { t: 'KSh' }],
    rows,
    sub: 'As at ' + t,
    diff: ta - liab - eq,
  };
}

function rpExp({ R, ch, o: { from: f, to: t } }: Ctx): Report {
  let rows: Row[] = [];
  const tot: Record<string, number> = {};
  let all = 0;
  const cash = ch.cashCodes();
  for (const e of R.J) {
    if (e.date < f || e.date > t) continue;
    for (const l of e.lines) {
      if (l.acc.charAt(0) !== '6') continue;
      const by = e.lines.find((x) => x.cr && cash.includes(x.acc));
      const name = ch.name[l.acc] ?? l.acc;
      rows.push({
        c: [label(e.date), name, e.memo, by ? (ch.name[by.acc] ?? '') : '', c2(l.dr - l.cr)],
      });
      tot[name] = (tot[name] ?? 0) + l.dr - l.cr;
      all += l.dr - l.cr;
    }
  }
  if (!rows.length) rows = [{ c: ['No expenses in this period', '', '', '', ''] }];
  else {
    rows.push({ k: 't', c: ['Total', '', '', '', c2(all)] }, { k: 'h', c: ['By category'] });
    for (const k of Object.keys(tot)) rows.push({ c: [k, '', '', '', c2(tot[k]!)] });
  }
  return {
    cols: [
      { t: 'Date', a: 'l' },
      { t: 'Category', a: 'l' },
      { t: 'Description', a: 'l' },
      { t: 'Paid from', a: 'l' },
      { t: 'KSh' },
    ],
    rows,
    sub: 'From ' + f + ' to ' + t,
  };
}

function rpInv({ book, R }: Ctx): Report {
  const rows: Row[] = [];
  let tot = 0;
  for (const i of book.items) {
    const q = R.qty[i.id]!;
    const v = q * R.avg[i.id]!;
    tot += v;
    rows.push({ c: [i.name, i.unit, qf(q), c2(R.avg[i.id]!), c2(v), c2(i.sell)] });
  }
  if (!book.items.length) rows.push({ c: ['No products yet', '', '', '', '', ''] });
  rows.push({ k: 't', c: ['Total inventory at cost', '', '', '', c2(tot), ''] });
  return {
    cols: [
      { t: 'Item', a: 'l' },
      { t: 'Unit', a: 'l' },
      { t: 'Qty' },
      { t: 'Average cost' },
      { t: 'Value' },
      { t: 'Selling price' },
    ],
    rows,
    sub: 'Valued at weighted average cost, as at today',
    total: Math.round(tot),
  };
}

function rpWh({ book, R }: Ctx): Report {
  const cols: Col[] = [{ t: 'Item', a: 'l' }];
  const rows: Row[] = [];
  const val: Record<string, number> = {};
  for (const w of book.whs) {
    cols.push({ t: w.name });
    val[w.id] = 0;
  }
  cols.push({ t: 'Total' });
  for (const i of book.items) {
    const c = [i.name];
    for (const w of book.whs) {
      const q = R.stock[i.id]![w.id] ?? 0;
      val[w.id]! += q * R.avg[i.id]!;
      c.push(qf(q));
    }
    c.push(qf(R.qty[i.id]!));
    rows.push({ c });
  }
  if (!book.items.length) rows.push({ c: ['No products yet', ...book.whs.map(() => ''), ''] });
  const vr = ['Value at cost (KSh)'];
  let sum = 0;
  for (const w of book.whs) {
    vr.push(c2(val[w.id]!));
    sum += val[w.id]!;
  }
  vr.push(c2(sum));
  rows.push({ k: 't', c: vr });
  return { cols, rows, sub: 'Quantities by location, as at today' };
}

function rpGL({ R, ch, o }: Ctx): Report {
  const { from: f, to: t } = o;
  const acc = o.acc ?? 'all';
  const accs = acc === 'all' ? usedAccounts(R.J) : [acc];
  const rows: Row[] = [];
  for (const a of accs) {
    const op = accSum(R.J, a, '0000-00-00', addDays(f, -1));
    let run = op.dr - op.cr;
    rows.push({ k: 'h', c: [a + ' ' + (ch.name[a] ?? 'undefined')] });
    rows.push({ k: 'b', c: ['', '', 'Balance brought forward', '', '', dc(run)] });
    let dr = 0,
      cr = 0;
    for (const e of R.J) {
      if (e.date < f || e.date > t) continue;
      for (const l of e.lines) {
        if (l.acc !== a) continue;
        run += l.dr - l.cr;
        dr += l.dr;
        cr += l.cr;
        rows.push({
          c: [label(e.date), e.no, e.memo, l.dr ? c2(l.dr) : '', l.cr ? c2(l.cr) : '', dc(run)],
        });
      }
    }
    rows.push({ k: 't', c: ['', '', 'Total and closing balance', c2(dr), c2(cr), dc(run)] });
  }
  if (!accs.length) rows.push({ c: ['No entries', '', '', '', '', ''] });
  return {
    cols: [
      { t: 'Date', a: 'l' },
      { t: 'Ref', a: 'l' },
      { t: 'Description', a: 'l' },
      { t: 'Debit' },
      { t: 'Credit' },
      { t: 'Balance' },
    ],
    rows,
    sub: 'From ' + f + ' to ' + t,
  };
}

function rpCus({ R, tx, o: { from: f, to: t } }: Ctx): Report {
  const m: Record<string, { n: number; s: number; g: number }> = {};
  let rows: Row[] = [];
  let tn = 0,
    ts = 0,
    tg = 0;
  for (const x of tx) {
    if (x.void || (x.type !== 'sale' && x.type !== 'creditnote') || x.date < f || x.date > t)
      continue;
    const sg = x.type === 'creditnote' ? -1 : 1;
    const c = x.customer || 'Walk-in';
    const d = R.der[x.id]!;
    const e = (m[c] ??= { n: 0, s: 0, g: 0 });
    if (sg > 0) e.n++;
    e.s += sg * d.total;
    e.g += sg * (d.total - (d.cogs ?? 0));
  }
  for (const c of Object.keys(m).sort((a, b) => m[b]!.s - m[a]!.s)) {
    const e = m[c]!;
    tn += e.n;
    ts += e.s;
    tg += e.g;
    rows.push({ c: [c, String(e.n), c2(e.s), c2(e.g), c2(Math.max(0, R.deb[c] ?? 0))] });
  }
  if (!rows.length) rows = [{ c: ['No sales in this period', '', '', '', ''] }];
  else rows.push({ k: 't', c: ['Total', String(tn), c2(ts), c2(tg), ''] });
  return {
    cols: [
      { t: 'Customer', a: 'l' },
      { t: 'Sales (count)' },
      { t: 'Sales' },
      { t: 'Gross profit' },
      { t: 'Owes now' },
    ],
    rows,
    sub: 'From ' + f + ' to ' + t,
  };
}

function rpSales({ book, R, ch, tx, o: { from: f, to: t } }: Ctx): Report {
  const cols: Col[] = [
    { t: 'Date', a: 'l' },
    { t: 'Ref', a: 'l' },
    { t: 'CU invoice no.', a: 'l' },
    { t: 'Customer', a: 'l' },
    { t: 'Paid by', a: 'l' },
    { t: 'Sales' },
    { t: 'Cost' },
    { t: 'Profit' },
  ];
  const rows: Row[] = [];
  const T = [0, 0];
  const by = payBy(book, 3);
  let nocu = 0;
  for (const x of tx) {
    if ((x.type !== 'sale' && x.type !== 'creditnote') || !inRange(x, f, t)) continue;
    const sg = x.type === 'creditnote' ? -1 : 1;
    const d = R.der[x.id]!;
    const cogs = d.cogs ?? 0;
    const p = sg * (d.total - cogs);
    const b = by[x.pay] ?? (by[x.pay] = [0, 0, 0]);
    if (x.type === 'sale' && x.inv && !x.cu) nocu++;
    rows.push({
      c: [
        label(x.date),
        x.no,
        (x.type === 'sale' && x.cu) || '',
        (x.customer || 'Walk-in') + (sg < 0 ? ' (credit note)' : ''),
        payLabel(ch, x.pay),
        c2(sg * d.total),
        c2(sg * cogs),
        c2(p),
      ],
    });
    T[0]! += sg * d.total;
    T[1]! += sg * cogs;
    b[0]!++;
    b[1]! += sg * d.total;
    b[2]! += p;
  }
  if (!rows.length)
    return { cols, rows: noRows(cols, 'No sales in this period'), sub: 'From ' + f + ' to ' + t };
  rows.push(
    { k: 't', c: ['Total', '', '', '', '', c2(T[0]!), c2(T[1]!), c2(T[0]! - T[1]!)] },
    { k: 'h', c: ['By payment method'] },
  );
  for (const k of Object.keys(by)) {
    const b = by[k]!;
    rows.push({
      c: [
        payLabel(ch, k) + ' (' + b[0] + ' sales)',
        '',
        '',
        '',
        '',
        c2(b[1]!),
        c2(b[1]! - b[2]!),
        c2(b[2]!),
      ],
    });
  }
  if (nocu)
    rows.push({
      k: 'n',
      c: [nocu + ' invoice' + (nocu === 1 ? ' has' : 's have') + ' no CU invoice number.'],
    });
  return { cols, rows, sub: 'From ' + f + ' to ' + t, total: T[0]! };
}

function rpPurch({ book, R, ch, tx, o: { from: f, to: t } }: Ctx): Report {
  const cols: Col[] = [
    { t: 'Date', a: 'l' },
    { t: 'Ref', a: 'l' },
    { t: 'Supplier', a: 'l' },
    { t: 'Supplier invoice', a: 'l' },
    { t: 'Supplier CU no.', a: 'l' },
    { t: 'Goods to', a: 'l' },
    { t: 'Paid by', a: 'l' },
    { t: 'Amount' },
  ];
  const rows: Row[] = [];
  let T = 0;
  const sup: Record<string, number> = {};
  const by = payBy(book, 2);
  let nocu = 0;
  for (const x of tx) {
    if (x.type !== 'purchase' || !inRange(x, f, t)) continue;
    const a = R.der[x.id]!.total;
    const s = x.supplier || 'supplier';
    if (!x.vcu) nocu++;
    const pl = payLabel(ch, x.pay);
    rows.push({
      c: [
        label(x.date),
        x.no,
        s,
        x.vref || '',
        x.vcu || '',
        whName(book, x.wh),
        pl === 'Credit' ? 'Not yet paid' : pl,
        c2(a),
      ],
    });
    T += a;
    sup[s] = (sup[s] ?? 0) + a;
    const b = by[x.pay] ?? (by[x.pay] = [0, 0]);
    b[0]!++;
    b[1]! += a;
  }
  if (!rows.length)
    return {
      cols,
      rows: noRows(cols, 'No purchases in this period'),
      sub: 'From ' + f + ' to ' + t,
    };
  rows.push(
    { k: 't', c: ['Total', '', '', '', '', '', '', c2(T)] },
    { k: 'h', c: ['By supplier'] },
  );
  for (const k of Object.keys(sup).sort((a, b) => sup[b]! - sup[a]!))
    rows.push({ c: [k, '', '', '', '', '', '', c2(sup[k]!)] });
  rows.push({ k: 'h', c: ['By how it was paid'] });
  for (const k of Object.keys(by))
    rows.push({
      c: [
        (k === 'credit' ? 'On credit' : payLabel(ch, k)) + ' (' + by[k]![0] + ' purchases)',
        '',
        '',
        '',
        '',
        '',
        '',
        c2(by[k]![1]!),
      ],
    });
  if (nocu)
    rows.push({
      k: 'n',
      c: [
        nocu +
          ' purchase' +
          (nocu === 1 ? ' has' : 's have') +
          ' no supplier CU number. KRA may not allow input VAT without a valid eTIMS invoice.',
      ],
    });
  return { cols, rows, sub: 'From ' + f + ' to ' + t, total: T };
}

function unitCosts(R: ReplayResult) {
  const m: Record<string, number> = {};
  for (const x of R.moves)
    if (x.k === 'sale' || x.k === 'creditnote') m[x.no + '|' + x.item] = x.cost;
  return m;
}

function rpProd({ book, R, tx, o: { from: f, to: t } }: Ctx): Report {
  const cols: Col[] = [
    { t: 'Product', a: 'l' },
    { t: 'Unit', a: 'l' },
    { t: 'Qty sold' },
    { t: 'Sales' },
    { t: 'Cost' },
    { t: 'Profit' },
    { t: 'Margin' },
  ];
  const uc = unitCosts(R);
  const m: Record<string, { q: number; s: number; c: number }> = {};
  const rows: Row[] = [];
  const T = [0, 0];
  for (const x of tx) {
    if ((x.type !== 'sale' && x.type !== 'creditnote') || !inRange(x, f, t)) continue;
    const sg = x.type === 'creditnote' ? -1 : 1;
    for (const l of x.lines) {
      const e = (m[l.item] ??= { q: 0, s: 0, c: 0 });
      e.q += sg * l.qty;
      e.s += sg * l.qty * l.price;
      e.c += sg * l.qty * (uc[x.no + '|' + l.item] ?? 0);
    }
  }
  for (const id of Object.keys(m).sort((a, b) => m[b]!.s - m[a]!.s)) {
    const e = m[id]!;
    const it = itemById(book, id);
    T[0]! += e.s;
    T[1]! += e.c;
    rows.push({
      c: [
        it ? it.name : id,
        it ? it.unit : '',
        qf(e.q),
        c2(e.s),
        c2(e.c),
        c2(e.s - e.c),
        e.s ? Math.round(((e.s - e.c) / e.s) * 100) + '%' : '',
      ],
    });
  }
  if (!rows.length)
    return { cols, rows: noRows(cols, 'No sales in this period'), sub: 'From ' + f + ' to ' + t };
  rows.push({
    k: 't',
    c: [
      'Total',
      '',
      '',
      c2(T[0]!),
      c2(T[1]!),
      c2(T[0]! - T[1]!),
      T[0] ? Math.round(((T[0]! - T[1]!) / T[0]!) * 100) + '%' : '',
    ],
  });
  return { cols, rows, sub: 'From ' + f + ' to ' + t, total: T[0]! };
}

function rpTax({
  book,
  R,
  tx,
  o: { from: f, to: t },
}: Ctx): Report & { tax?: Cents; out?: Cents; inp?: Cents } {
  const s = settingsOf(book);
  const sub = 'From ' + f + ' to ' + t;
  let rows: Row[] = [];
  if (s.tax === 'tot') {
    const cols: Col[] = [
      { t: 'Turnover tax', a: 'l' },
      { t: 'Gross sales' },
      { t: 'Rate' },
      { t: 'Tax due' },
      { t: 'Due date', a: 'l' },
    ];
    const g: Record<string, number> = {};
    let G = 0,
      D = 0;
    for (const x of tx)
      if ((x.type === 'sale' || x.type === 'creditnote') && inRange(x, f, t)) {
        const k = x.date.slice(0, 7);
        g[k] = (g[k] ?? 0) + (x.type === 'creditnote' ? -1 : 1) * R.der[x.id]!.total;
      }
    const keys = Object.keys(g).sort();
    for (const k of keys) {
      const d = (g[k]! * s.totRate) / 100;
      G += g[k]!;
      D += d;
      rows.push({ c: [mname(k), c2(g[k]!), qf(s.totRate) + '%', c2(d), dueOn(k)] });
    }
    if (!keys.length) rows = noRows(cols, 'No sales in this period');
    else rows.push({ k: 't', c: ['Total', c2(G), '', c2(D), ''] });
    rows.push(
      {
        k: 'n',
        c: [
          'Turnover tax is worked out on gross sales for each month, at the rate saved in Settings.',
        ],
      },
      { k: 'n', c: ['The return and payment are due on the 20th of the following month.'] },
      { k: 'n', c: ['Choose whole months in the dates above so that each row matches a return.'] },
      {
        k: 'n',
        c: [
          'Rates and thresholds are set by KRA. Check them with KRA or a tax adviser before you file.',
        ],
      },
    );
    return { cols, rows, sub, total: G, tax: Math.round(D) };
  }
  if (s.tax === 'vat') {
    const vc: Col[] = [
      { t: 'VAT', a: 'l' },
      { t: 'Standard' },
      { t: 'Reduced' },
      { t: 'Zero-rated' },
      { t: 'Exempt' },
      { t: 'Not set' },
      { t: 'Output VAT' },
      { t: 'Input VAT' },
      { t: 'Net VAT' },
    ];
    type M = {
      std: number;
      red: number;
      zero: number;
      exempt: number;
      unset: number;
      pstd: number;
      pred: number;
    };
    const cls = (id: string): 'std' | 'red' | 'zero' | 'exempt' | 'unset' => {
      const it = itemById(book, id);
      return it && it.vat ? it.vat : 'unset';
    };
    const mo: Record<string, M> = {};
    let nocu = 0,
      nbill = 0;
    const get = (k: string) =>
      (mo[k] ??= { std: 0, red: 0, zero: 0, exempt: 0, unset: 0, pstd: 0, pred: 0 });
    for (const x of tx) {
      if (!inRange(x, f, t)) continue;
      const k = x.date.slice(0, 7);
      if (x.type === 'sale') {
        if (x.inv && !x.cu) nocu++;
        for (const l of x.lines) get(k)[cls(l.item)] += l.qty * l.price;
      }
      if (x.type === 'creditnote') for (const l of x.lines) get(k)[cls(l.item)] -= l.qty * l.price;
      if (x.type === 'purchase') {
        if (!x.vcu) nbill++;
        for (const l of x.lines) {
          const c = cls(l.item);
          if (c === 'std') get(k).pstd += l.qty * l.cost;
          if (c === 'red') get(k).pred += l.qty * l.cost;
        }
      }
    }
    const r = s.vatRate,
      rr = s.vatRed;
    const T = { std: 0, red: 0, zero: 0, exempt: 0, unset: 0, out: 0, inp: 0 };
    const ks = Object.keys(mo).sort();
    for (const k of ks) {
      const m = mo[k]!;
      const out = (m.std * r) / (100 + r) + (m.red * rr) / (100 + rr);
      const inp = (m.pstd * r) / (100 + r) + (m.pred * rr) / (100 + rr);
      T.std += m.std;
      T.red += m.red;
      T.zero += m.zero;
      T.exempt += m.exempt;
      T.unset += m.unset;
      T.out += out;
      T.inp += inp;
      rows.push({
        c: [
          mname(k),
          c2(m.std),
          c2(m.red),
          c2(m.zero),
          c2(m.exempt),
          c2(m.unset),
          c2(out),
          c2(inp),
          c2(out - inp),
        ],
      });
    }
    if (!ks.length) rows = noRows(vc, 'No sales or purchases in this period');
    else
      rows.push({
        k: 't',
        c: [
          'Total',
          c2(T.std),
          c2(T.red),
          c2(T.zero),
          c2(T.exempt),
          c2(T.unset),
          c2(T.out),
          c2(T.inp),
          c2(T.out - T.inp),
        ],
      });
    rows.push(
      {
        k: 'n',
        c: [
          'Prices are taken to include VAT. Output VAT = sales x rate / (100 + rate), worked out for the standard rate (' +
            qf(r) +
            '%) and the reduced rate (' +
            qf(rr) +
            '%).',
        ],
      },
      {
        k: 'n',
        c: [
          'Zero-rated sales carry no VAT, and input VAT on the related purchases can be claimed. Exempt sales carry no VAT, and input VAT on the related purchases cannot be claimed. This report counts input VAT on standard and reduced-rate purchases only.',
        ],
      },
      {
        k: 'n',
        c: [
          'Input VAT needs a valid eTIMS invoice from the supplier. Enter the supplier CU number on each purchase.',
        ],
      },
      {
        k: 'n',
        c: [
          "Set each product's VAT class under Settings, Products. Products with no class are not taxed here.",
        ],
      },
      { k: 'n', c: ['The return and payment are due on the 20th of the following month.'] },
    );
    if (nbill)
      rows.push({
        k: 'n',
        c: [
          nbill +
            ' purchase' +
            (nbill === 1 ? ' has' : 's have') +
            ' no supplier CU number in this period.',
        ],
      });
    if (nocu)
      rows.push({
        k: 'n',
        c: [
          nocu +
            ' customer invoice' +
            (nocu === 1 ? ' has' : 's have') +
            ' no CU invoice number in this period.',
        ],
      });
    if (T.unset > 0)
      rows.push({
        k: 'n',
        c: [
          'Some sales come from products with no VAT class yet. Set them to get a correct figure.',
        ],
      });
    return {
      cols: vc,
      rows,
      sub: sub + ' at ' + qf(r) + '% and ' + qf(rr) + '%',
      out: Math.round(T.out),
      inp: Math.round(T.inp),
    };
  }
  let x2 = 0;
  for (const x of tx)
    if ((x.type === 'sale' || x.type === 'creditnote') && inRange(x, f, t))
      x2 += (x.type === 'creditnote' ? -1 : 1) * R.der[x.id]!.total;
  return {
    cols: [{ t: 'Tax report', a: 'l' }, { t: 'KSh' }],
    rows: [
      { c: ['Gross sales in this period', c2(x2)] },
      { k: 'n', c: ['Tax is not set up yet.'] },
      {
        k: 'n',
        c: [
          'Open Settings, Tax, and choose turnover tax or VAT. This report then works out what is due.',
        ],
      },
    ],
    sub,
  };
}

function rpAged(isAR: boolean, { book, ch, o: { to: t } }: Ctx): Report {
  const A = replay(book, { upTo: t, chart: ch });
  const Q = isAR ? A.debQ : A.credQ;
  const cols: Col[] = [
    { t: isAR ? 'Customer' : 'Supplier', a: 'l' },
    { t: '0 to 30 days' },
    { t: '31 to 60 days' },
    { t: '61 to 90 days' },
    { t: 'Over 90 days' },
    { t: 'Total' },
  ];
  const list: { n: string; b: number[]; sum: number }[] = [];
  const T = [0, 0, 0, 0];
  for (const n of Object.keys(Q)) {
    const b = [0, 0, 0, 0];
    for (const e of Q[n]!) {
      if (e.amt <= 0.5) continue;
      const d = daysBetween(e.date, t);
      b[d <= 30 ? 0 : d <= 60 ? 1 : d <= 90 ? 2 : 3]! += e.amt;
    }
    const sum = b[0]! + b[1]! + b[2]! + b[3]!;
    if (sum > 0.5) list.push({ n, b, sum });
  }
  list.sort((a, b) => b.sum - a.sum);
  let rows: Row[] = list.map((e) => {
    for (let i = 0; i < 4; i++) T[i]! += e.b[i]!;
    return { c: [e.n, c2(e.b[0]!), c2(e.b[1]!), c2(e.b[2]!), c2(e.b[3]!), c2(e.sum)] };
  });
  const tot = T[0]! + T[1]! + T[2]! + T[3]!;
  if (!rows.length)
    rows = noRows(
      cols,
      isAR ? 'No customer owes you on this date' : 'You owe no supplier on this date',
    );
  else rows.push({ k: 't', c: ['Total', c2(T[0]!), c2(T[1]!), c2(T[2]!), c2(T[3]!), c2(tot)] });
  rows.push({
    k: 'n',
    c: [
      'Age counts the days since the ' +
        (isAR ? 'credit sale' : 'credit purchase') +
        '. Payments clear the oldest balance first.',
    ],
  });
  return { cols, rows, sub: 'As at ' + t, total: tot };
}

function rpPartner({ R, ch, tx, o }: Ctx): Report {
  const { from: f, to: t } = o;
  const sel = o.partner ?? 'all';
  const E: Record<string, { date: IsoDate; no: string; desc: string; dr: number; cr: number }[]> =
    {};
  const add = (k: string, x: Tx, desc: string, dr: number, cr: number) =>
    (E[k] ??= []).push({ date: x.date, no: x.no, desc, dr, cr });
  for (const x of tx) {
    if (x.void) continue;
    if (x.type === 'sale' && x.pay === 'credit')
      add('c|' + x.customer, x, 'Sale on credit', R.der[x.id]!.total, 0);
    if (x.type === 'receipt')
      add(
        'c|' + x.customer,
        x,
        'Payment received (' +
          payLabel(ch, x.pay) +
          ')' +
          (x.wht ? ' + withholding tax ' + c2(x.wht) : ''),
        0,
        x.amount + (x.wht || 0),
      );
    if (x.type === 'creditnote' && x.pay === 'credit')
      add(
        'c|' + x.customer,
        x,
        'Credit note' + (x.empties ? ' (empties returned)' : ''),
        0,
        R.der[x.id]!.total,
      );
    if (x.type === 'openbal')
      add(
        (x.party === 'customer' ? 'c|' : 's|') + x.name,
        x,
        'Opening balance',
        x.party === 'customer' ? x.amount : 0,
        x.party === 'customer' ? 0 : x.amount,
      );
    if (x.type === 'purchase' && x.pay === 'credit')
      add('s|' + x.supplier, x, 'Purchase on credit', 0, R.der[x.id]!.total);
    if (x.type === 'supplierpay')
      add('s|' + x.supplier, x, 'Payment made (' + payLabel(ch, x.pay) + ')', x.amount, 0);
  }
  const keys =
    sel === 'all'
      ? Object.keys(E).sort((a, b) =>
          a.charAt(0) === b.charAt(0) ? (a < b ? -1 : 1) : a.charAt(0) === 'c' ? -1 : 1,
        )
      : [sel];
  let rows: Row[] = [];
  for (const k of keys) {
    const list = E[k] ?? [];
    let run = 0,
      dr = 0,
      cr = 0;
    const inR: Row[] = [];
    for (const e of list) if (e.date < f) run += e.dr - e.cr;
    const bf = run;
    for (const e of list) {
      if (e.date < f || e.date > t) continue;
      run += e.dr - e.cr;
      dr += e.dr;
      cr += e.cr;
      inR.push({
        c: [label(e.date), e.no, e.desc, e.dr ? c2(e.dr) : '', e.cr ? c2(e.cr) : '', dc(run)],
      });
    }
    if (!inR.length && Math.abs(bf) < 0.5) continue;
    rows.push(
      { k: 'h', c: [(k.charAt(0) === 'c' ? 'Customer: ' : 'Supplier: ') + k.slice(2)] },
      { k: 'b', c: ['', '', 'Balance brought forward', '', '', dc(bf)] },
    );
    rows = rows.concat(inR);
    rows.push({ k: 't', c: ['', '', 'Totals and closing balance', c2(dr), c2(cr), dc(run)] });
  }
  const cols: Col[] = [
    { t: 'Date', a: 'l' },
    { t: 'Ref', a: 'l' },
    { t: 'Description', a: 'l' },
    { t: 'Debit' },
    { t: 'Credit' },
    { t: 'Balance' },
  ];
  if (!rows.length) rows = noRows(cols, 'No entries in this period');
  else
    rows.push({
      k: 'n',
      c: [
        'Debit balance: the customer owes you. Credit balance: you owe the supplier. Credit sales and purchases only.',
      ],
    });
  return { cols, rows, sub: 'From ' + f + ' to ' + t };
}

function rpStock({ book, R, o }: Ctx): Report {
  const { from: f, to: t } = o;
  const item = o.sitem ?? 'all';
  const wh = o.swh ?? 'all';
  const ids = item === 'all' ? book.items.map((i) => i.id) : [item];
  let rows: Row[] = [];
  for (const id of ids) {
    const it = itemById(book, id);
    if (!it) continue;
    const mv = R.moves.filter(
      (m) => m.item === id && (wh === 'all' ? m.k !== 'transfer' : m.wh === wh),
    );
    let qty = 0,
      avg = 0,
      tin = 0,
      tout = 0;
    const inR: Row[] = [];
    for (const m of mv)
      if (m.date < f) {
        qty += m.q;
        avg = m.avg;
      }
    const bq = qty,
      bv = qty * avg;
    for (const m of mv) {
      if (m.date < f || m.date > t) continue;
      qty += m.q;
      avg = m.avg;
      if (m.q > 0) tin += m.q;
      else tout -= m.q;
      const d =
        m.k === 'opening'
          ? 'Opening stock'
          : m.k === 'purchase'
            ? 'Purchase from ' + m.p
            : m.k === 'sale'
              ? 'Sale to ' + m.p
              : m.k === 'adjust'
                ? 'Written off: ' + m.p
                : m.k === 'creditnote'
                  ? 'Returned by ' + m.p
                  : m.k === 'produce'
                    ? m.q < 0
                      ? 'Used in production'
                      : 'Produced'
                    : (m.q < 0 ? 'Transfer to ' : 'Transfer from ') + whName(book, m.w2);
      inR.push({
        c: [
          label(m.date),
          m.no,
          d,
          whName(book, m.wh),
          m.q > 0 ? qf(m.q) : '',
          m.q < 0 ? qf(-m.q) : '',
          c2(m.cost),
          qf(qty),
          c2(qty * avg),
        ],
      });
    }
    if (!inR.length && Math.abs(bq) < 1e-9) continue;
    rows.push(
      { k: 'h', c: [it.name + ' (' + it.unit + ')'] },
      { k: 'b', c: ['', '', 'Balance brought forward', '', '', '', '', qf(bq), c2(bv)] },
    );
    rows = rows.concat(inR);
    rows.push({
      k: 't',
      c: ['', '', 'Totals and closing balance', '', qf(tin), qf(tout), '', qf(qty), c2(qty * avg)],
    });
  }
  const cols: Col[] = [
    { t: 'Date', a: 'l' },
    { t: 'Ref', a: 'l' },
    { t: 'Movement', a: 'l' },
    { t: 'Location', a: 'l' },
    { t: 'In' },
    { t: 'Out' },
    { t: 'Unit cost' },
    { t: 'Balance qty' },
    { t: 'Balance value' },
  ];
  if (!rows.length) rows = noRows(cols, 'No stock movements in this period');
  return {
    cols,
    rows,
    sub: 'From ' + f + ' to ' + t + (wh === 'all' ? '' : ' at ' + whName(book, wh)),
  };
}

function rpCF({ book, R, ch, o: { from: f, to: t } }: Ctx): Report {
  const f0 = addDays(f, -1);
  const B = (a: string, to: IsoDate) => balanceOf(R, a, to);
  const d = (a: string) => B(a, t) - B(a, f0);
  const rows: Row[] = [];
  const pn = plNums(book, R, ch, f, t);
  let dep = 0;
  for (const a of ch.ofType('exp'))
    if (a.dep) {
      const x = accSum(R.J, a.code, f, t);
      dep += x.dr - x.cr;
    }
  let op = pn.net;
  const add = (lab: string, v: number, keep?: boolean) => {
    if (nz(v) || keep) rows.push({ c: [lab, c2(v)] });
    return v;
  };
  rows.push({ k: 'h', c: ['Cash flow from operating activities'] });
  add('Net profit for the period', pn.net, true);
  if (nz(dep)) {
    add('Add back: depreciation and other non-cash costs', dep);
    op += dep;
  }
  op += add('Decrease (increase) in debtors', -d('1100'));
  op += add('Decrease (increase) in inventory', -d('1200'));
  op += add('Decrease (increase) in ' + ch.name['1150']!.toLowerCase(), -d('1150'));
  op += add('Decrease (increase) in withholding tax credit', -d('1350'));
  for (const a of ch.ofType('ca')) op += add('Decrease (increase) in ' + a.name, -d(a.code));
  op += add('Increase (decrease) in creditors', -d('2000'));
  let pay = 0;
  for (const a of PAYROLL_LIABILITIES) pay += -d(a);
  op += add('Increase (decrease) in payroll liabilities', pay);
  for (const a of ch.ofType('cl')) op += add('Increase (decrease) in ' + a.name, -d(a.code));
  rows.push({ k: 't', c: ['Net cash from operating activities', c2(op)] });
  let inv = 0,
    fx = 0;
  for (const a of ch.ofType('fa')) fx += d(a.code);
  rows.push({ k: 'h', c: ['Cash flow from investing activities'] });
  inv += add('Fixed assets bought (sold)', -(fx + dep));
  rows.push({ k: 't', c: ['Net cash from investing activities', c2(inv)] });
  let fin = 0;
  rows.push({ k: 'h', c: ['Cash flow from financing activities'] });
  fin += add('Capital introduced by the owner', -d('3000'));
  fin += add('Drawings taken by the owner', -d('3100'));
  for (const a of ch.ofType('eq')) fin += add(a.name, -d(a.code));
  for (const a of ch.ofType('ll')) fin += add(a.name, -d(a.code));
  rows.push({ k: 't', c: ['Net cash from financing activities', c2(fin)] });
  const net = op + inv + fin;
  const cash = ch.cashCodes();
  const open = cash.reduce((a, c) => a + B(c, f0), 0);
  const close = cash.reduce((a, c) => a + B(c, t), 0);
  rows.push(
    { k: 'h', c: ['Cash and M-Pesa'] },
    { c: ['Net increase (decrease) in cash', c2(net)] },
    { c: ['Cash and M-Pesa at the start', c2(open)] },
    { k: 't', c: ['Cash and M-Pesa at the end', c2(open + net)] },
    { c: ['Per the books at the end date', c2(close)] },
    { c: ['Difference (should be 0)', c2(open + net - close)] },
  );
  rows.push({
    k: 'n',
    c: [
      'Indirect method: starts from net profit and adjusts for money tied up in debtors, stock and creditors. Cash means Cash, M-Pesa, Bank and every payment account you add.',
    ],
  });
  rows.push({
    k: 'n',
    c: [
      'Money you take out as drawings or put in as capital is shown under financing. Fixed assets and loans come from accounts you add under Chart of accounts.',
    ],
  });
  return {
    cols: [{ t: 'Cash flow statement', a: 'l' }, { t: 'KSh' }],
    rows,
    sub: 'From ' + f + ' to ' + t,
    cfdiff: open + net - close,
  };
}

function rpAudit({ book, R, ch, tx, o: { from: f, to: t, timeZone } }: Ctx): Report {
  const ev: { ts: number; c: string[] }[] = [];
  for (const x of tx) {
    const d = describeTx(book, R, ch, x);
    const a = d[1] != null ? c2(d[1]) : '';
    const added = x.ts ? isoDateAt(x.ts, timeZone) : x.date;
    if (added >= f && added <= t)
      ev.push({
        ts: x.ts || 0,
        c: [x.ts ? stamp(x.ts, timeZone) : label(x.date), 'Added', x.no + ' ' + d[0], a],
      });
    if (x.void && x.voidTs) {
      const vd = isoDateAt(x.voidTs, timeZone);
      if (vd >= f && vd <= t)
        ev.push({ ts: x.voidTs, c: [stamp(x.voidTs, timeZone), 'Voided', x.no + ' ' + d[0], a] });
    }
  }
  ev.sort((a, b) => b.ts - a.ts);
  const cols: Col[] = [
    { t: 'When', a: 'l' },
    { t: 'Action', a: 'l' },
    { t: 'Entry', a: 'l' },
    { t: 'Amount' },
  ];
  let rows: Row[] = ev.slice(0, 400).map((e) => ({ c: e.c }));
  if (!rows.length) rows = noRows(cols, 'No activity in this period');
  rows.push({
    k: 'n',
    c: [
      'Every entry is stamped when it is made and when it is voided. Entries are never deleted, only voided.',
    ],
  });
  if (ev.length > 400)
    rows.push({
      k: 'n',
      c: ['Showing the latest 400 of ' + ev.length + '. Narrow the dates to see the rest.'],
    });
  return { cols, rows, sub: 'From ' + f + ' to ' + t };
}

function rpTB({ R, ch, o: { to: t } }: Ctx): Report {
  const rows: Row[] = [];
  let D = 0,
    C = 0;
  for (const a of usedAccounts(R.J)) {
    const x = accSum(R.J, a, null, t);
    const v = x.dr - x.cr;
    rows.push({
      c: [a + ' ' + (ch.name[a] ?? 'undefined'), v > 0 ? c2(v) : '', v < 0 ? c2(-v) : ''],
    });
    if (v > 0) D += v;
    else C -= v;
  }
  rows.push({ k: 't', c: ['Total', c2(D), c2(C)] });
  return {
    cols: [{ t: 'Account', a: 'l' }, { t: 'Debit' }, { t: 'Credit' }],
    rows,
    sub: 'As at ' + t,
    diff: D - C,
  };
}

export function ratioNums(book: Book, R: ReplayResult, ch: Chart, f: IsoDate, t: IsoDate) {
  const bal = (a: string, to?: IsoDate) => balanceOf(R, a, to ?? t);
  const cash = bal('1000');
  const mp = ch.cashCodes().reduce((a, c) => a + bal(c), 0) - cash;
  const deb = bal('1100'),
    inv = bal('1200'),
    cred = -bal('2000');
  let cl = cred,
    oa = bal('1150') + bal('1350'),
    fx = 0,
    ll = 0;
  for (const a of PAYROLL_LIABILITIES) cl += -bal(a);
  for (const a of ch.ofType('ca')) oa += bal(a.code);
  for (const a of ch.ofType('fa')) fx += bal(a.code);
  for (const a of ch.ofType('cl')) cl += -bal(a.code);
  for (const a of ch.ofType('ll')) ll += -bal(a.code);
  const ca = cash + mp + deb + inv + oa;
  const eq = ca + fx - cl - ll;
  const pn = plNums(book, R, ch, f, t);
  const days = Math.max(1, daysBetween(f, t) + 1);
  const invO = bal('1200', addDays(f, -1));
  const avgInv = invO > 0 ? (invO + inv) / 2 : inv;
  let cs = 0,
    cp = 0;
  for (const x of book.tx) {
    if (!inRange(x, f, t)) continue;
    if (x.type === 'sale' && x.pay === 'credit') cs += R.der[x.id]!.total;
    if (x.type === 'purchase' && x.pay === 'credit') cp += R.der[x.id]!.total;
  }
  const H = 50; // half a shilling, in cents: the prototype's 0.005 threshold
  const cur = cl > H / 100 ? ca / cl : null;
  const quick = cl > H / 100 ? (cash + mp + deb) / cl : null;
  const cashr = cl > H / 100 ? (cash + mp) / cl : null;
  const gm = pn.sales > 0 ? (pn.gp / pn.sales) * 100 : null;
  const nm = pn.sales > 0 ? (pn.net / pn.sales) * 100 : null;
  const er = pn.sales > 0 ? (pn.exp / pn.sales) * 100 : null;
  const mk = pn.cogs > 0 ? (pn.gp / pn.cogs) * 100 : null;
  const roe = eq > 0.5 ? (pn.net / eq) * 100 : null;
  const de = eq > 0.5 ? (cl + ll) / eq : null;
  const la = ca + fx > 0.5 ? ((cl + ll) / (ca + fx)) * 100 : null;
  const turn = pn.cogs > 0 && avgInv > 0 ? pn.cogs / avgInv : null;
  const dio = turn ? days / turn : null;
  const dso = cs > 0 ? (deb / cs) * days : null;
  const dpo = cp > 0 ? (cred / cp) * days : null;
  const ccc = dio != null && dso != null && dpo != null ? dio + dso - dpo : null;
  return {
    days,
    cash,
    mp,
    deb,
    inv,
    cred,
    cl,
    ca,
    eq,
    ...pn,
    cs,
    cp,
    cur,
    quick,
    cashr,
    gm,
    nm,
    er,
    mk,
    roe,
    de,
    la,
    turn,
    dio,
    dso,
    dpo,
    ccc,
  };
}

function rpRatios({ book, R, ch, o: { from: f, to: t } }: Ctx): Report {
  const o = ratioNums(book, R, ch, f, t);
  const X = (v: number | null) => (v == null ? 'n/a' : (Math.round(v * 100) / 100).toFixed(2));
  const P = (v: number | null) => (v == null ? 'n/a' : (Math.round(v * 10) / 10).toFixed(1) + '%');
  const D = (v: number | null) => (v == null ? 'n/a' : Math.round(v) + ' days');
  const rows: Row[] = [
    { k: 'h', c: ['Liquidity: can you pay your bills?'] },
    { c: ['Current ratio', X(o.cur)] },
    { c: ['Quick ratio', X(o.quick)] },
    { c: ['Cash ratio', X(o.cashr)] },
    { k: 'h', c: ['Profitability: what you keep'] },
    { c: ['Gross margin', P(o.gm)] },
    { c: ['Markup', P(o.mk)] },
    { c: ['Net margin', P(o.nm)] },
    { c: ['Expenses to sales', P(o.er)] },
    { c: ['Return on owner money', P(o.roe)] },
    { k: 'h', c: ['Efficiency: how fast money moves'] },
    { c: ['Stock turnover', o.turn == null ? 'n/a' : X(o.turn) + ' times'] },
    { c: ['Days of stock', D(o.dio)] },
    { c: ['Debtor days', D(o.dso)] },
    { c: ['Creditor days', D(o.dpo)] },
    { c: ['Cash cycle', D(o.ccc)] },
    { k: 'h', c: ['Borrowing: how much is owed'] },
    { c: ['Debt to equity', X(o.de)] },
    { c: ['Liabilities to assets', P(o.la)] },
    {
      k: 'n',
      c: [
        'Current ratio: cash, debtors and stock against what you owe. Above 1.5 is comfortable, below 1 is tight.',
      ],
    },
    {
      k: 'n',
      c: [
        'Quick ratio: the same without stock. Above 1 is good. Cash ratio: cash and M-Pesa only.',
      ],
    },
    {
      k: 'n',
      c: [
        'Gross margin: profit on each shilling sold before expenses. Markup: that profit as a percentage of what the goods cost.',
      ],
    },
    {
      k: 'n',
      c: [
        "Net margin: profit left after all expenses. Return on owner money: profit for the period against the owner's equity.",
      ],
    },
    {
      k: 'n',
      c: [
        'Stock turnover: cost of goods sold against average stock. Days of stock: how long stock sits before it sells.',
      ],
    },
    {
      k: 'n',
      c: [
        'Debtor days: how long customers take to pay on credit. Creditor days: how long you take to pay suppliers.',
      ],
    },
    { k: 'n', c: ['Cash cycle: stock days plus debtor days less creditor days. Lower is better.'] },
    {
      k: 'n',
      c: [
        'Debt to equity and liabilities to assets: how much of the business is funded by money owed to others.',
      ],
    },
    {
      k: 'n',
      c: [
        'Balances are as at the end date. Profit figures cover the dates chosen above, so pick a full month or more for stable ratios.',
      ],
    },
    {
      k: 'n',
      c: ['n/a means there is nothing to measure yet, for example no credit sales or no debts.'],
    },
    { k: 'n', c: ['The guides are rules of thumb. A good level depends on your trade.'] },
  ];
  return { cols: [{ t: 'Ratio', a: 'l' }, { t: 'Value' }], rows, sub: 'From ' + f + ' to ' + t };
}

function rpPayr({ tx, o: { from: f, to: t, statutoryAsOf } }: Ctx): Report {
  const cols: Col[] = [
    { t: 'Employee', a: 'l' },
    { t: 'Gross pay' },
    { t: 'NSSF' },
    { t: 'SHIF' },
    { t: 'Housing Levy' },
    { t: 'PAYE' },
    { t: 'Net pay' },
  ];
  const rows: Row[] = [];
  const keys = ['gross', 'nssf', 'shif', 'hl', 'paye', 'net', 'ernssf', 'erhl'] as const;
  const G: Record<string, number> = Object.fromEntries(keys.map((k) => [k, 0]));
  for (const x of tx) {
    if (x.void || x.type !== 'payroll' || x.month < f.slice(0, 7) || x.month > t.slice(0, 7))
      continue;
    rows.push({ k: 'h', c: [mname(x.month) + ' (' + x.no + ')'] });
    const T: Record<string, number> = Object.fromEntries(keys.map((k) => [k, 0]));
    for (const l of x.lines) {
      rows.push({
        c: [l.name, c2(l.gross), c2(l.nssf), c2(l.shif), c2(l.hl), c2(l.paye), c2(l.net)],
      });
      for (const k of keys) {
        T[k]! += l[k];
        G[k]! += l[k];
      }
    }
    rows.push({
      k: 't',
      c: ['Total', c2(T.gross!), c2(T.nssf!), c2(T.shif!), c2(T.hl!), c2(T.paye!), c2(T.net!)],
    });
  }
  if (!rows.length)
    return {
      cols,
      rows: noRows(cols, 'No payroll posted in this period'),
      sub: 'From ' + f + ' to ' + t,
    };
  rows.push(
    {
      k: 'n',
      c: [
        'Employer cost on top of gross pay: NSSF ' +
          c2(G.ernssf!) +
          ' and Housing Levy ' +
          c2(G.erhl!) +
          '.',
      ],
    },
    {
      k: 'n',
      c: [
        'Rates as at ' +
          (statutoryAsOf ?? '(not set)') +
          '. Confirm with KRA, NSSF and SHA before filing.',
      ],
    },
  );
  return { cols, rows, sub: 'From ' + f + ' to ' + t };
}

function rpMfg({ book, R, tx, o: { from: f, to: t } }: Ctx): Report {
  const cols: Col[] = [
    { t: 'Date', a: 'l' },
    { t: 'Ref', a: 'l' },
    { t: 'Product', a: 'l' },
    { t: 'Output' },
    { t: 'Materials' },
    { t: 'Labour and overhead' },
    { t: 'Total cost' },
    { t: 'Cost each' },
  ];
  const rows: Row[] = [];
  const T = [0, 0, 0];
  for (const x of tx) {
    if (x.type !== 'produce' || !inRange(x, f, t)) continue;
    const d = R.der[x.id]!;
    const it = itemById(book, x.out);
    rows.push({
      c: [
        label(x.date),
        x.no,
        it ? it.name : '?',
        qf(x.outQty),
        c2(d.mat!),
        c2(d.conv!),
        c2(d.total),
        c2(d.unit!),
      ],
    });
    T[0]! += d.mat!;
    T[1]! += d.conv!;
    T[2]! += d.total;
  }
  if (!rows.length)
    return {
      cols,
      rows: noRows(cols, 'No production in this period'),
      sub: 'From ' + f + ' to ' + t,
    };
  rows.push({ k: 't', c: ['Total', '', '', '', c2(T[0]!), c2(T[1]!), c2(T[2]!), ''] });
  return { cols, rows, sub: 'From ' + f + ' to ' + t };
}

function rpSalesRep({ R, tx, o: { from: f, to: t } }: Ctx): Report {
  const m: Record<string, { n: number; s: number; c: number }> = {};
  const T = { n: 0, s: 0, c: 0 };
  for (const x of tx) {
    if ((x.type !== 'sale' && x.type !== 'creditnote') || !inRange(x, f, t)) continue;
    const sg = x.type === 'creditnote' ? -1 : 1;
    const d = R.der[x.id]!;
    const k = x.rep || '(no salesman)';
    const e = (m[k] ??= { n: 0, s: 0, c: 0 });
    if (sg > 0) {
      e.n++;
      T.n++;
    }
    e.s += sg * d.total;
    e.c += sg * (d.cogs ?? 0);
    T.s += sg * d.total;
    T.c += sg * (d.cogs ?? 0);
  }
  const pct = (s: number, c: number) => (s ? n2(((s - c) / s) * 100) + '%' : '');
  const rows: Row[] = Object.keys(m)
    .sort((a, b) => m[b]!.s - m[a]!.s)
    .map((k) => {
      const e = m[k]!;
      return { c: [k, String(e.n), c2(e.s), c2(e.c), c2(e.s - e.c), pct(e.s, e.c)] };
    });
  if (!rows.length) rows.push({ c: ['No sales in this period', '', '', '', '', ''] });
  else
    rows.push({
      k: 't',
      c: ['Total', String(T.n), c2(T.s), c2(T.c), c2(T.s - T.c), pct(T.s, T.c)],
    });
  return {
    cols: [
      { t: 'Salesman', a: 'l' },
      { t: 'Sales' },
      { t: 'Sales KSh' },
      { t: 'Cost KSh' },
      { t: 'Profit KSh' },
      { t: 'Margin' },
    ],
    rows,
    sub: 'Credit notes are taken off. From ' + f + ' to ' + t,
  };
}

export function emptiesHeld(book: Book) {
  const m: Record<string, { c: string; i: string; q: number; v: number }> = {};
  for (const x of sortedTx(book.tx)) {
    if (x.void) continue;
    if (x.type !== 'sale' && x.type !== 'creditnote') continue;
    const c = x.customer || 'Walk-in';
    if (c === 'Walk-in') continue;
    const sg = x.type === 'sale' ? 1 : -1;
    for (const l of x.lines) {
      const it = itemById(book, l.item);
      if (!it || !it.container) continue;
      const k = c + '|' + l.item;
      const e = (m[k] ??= { c, i: l.item, q: 0, v: 0 });
      e.q += sg * l.qty;
      e.v += sg * l.qty * l.price;
    }
  }
  return Object.values(m)
    .filter((e) => Math.abs(e.q) > 1e-9)
    .sort((a, b) => (a.c < b.c ? -1 : a.c > b.c ? 1 : 0));
}

function rpEmpties({ book }: Ctx): Report {
  const rows: Row[] = [];
  let tot = 0;
  for (const e of emptiesHeld(book)) {
    rows.push({ c: [e.c, itemById(book, e.i)!.name, qf(e.q), c2(e.v)] });
    tot += e.v;
  }
  if (!rows.length) rows.push({ c: ['No empties held', '', '', ''] });
  else rows.push({ k: 't', c: ['Total', '', '', c2(tot)] });
  return {
    cols: [
      { t: 'Customer', a: 'l' },
      { t: 'Returnable item', a: 'l' },
      { t: 'Held' },
      { t: 'Value KSh' },
    ],
    rows,
    sub: 'Returnable items charged on invoices and not yet credited back',
  };
}

function rpVan({ book, R, tx, o: { from: f, to: t } }: Ctx): Report {
  const rows: Row[] = [];
  let tot = 0;
  for (const x of tx) {
    if (x.type !== 'vanclose' || !inRange(x, f, t)) continue;
    const v = R.der[x.id]!.total;
    tot += v;
    rows.push({ c: [label(x.date), x.no, whName(book, x.van), x.rep || '', c2(v)] });
  }
  if (!rows.length) rows.push({ c: ['No van closings in this period', '', '', '', ''] });
  else rows.push({ k: 't', c: ['Total shortage (extra shows negative)', '', '', '', c2(tot)] });
  rows.push(
    { k: 'h', c: ['Still owed by salesmen today'] },
    { c: ['Shortage account', '', '', '', c2(balanceOf(R, '1150'))] },
  );
  return {
    cols: [
      { t: 'Date', a: 'l' },
      { t: 'No.', a: 'l' },
      { t: 'Van', a: 'l' },
      { t: 'Salesman', a: 'l' },
      { t: 'Short KSh' },
    ],
    rows,
    sub: 'Shortages are valued at cost. From ' + f + ' to ' + t,
  };
}

function rpExpTag({ tx, o: { from: f, to: t } }: Ctx): Report {
  const rows: Row[] = [];
  const m: Record<string, number> = {};
  let all = 0;
  for (const x of tx) {
    if (x.type !== 'expense' || !inRange(x, f, t)) continue;
    const k = x.tag || '(no tag)';
    rows.push({
      c: [label(x.date), k, EXPENSE_CATS[x.cat]?.[1] ?? '', x.note || '', c2(x.amount)],
    });
    m[k] = (m[k] ?? 0) + x.amount;
    all += x.amount;
  }
  if (!rows.length) rows.push({ c: ['No expenses in this period', '', '', '', ''] });
  else {
    rows.push({ k: 't', c: ['Total', '', '', '', c2(all)] }, { k: 'h', c: ['By tag'] });
    for (const k of Object.keys(m).sort((a, b) => m[b]! - m[a]!))
      rows.push({ c: [k, '', '', '', c2(m[k]!)] });
  }
  return {
    cols: [
      { t: 'Date', a: 'l' },
      { t: 'Tag', a: 'l' },
      { t: 'Category', a: 'l' },
      { t: 'Description', a: 'l' },
      { t: 'KSh' },
    ],
    rows,
    sub: 'From ' + f + ' to ' + t,
  };
}

const RUNNERS: Record<ReportId, (c: Ctx) => Report> = {
  srep: rpSalesRep,
  empl: rpEmpties,
  vanr: rpVan,
  etag: rpExpTag,
  pl: rpPL,
  bs: rpBS,
  sales: rpSales,
  prod: rpProd,
  cus: rpCus,
  purch: rpPurch,
  exp: rpExp,
  tax: rpTax,
  ar: (c) => rpAged(true, c),
  ap: (c) => rpAged(false, c),
  pt: rpPartner,
  sl: rpStock,
  inv: rpInv,
  wh: rpWh,
  gl: rpGL,
  tb: rpTB,
  ratios: rpRatios,
  cf: rpCF,
  audit: rpAudit,
  payr: rpPayr,
  mfg: rpMfg,
};

/** Runs one report. Pass a precomputed replay to avoid replaying for every report. */
export function runReport(book: Book, id: ReportId, opts: ReportOptions, R?: ReplayResult): Report {
  const ch = buildChart(book);
  const ctx: Ctx = {
    book,
    ch,
    R: R ?? replay(book, { chart: ch }),
    tx: sortedTx(book.tx),
    o: { timeZone: 'Africa/Nairobi', ...opts },
  };
  return RUNNERS[id](ctx);
}
