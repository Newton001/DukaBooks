// Generates golden fixtures by running the ORIGINAL prototype script (reference/prototype/Duka_Books.html)
// inside a Node sandbox with a fixed clock, then dumping its state, ledger and every report.
// The TypeScript port in src/ must reproduce these outputs (see test/golden.test.ts).
//
// Usage: node scripts/golden.mjs   (writes test/fixtures/*.json)
//
// Two deliberate normalisations, both documented in docs/decisions.md:
//  1. Transactions are stable-sorted by date before replay, because the brief requires date-order
//     replay while the prototype replays in entry order. On the sample data this changes no figures.
//  2. The clock is fixed to FIXED_NOW in Africa/Nairobi so outputs are reproducible.
process.env.TZ = 'Africa/Nairobi';

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import vm from 'node:vm';

const here = dirname(fileURLToPath(import.meta.url));
const protoPath = join(here, '../../../reference/prototype/Duka_Books.html');
const outDir = join(here, '../test/fixtures');
export const FIXED_NOW = Date.parse('2026-11-27T10:00:00+03:00');

const html = readFileSync(protoPath, 'utf8');
const sha = createHash('sha256').update(html).digest('hex');
const m = /<script>\s*([\s\S]*?)<\/script>/.exec(html.slice(html.indexOf('<script>\n(function')));
if (!m) throw new Error('prototype script not found');
let code = m[1];
if (!code.includes('/*TEST_HOOK*/')) throw new Error('TEST_HOOK marker missing');
code = code.replace(
  '/*TEST_HOOK*/',
  `__hook({get:function(){return st},set:function(v){st=v;cache=null;applyCoa()},sample:sample,blank:blank,norm:norm,
    addTx:addTx,reportData:reportData,ui:ui,REPS:REPS,rc:rc,payCalc:payCalc,applyCoa:applyCoa,ACC:ACC,PAYACC:PAYACC,
    clear:function(){cache=null}});`,
);

// Universal DOM stub: every property is a callable stub; coerces to ''.
function stub() {
  const fn = function () {
    return proxy;
  };
  const proxy = new Proxy(fn, {
    get(_t, k) {
      if (k === Symbol.toPrimitive) return () => '';
      if (k === 'length') return 0;
      if (k === 'then') return undefined;
      return proxy;
    },
    set() {
      return true;
    },
    apply() {
      return proxy;
    },
    construct() {
      return proxy;
    },
  });
  return proxy;
}

function makeDate() {
  const Real = Date;
  class FixedDate extends Real {
    constructor(...a) {
      if (a.length === 0) super(FIXED_NOW);
      else super(...a);
    }
    static now() {
      return FIXED_NOW;
    }
  }
  FixedDate.parse = Real.parse;
  FixedDate.UTC = Real.UTC;
  return FixedDate;
}

function boot() {
  let hook = null;
  const store = new Map();
  const S = stub();
  // Deterministic Math.random so generated ids are stable between runs.
  let seed = 42;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff), seed / 0x7fffffff);
  const MathX = Object.create(Math);
  MathX.random = rnd;
  const ctx = {
    __hook: (h) => (hook = h),
    Date: makeDate(),
    Math: MathX,
    console,
    document: S,
    window: S,
    navigator: S,
    location: { hash: '#home' },
    localStorage: {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
      removeItem: (k) => store.delete(k),
    },
    setTimeout: () => 0,
    clearTimeout: () => {},
    requestAnimationFrame: () => 0,
    matchMedia: () => ({ matches: false, addEventListener() {} }),
    Blob: function () {},
    URL: S,
    TextEncoder,
    TextDecoder,
    Uint8Array,
    DataView,
    ArrayBuffer,
    Intl,
    JSON,
    Object,
    Array,
    String,
    Number,
    RegExp,
    Error,
    parseFloat,
    parseInt,
    isFinite,
    isNaN,
  };
  ctx.window = new Proxy(S, { get: (t, k) => (k in ctx ? ctx[k] : S) });
  vm.createContext(ctx);
  vm.runInContext(code, ctx, { filename: 'Duka_Books.html' });
  if (!hook) throw new Error('hook not installed');
  return hook;
}

