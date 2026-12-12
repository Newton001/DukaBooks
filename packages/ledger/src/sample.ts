import { replay } from './engine';
import { addDays } from './format';
import { post } from './posting';
import type { Book, IsoDate, TxBody } from './types';

/**
 * The "Sample Duka" from the prototype: two weeks of trading ending yesterday, generated with a fixed
 * seed so it is the same every time for a given end date. Money in cents.
 */
export function sampleBook(today: IsoDate, now = Date.parse(today + 'T09:00:00Z')): Book {
  let seed = 11;
  const rnd = () => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return seed / 0x7fffffff;
  };
  const s: Book = {
    shop: 'Sample Duka',
    items: [],
    whs: [
      { id: 'shop', name: 'Shop' },
      { id: 'store', name: 'Store' },
    ],
    tx: [],
    coa: [],
    payaccs: [],
    cats: [],
    settings: { tax: 'tot' },
    seq: 0,
  };
  const K = (ksh: number) => Math.round(ksh * 100);
  type Base = [string, string, number, number, number, number, [string, number, number][]?];
  const base: Base[] = [
    [
      'Unga',
      'kg',
      85,
      100,
      12,
      14,
      [
        ['2kg packet', 2, 195],
        ['90kg bag', 90, 0],
      ],
    ],
    ['Sugar 1kg', 'pc', 150, 175, 6, 6],
    [
      'Cooking oil',
      '100ml',
      24,
      30,
      10,
      12,
      [
        ['500ml bottle', 5, 145],
        ['1L bottle', 10, 285],
        ['5L jerrycan', 50, 0],
      ],
    ],
    [
      'Rice',
      'kg',
      140,
      165,
      8,
      10,
      [
        ['2kg packet', 2, 320],
        ['25kg bag', 25, 0],
      ],
    ],
    ['Bread 400g', 'pc', 55, 65, 6, 9],
    ['Milk 500ml', 'pc', 50, 58, 8, 12],
    ['Eggs', 'egg', 12, 16, 30, 30],
    ['Royco sachet', 'pc', 8, 11, 20, 18],
    ['Bar soap', 'pc', 60, 75, 5, 4],
    ['Tomatoes (heap)', 'heap', 30, 45, 8, 10],
    ['Tea leaves 100g', 'pc', 38, 50, 6, 5],
    ['Matchbox', 'pc', 5, 10, 20, 14],
  ];
  const dem: Record<string, number> = {};
  base.forEach((b, i) => {
    s.items.push({
      id: 's' + i,
      name: b[0],
      unit: b[1],
      buy: K(b[2]),
      sell: K(b[3]),
      reorder: b[4],
      packs: (b[6] ?? []).map((q) => ({ name: q[0], qty: q[1], price: K(q[2]) })),
    });
    dem['s' + i] = b[5];
  });
  let n = 0;
  const add = (body: TxBody, date: IsoDate) =>
    post(s, body, { id: 'sample-' + ++n, date, ts: now });
  const D = (d: number) => addDays(today, -d);

  add({ type: 'capital', pay: 'cash', amount: K(30000) }, D(15));
  add({ type: 'capital', pay: 'mpesa', amount: K(10000) }, D(15));
  (['shop', 'store'] as const).forEach((w, k) =>
    add(
      {
        type: 'opening',
        wh: w,
        lines: s.items.map((i) => ({ item: i.id, qty: dem[i.id]! * (k ? 6 : 3), cost: i.buy! })),
      },
      D(15),
    ),
  );
  const custs = ['Mzee Kamau', 'Mama Njeri', 'John Mutua'];
  for (let d = 14; d >= 1; d--) {
    let R = replay(s);
    for (const i of s.items) {
      const sh = R.stock[i.id]!.shop!;
      const stq = R.stock[i.id]!.store!;
      if (sh <= i.reorder + dem[i.id]! && stq > 0)
        add(
          {
            type: 'transfer',
            item: i.id,
            from: 'store',
            to: 'shop',
            qty: Math.min(stq, dem[i.id]! * 3),
          },
          D(d),
        );
    }
    R = replay(s);
    for (const [sup, a, b] of [
      ['Wholesaler A', 0, 6],
      ['Wholesaler B', 6, 12],
    ] as const) {
      const ls = s.items
        .slice(a, b)
        .filter((i) => R.stock[i.id]!.store! <= dem[i.id]! * 3)
        .map((i) => ({ item: i.id, qty: dem[i.id]! * 8, cost: i.buy! }));
      if (ls.length)
        add(
          {
            type: 'purchase',
            wh: 'store',
            supplier: sup,
            pay: d % 3 === 0 ? 'credit' : d % 3 === 1 ? 'cash' : 'mpesa',
            lines: ls,
          },
          D(d),
        );
    }
    R = replay(s);
    const av: Record<string, number> = {};
    for (const i of s.items) av[i.id] = R.stock[i.id]!.shop!;
    const count = 16 + (d % 5);
    for (let k = 0; k < count; k++) {
      const ls: { item: string; qty: number; price: number }[] = [];
      const cnt = 1 + Math.floor(rnd() * 3);
      for (let m = 0; m < cnt; m++) {
        const it = s.items[Math.floor(rnd() * s.items.length)]!;
        let q = 1 + Math.floor(rnd() * (it.unit === 'egg' ? 6 : 3));
        let pr = it.sell;
        const sp = it.packs.filter((x) => x.price > 0);
        if (sp.length && rnd() < 0.6) {
          const pk = sp[Math.floor(rnd() * sp.length)]!;
          q = pk.qty;
          pr = pk.price / pk.qty;
        } else if (it.unit === 'kg' || it.unit === '100ml') q = 1 + Math.floor(rnd() * 4);
        if (av[it.id]! >= q && !ls.some((l) => l.item === it.id)) {
          av[it.id]! -= q;
          ls.push({ item: it.id, qty: q, price: pr });
        }
      }
      if (!ls.length) continue;
      const p = rnd();
      const pay = p < 0.55 ? 'cash' : p < 0.9 ? 'mpesa' : 'credit';
      const customer =
        pay === 'credit'
          ? custs[Math.floor(rnd() * 3)]!
          : rnd() < 0.3
            ? ['Dan', 'Mama Njeri', 'Mzee Kamau', 'John Mutua'][Math.floor(rnd() * 4)]!
            : 'Walk-in';
      add({ type: 'sale', wh: 'shop', pay, customer, lines: ls }, D(d));
    }
    if (d === 13)
      add({ type: 'expense', cat: 'rent', amount: K(4000), pay: 'mpesa', note: 'Shop rent' }, D(d));
    if (d % 4 === 0)
      add(
        {
          type: 'expense',
          cat: 'transport',
          amount: K(150),
          pay: 'cash',
          note: 'Boda to wholesaler',
        },
        D(d),
      );
    if (d % 5 === 0)
      add({ type: 'expense', cat: 'power', amount: K(300), pay: 'mpesa', note: 'Tokens' }, D(d));
    if (d === 9) add({ type: 'drawings', pay: 'cash', amount: K(1000) }, D(d));
    if (d === 5)
      add({ type: 'adjust', item: 's6', wh: 'shop', qty: 4, reason: 'Broken eggs' }, D(d));
    const R2 = replay(s);
    if (d === 6 && (R2.deb['Mzee Kamau'] ?? 0) > K(500))
      add({ type: 'receipt', customer: 'Mzee Kamau', amount: K(500), pay: 'cash' }, D(d));
    if (d === 4 && (R2.cred['Wholesaler A'] ?? 0) > 0)
      add(
        {
          type: 'supplierpay',
          supplier: 'Wholesaler A',
          amount: Math.min(K(2000), Math.round((R2.cred['Wholesaler A'] ?? 0) / 100) * 100),
          pay: 'cash',
        },
        D(d),
      );
  }
  for (const [id, name, unit, reorder] of [
    ['sflour', 'Wheat flour', 'kg', 10],
    ['syeast', 'Yeast', 'kg', 1],
    ['sfat', 'Baking fat', 'kg', 3],
  ] as const)
    s.items.push({ id, name, unit, sell: 0, reorder, packs: [], raw: true });
  s.items.push({
    id: 'sbread',
    name: 'Bread (own bake)',
    unit: 'pc',
    sell: K(70),
    reorder: 20,
    packs: [],
  });
  add(
    {
      type: 'opening',
      wh: 'store',
      lines: [
        { item: 'sflour', qty: 200, cost: K(120) },
        { item: 'syeast', qty: 5, cost: K(400) },
        { item: 'sfat', qty: 20, cost: K(280) },
      ],
    },
    D(14),
  );
  add(
    {
      type: 'produce',
      wh: 'store',
      bom: 'b1',
      out: 'sbread',
      outQty: 98,
      mats: [
        { item: 'sflour', qty: 50 },
        { item: 'syeast', qty: 1 },
        { item: 'sfat', qty: 3 },
      ],
      labour: K(1500),
      overhead: K(1000),
    },
    D(3),
  );
  add({ type: 'transfer', item: 'sbread', from: 'store', to: 'shop', qty: 40 }, D(3));
  return s;
}