const plain = (x) => JSON.parse(JSON.stringify(x));
const sortByDate = (s) => {
  s.tx = s.tx
    .map((t, i) => [t, i])
    .sort((a, b) => (a[0].date < b[0].date ? -1 : a[0].date > b[0].date ? 1 : a[1] - b[1]))
    .map((p) => p[0]);
  return s;
};

const REPORT_SETS = (H) => {
  const ranges = [
    ['2026-11-01', '2026-11-27'],
    ['2026-01-01', '2026-11-27'],
    ['2026-11-15', '2026-11-20'],
  ];
  const ids = H.REPS.map((r) => r[0]);
  const out = [];
  for (const [from, to] of ranges) {
    for (const id of ids) out.push({ id, from, to, params: {} });
  }
  // filtered variants
  const st = H.get();
  const firstItem = st.items[0]?.id;
  out.push({
    id: 'sl',
    from: '2026-11-01',
    to: '2026-11-27',
    params: { sitem: firstItem, swh: 'all' },
  });
  out.push({
    id: 'sl',
    from: '2026-11-01',
    to: '2026-11-27',
    params: { sitem: 'all', swh: st.whs[0].id },
  });
  out.push({ id: 'gl', from: '2026-11-01', to: '2026-11-27', params: { acc: '1000' } });
  out.push({ id: 'pt', from: '2026-11-01', to: '2026-11-27', params: { partner: 'c|Mzee Kamau' } });
  return out;
};

function dump(H, name) {
  H.clear();
  H.applyCoa();
  const R = H.rc();
  const reports = [];
  for (const r of REPORT_SETS(H)) {
    for (const k of ['acc', 'partner', 'sitem', 'swh']) delete H.ui[k];
    Object.assign(H.ui, { from: r.from, to: r.to }, r.params);
    H.clear();
    const d = plain(H.reportData(r.id));
    reports.push({ ...r, result: d });
  }
  const fx = {
    meta: {
      generatedBy: 'packages/ledger/scripts/golden.mjs',
      prototypeSha256: sha,
      fixedNow: new Date(FIXED_NOW).toISOString(),
      timeZone: 'Africa/Nairobi',
      note: 'Do not edit by hand. Re-run the script if the prototype changes.',
    },
    state: plain(H.get()),
    replay: plain({
      J: R.J,
      stock: R.stock,
      avg: R.avg,
      qty: R.qty,
      deb: R.deb,
      cred: R.cred,
      der: R.der,
    }),
    reports,
  };
  mkdirSync(outDir, { recursive: true });
  writeFileSync(join(outDir, name + '.json'), JSON.stringify(fx));
  console.log(`${name}: ${fx.state.tx.length} transactions, ${reports.length} reports`);
}

// ---------- scenario 1: the prototype's sample duka ----------
{
  const H = boot();
  H.set(sortByDate(H.sample()));
  dump(H, 'sample');
}

// ---------- scenario 2: sample plus every other transaction type, VAT on, custom accounts ----------
{
  const H = boot();
  const s = H.sample();
  s.settings = { tax: 'vat', vatRate: 16, vatRed: 8, pin: 'P000000000A', lock: '' };
  s.items.forEach((it, i) => (it.vat = ['std', 'red', 'zero', 'exempt', ''][i % 5]));
  s.items[0].container = false;
  s.items.push({
    id: 'crate',
    name: 'Soda crate',
    unit: 'pc',
    sell: 300,
    reorder: 0,
    packs: [],
    container: true,
  });
  s.items.push({
    id: 'soda',
    name: 'Soda 500ml',
    unit: 'pc',
    sell: 60,
    reorder: 24,
    packs: [],
    cat: 'cat1',
  });
  s.whs.push({ id: 'van1', name: 'Van KDA 123', van: true, rep: 'Otieno' });
  s.reps = [{ id: 'r1', name: 'Otieno' }];
  s.payaccs = [{ id: 'paequ1', name: 'Equity till', code: '1021' }];
  s.cats = [{ id: 'cat1', name: 'Drinks', inc: '4100', cos: '5200' }];
  s.coa = [
    { code: '4100', name: 'Sales: Drinks', type: 'inc' },
    { code: '5200', name: 'Cost of sales: Drinks', type: 'cos' },
    { code: '4150', name: 'Commission income', type: 'inc' },
    { code: '1300', name: 'Prepaid rent', type: 'ca' },
    { code: '1500', name: 'Fridge and shelves', type: 'fa' },
    { code: '6200', name: 'Depreciation', type: 'exp', dep: true },
    { code: '6210', name: 'Bank charges', type: 'exp' },
    { code: '2200', name: 'Accrued expenses', type: 'cl' },
    { code: '2500', name: 'Bank loan', type: 'll' },
    { code: '3200', name: 'Retained earnings', type: 'eq' },
  ];
  s.emps = s.emps || [];
  H.set(s);
  const A = (tx, d) => H.addTx(H.get(), tx, d);
  A(
    {
      type: 'opening',
      wh: 'store',
      lines: [
        { item: 'crate', qty: 50, cost: 250 },
        { item: 'soda', qty: 240, cost: 40 },
      ],
    },
    '2026-11-10',
  );
  A({ type: 'openbal', party: 'customer', name: 'Hotel Baraka', amount: 12500 }, '2026-10-31');
  A({ type: 'openbal', party: 'supplier', name: 'Coca bottlers', amount: 8000 }, '2026-10-31');
  A(
    {
      type: 'transfer',
      from: 'store',
      to: 'van1',
      rep: 'Otieno',
      lines: [
        { item: 'soda', qty: 96 },
        { item: 'crate', qty: 4 },
      ],
    },
    '2026-11-20',
  );
  A(
    {
      type: 'sale',
      wh: 'van1',
      pay: 'credit',
      customer: 'Hotel Baraka',
      rep: 'Otieno',
      inv: true,
      due: '2026-12-04',
      cu: 'KRACU0100001',
      lines: [
        { item: 'soda', qty: 48, price: 60 },
        { item: 'crate', qty: 2, price: 300 },
      ],
    },
    '2026-11-20',
  );
  A(
    {
      type: 'sale',
      wh: 'van1',
      pay: 'paequ1',
      customer: 'Walk-in',
      rep: 'Otieno',
      lines: [{ item: 'soda', qty: 30, price: 60 }],
    },
    '2026-11-20',
  );
  A(
    {
      type: 'vanclose',
      van: 'van1',
      to: 'store',
      rep: 'Otieno',
      lines: [
        { item: 'soda', counted: 16 },
        { item: 'crate', counted: 2 },
      ],
    },
    '2026-11-21',
  );
  A(
    {
      type: 'creditnote',
      wh: 'store',
      pay: 'credit',
      customer: 'Hotel Baraka',
      empties: true,
      ref: 'S0400',
      rep: 'Otieno',
      lines: [{ item: 'crate', qty: 2, price: 300 }],
    },
    '2026-11-22',
  );
  A(
    {
      type: 'creditnote',
      wh: 'shop',
      pay: 'cash',
      customer: 'Walk-in',
      empties: false,
      lines: [{ item: 's1', qty: 1, price: 175 }],
    },
    '2026-11-22',
  );
  A(
    { type: 'receipt', customer: 'Hotel Baraka', amount: 9500, wht: 120, pay: 'bank' },
    '2026-11-23',
  );
  A({ type: 'supplierpay', supplier: 'Coca bottlers', amount: 5000, pay: 'paequ1' }, '2026-11-23');
  A(
    {
      type: 'purchase',
      wh: 'store',
      supplier: 'Coca bottlers',
      pay: 'credit',
      vref: 'INV-77',
      vcu: 'KRACU0200002',
      lines: [{ item: 'soda', qty: 120, cost: 42 }],
    },
    '2026-11-12',
  );
  A(
    {
      type: 'expense',
      cat: 'other',
      amount: 750,
      pay: 'mpesa',
      note: 'Shop repairs',
      tag: 'Branch A',
    },
    '2026-11-24',
  );
  A(
    { type: 'expense', cat: 'airtime', amount: 200, pay: 'cash', note: 'Bundles', tag: 'Branch B' },
    '2026-11-24',
  );
  A(
    {
      type: 'journal',
      memo: 'Bought fridge with bank loan',
      lines: [
        { acc: '1500', dr: 60000, cr: 0 },
        { acc: '2500', dr: 0, cr: 60000 },
      ],
    },
    '2026-11-02',
  );
  A(
    {
      type: 'journal',
      memo: 'Depreciation November',
      lines: [
        { acc: '6200', dr: 1000, cr: 0 },
        { acc: '1500', dr: 0, cr: 1000 },
      ],
    },
    '2026-11-26',
  );
  A(
    {
      type: 'journal',
      memo: 'Commission and prepaid rent',
      lines: [
        { acc: '1020', dr: 2300, cr: 0 },
        { acc: '4150', dr: 0, cr: 1500 },
        { acc: '1300', dr: 0, cr: 0 },
        { acc: '2200', dr: 0, cr: 800 },
      ],
    },
    '2026-11-25',
  );
  A(
    {
      type: 'journal',
      memo: 'Rent paid ahead',
      lines: [
        { acc: '1300', dr: 3000, cr: 0 },
        { acc: '1020', dr: 0, cr: 3000 },
      ],
    },
    '2026-11-25',
  );
  A(
    {
      type: 'journal',
      memo: 'Bank charges',
      lines: [
        { acc: '6210', dr: 85.5, cr: 0 },
        { acc: '1020', dr: 0, cr: 85.5 },
      ],
    },
    '2026-11-25',
  );
  A({ type: 'capital', pay: 'bank', amount: 20000 }, '2026-11-01');
  const p1 = H.payCalc(18000),
    p2 = H.payCalc(25000);
  A(
    {
      type: 'payroll',
      month: '2026-11',
      lines: [
        Object.assign({ emp: 'e1', name: 'Wanjiru Kamau' }, p1),
        Object.assign({ emp: 'e2', name: 'Peter Otieno' }, p2),
      ],
    },
    '2026-11-26',
  );
  A(
    { type: 'salarypay', amount: Math.round((p1.net + p2.net) * 100) / 100, pay: 'bank' },
    '2026-11-26',
  );
  A({ type: 'remit', acc: '2110', amount: p1.paye + p2.paye, pay: 'mpesa' }, '2026-11-26');
  A({ type: 'cashdiff', amount: 35, note: 'Shift Wanjiru' }, '2026-11-25');
  A({ type: 'cashdiff', amount: -120, note: 'Shift Peter' }, '2026-11-26');
  A({ type: 'adjust', item: 'soda', wh: 'store', qty: 3, reason: 'Burst bottles' }, '2026-11-24');
  const v = A(
    { type: 'expense', cat: 'rent', amount: 99999, pay: 'cash', note: 'Wrong entry' },
    '2026-11-24',
  );
  v.void = true;
  v.voidTs = Date.parse('2026-11-25T08:00:00+03:00');
  // a backdated purchase entered last: date-order replay must place it first
  A(
    {
      type: 'purchase',
      wh: 'store',
      supplier: 'Wholesaler A',
      pay: 'cash',
      lines: [{ item: 's0', qty: 10, cost: 80 }],
    },
    '2026-11-12',
  );
  H.set(sortByDate(H.get()));
  dump(H, 'extended');
}
