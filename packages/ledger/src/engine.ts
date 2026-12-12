import { EXPENSE_CATS, buildChart, type Chart } from './accounts';
import { roundCents } from './format';
import type {
  AccountCode,
  AgeEntry,
  Book,
  Cents,
  IsoDate,
  JournalEntry,
  ReplayResult,
  StockMove,
  Tx,
} from './types';

/** Order in which transactions are replayed: by date, then by sequence number. */
export function compareTx(a: Pick<Tx, 'date' | 'seq'>, b: Pick<Tx, 'date' | 'seq'>): number {
  return a.date < b.date ? -1 : a.date > b.date ? 1 : a.seq - b.seq;
}

export function sortedTx(tx: readonly Tx[]): Tx[] {
  return tx.slice().sort(compareTx);
}

/** Income and cost-of-sales accounts for an item (from its category, else Sales / Cost of goods sold). */
export function categoryAccounts(
  book: Pick<Book, 'items' | 'cats'>,
  itemId: string,
): { inc: AccountCode; cos: AccountCode } {
  const it = book.items.find((i) => i.id === itemId);
  if (it?.cat) {
    const c = book.cats.find((x) => x.id === it.cat);
    if (c) return { inc: c.inc, cos: c.cos };
  }
  return { inc: '4000', cos: '5000' };
}

/** Clears an age queue oldest-first, as payments do. */
function settle(q: AgeEntry[], amount: Cents): void {
  let left = amount;
  while (left > 0 && q.length) {
    const head = q[0]!;
    if (head.amt <= left) {
      left -= head.amt;
      q.shift();
    } else {
      head.amt -= left;
      left = 0;
    }
  }
}

export interface ReplayOptions {
  /** only replay transactions dated on or before this date */
  upTo?: IsoDate;
  chart?: Chart;
}

/**
 * Replays every non-void transaction in date order and derives the journal, stock, weighted
 * average costs, debtor and creditor balances and their ageing queues.
 *
 * This is a port of replay() in the prototype. Every number in the product comes from here.
 * Journal amounts are whole cents. Each journal entry balances exactly: where one side is split
 * across accounts, the total is the sum of the rounded parts.
 */
export function replay(book: Book, opts: ReplayOptions = {}): ReplayResult {
  const chart = opts.chart ?? buildChart(book);
  const stock: Record<string, Record<string, number>> = {};
  const avg: Record<string, number> = {};
  const qty: Record<string, number> = {};
  const J: JournalEntry[] = [];
  const deb: Record<string, Cents> = {};
  const cred: Record<string, Cents> = {};
  const debQ: Record<string, AgeEntry[]> = {};
  const credQ: Record<string, AgeEntry[]> = {};
  const der: ReplayResult['der'] = {};
  const M: StockMove[] = [];

  for (const i of book.items) {
    stock[i.id] = {};
    for (const w of book.whs) stock[i.id]![w.id] = 0;
    avg[i.id] = 0;
    qty[i.id] = 0;
  }

  const has = (i: string) => stock[i] !== undefined;
  const bump = (i: string, w: string, q: number) => {
    const s = stock[i];
    if (s) s[w] = (s[w] ?? 0) + q;
  };
  const av = (i: string) => avg[i] ?? 0;

  let cur!: Tx;
  const recv = (i: string, w: string, q: number, c: number) => {
    if (!has(i)) return;
    const t = qty[i]!;
    avg[i] = t > 0 ? (t * avg[i]! + q * c) / (t + q) : c;
    qty[i] = t + q;
    bump(i, w, q);
    M.push({
      k: cur.type as StockMove['k'],
      date: cur.date,
      no: cur.no,
      item: i,
      wh: w,
      q,
      cost: c,
      avg: avg[i]!,
      // Prototype deviation: credit-note returns carry the customer so the stock ledger can say who
      // returned the goods (the prototype printed "Transfer from undefined").
      p:
        cur.type === 'purchase'
          ? cur.supplier || 'supplier'
          : cur.type === 'creditnote'
            ? cur.customer || 'Walk-in'
            : '',
    });
  };
  const take = (i: string, q: number) => {
    if (qty[i] != null) qty[i] -= q;
  };
  const je = (tx: Tx, memo: string, lines: [AccountCode, number, number][]) => {
    J.push({
      txId: tx.id,
      date: tx.date,
      no: tx.no,
      memo,
      lines: lines
        .map(([acc, dr, cr]) => ({ acc, dr: roundCents(dr || 0), cr: roundCents(cr || 0) }))
        .filter((l) => l.dr || l.cr),
    });
  };
  const payAcc = (p: string) => chart.payAcc[p] ?? p;
  const pa = (p: string, creditAcc: AccountCode) => (p === 'credit' ? creditAcc : payAcc(p));
  const payWord = (p: string) => (chart.payLabel[p] ?? p).toLowerCase();
  const roundMap = (m: Record<string, number>) => {
    const out: Record<string, Cents> = {};
    let sum = 0;
    for (const k of Object.keys(m)) {
      out[k] = roundCents(m[k]!);
      sum += out[k]!;
    }
    return { parts: out, sum };
  };

  const list = sortedTx(book.tx).filter((t) => !t.void && (!opts.upTo || t.date <= opts.upTo));

  for (const tx of list) {
    cur = tx;
    switch (tx.type) {
      case 'opening': {
        let t = 0;
        for (const l of tx.lines) {
          recv(l.item, tx.wh, l.qty, l.cost);
          t += l.qty * l.cost;
        }
        const tc = roundCents(t);
        je(tx, 'Opening stock', [
          ['1200', tc, 0],
          ['3000', 0, tc],
        ]);
        break;
      }
      case 'capital':
        je(tx, 'Capital introduced', [
          [payAcc(tx.pay), tx.amount, 0],
          ['3000', 0, tx.amount],
        ]);
        break;
      case 'drawings':
        je(tx, 'Owner drawings', [
          ['3100', tx.amount, 0],
          [payAcc(tx.pay), 0, tx.amount],
        ]);
        break;
      case 'purchase': {
        let raw = 0;
        for (const l of tx.lines) {
          recv(l.item, tx.wh, l.qty, l.cost);
          raw += l.qty * l.cost;
        }
        const t = roundCents(raw);
        je(tx, 'Purchase from ' + (tx.supplier || 'supplier'), [
          ['1200', t, 0],
          [pa(tx.pay, '2000'), 0, t],
        ]);
        if (tx.pay === 'credit') {
          const s = tx.supplier ?? '';
          cred[s] = (cred[s] ?? 0) + t;
          (credQ[s] ??= []).push({ date: tx.date, amt: t });
        }
        der[tx.id] = { total: t };
        break;
      }
      case 'sale': {
        const rv: Record<string, number> = {};
        const cg: Record<string, number> = {};
        const cust = tx.customer || 'Walk-in';
        for (const l of tx.lines) {
          const ac = categoryAccounts(book, l.item);
          const a = av(l.item);
          rv[ac.inc] = (rv[ac.inc] ?? 0) + l.qty * l.price;
          cg[ac.cos] = (cg[ac.cos] ?? 0) + l.qty * a;
          M.push({
            k: 'sale',
            date: tx.date,
            no: tx.no,
            item: l.item,
            wh: tx.wh,
            q: -l.qty,
            cost: a,
            avg: a,
            p: cust,
          });
          bump(l.item, tx.wh, -l.qty);
          take(l.item, l.qty);
        }
        const R = roundMap(rv);
        const C = roundMap(cg);
        je(tx, 'Sale to ' + cust + ' (' + payWord(tx.pay) + ')', [
          [pa(tx.pay, '1100'), R.sum, 0],
          ...Object.keys(R.parts).map((k): [string, number, number] => [k, 0, R.parts[k]!]),
          ...Object.keys(C.parts).map((k): [string, number, number] => [k, C.parts[k]!, 0]),
          ['1200', 0, C.sum],
        ]);
        if (tx.pay === 'credit') {
          const c = tx.customer ?? '';
          deb[c] = (deb[c] ?? 0) + R.sum;
          (debQ[c] ??= []).push({ date: tx.date, amt: R.sum });
        }
        der[tx.id] = { total: R.sum, cogs: C.sum };
        break;
      }
      case 'creditnote': {
        const rv: Record<string, number> = {};
        const cg: Record<string, number> = {};
        for (const l of tx.lines) {
          const ac = categoryAccounts(book, l.item);
          const cu0 = av(l.item);
          rv[ac.inc] = (rv[ac.inc] ?? 0) + l.qty * l.price;
          cg[ac.cos] = (cg[ac.cos] ?? 0) + l.qty * cu0;
          recv(l.item, tx.wh, l.qty, cu0);
        }
        const R = roundMap(rv);
        const C = roundMap(cg);
        je(
          tx,
          'Credit note to ' +
            (tx.customer || 'Walk-in') +
            (tx.empties ? ' (empties returned)' : ''),
          [
            ...Object.keys(R.parts).map((k): [string, number, number] => [k, R.parts[k]!, 0]),
            [pa(tx.pay, '1100'), 0, R.sum],
            ['1200', C.sum, 0],
            ...Object.keys(C.parts).map((k): [string, number, number] => [k, 0, C.parts[k]!]),
          ],
        );
        if (tx.pay === 'credit') {
          const c = tx.customer ?? '';
          deb[c] = (deb[c] ?? 0) - R.sum;
          settle(debQ[c] ?? [], R.sum);
        }
        der[tx.id] = { total: R.sum, cogs: C.sum };
        break;
      }
      case 'openbal': {
        if (tx.party === 'customer') {
          je(tx, 'Opening balance: ' + tx.name, [
            ['1100', tx.amount, 0],
            ['3000', 0, tx.amount],
          ]);
          deb[tx.name] = (deb[tx.name] ?? 0) + tx.amount;
          (debQ[tx.name] ??= []).push({ date: tx.date, amt: tx.amount });
        } else {
          je(tx, 'Opening balance: ' + tx.name, [
            ['3000', tx.amount, 0],
            ['2000', 0, tx.amount],
          ]);
          cred[tx.name] = (cred[tx.name] ?? 0) + tx.amount;
          (credQ[tx.name] ??= []).push({ date: tx.date, amt: tx.amount });
        }
        break;
      }
      case 'vanclose': {
        let sv = 0;
        for (const l of tx.lines) {
          const s = stock[l.item];
          if (!s) continue;
          const have = s[tx.van] ?? 0;
          const cs0 = av(l.item);
          const sh = have - l.counted;
          if (l.counted > 0) {
            s[tx.van] = (s[tx.van] ?? 0) - l.counted;
            s[tx.to] = (s[tx.to] ?? 0) + l.counted;
            M.push(
              {
                k: 'transfer',
                date: tx.date,
                no: tx.no,
                item: l.item,
                wh: tx.van,
                w2: tx.to,
                q: -l.counted,
                cost: cs0,
                avg: cs0,
              },
              {
                k: 'transfer',
                date: tx.date,
                no: tx.no,
                item: l.item,
                wh: tx.to,
                w2: tx.van,
                q: l.counted,
                cost: cs0,
                avg: cs0,
              },
            );
          }
          if (Math.abs(sh) > 1e-9) {
            s[tx.van] = (s[tx.van] ?? 0) - sh;
            take(l.item, sh);
            sv += sh * cs0;
            M.push({
              k: 'adjust',
              date: tx.date,
              no: tx.no,
              item: l.item,
              wh: tx.van,
              q: -sh,
              cost: cs0,
              avg: cs0,
              p: 'van closing ' + (tx.rep || ''),
            });
          }
        }
        const svc = roundCents(sv);
        if (Math.abs(sv) >= 0.5)
          je(tx, 'Van closing: ' + (tx.rep || 'salesman'), [
            ['1150', svc > 0 ? svc : 0, svc < 0 ? -svc : 0],
            ['1200', svc < 0 ? -svc : 0, svc > 0 ? svc : 0],
          ]);
        der[tx.id] = { total: svc };
        break;
      }
      case 'receipt': {
        const w = tx.wht || 0;
        je(tx, 'Payment from ' + tx.customer + (w ? ' (after withholding tax)' : ''), [
          [payAcc(tx.pay), tx.amount, 0],
          ['1350', w, 0],
          ['1100', 0, tx.amount + w],
        ]);
        deb[tx.customer] = (deb[tx.customer] ?? 0) - tx.amount - w;
        settle(debQ[tx.customer] ?? [], tx.amount + w);
        break;
      }
      case 'supplierpay':
        je(tx, 'Payment to ' + tx.supplier, [
          ['2000', tx.amount, 0],
          [payAcc(tx.pay), 0, tx.amount],
        ]);
        cred[tx.supplier] = (cred[tx.supplier] ?? 0) - tx.amount;
        settle(credQ[tx.supplier] ?? [], tx.amount);
        break;
      case 'expense': {
        const [acc, lab] = EXPENSE_CATS[tx.cat];
        je(tx, tx.note || lab, [
          [acc, tx.amount, 0],
          [payAcc(tx.pay), 0, tx.amount],
        ]);
        break;
      }
      case 'transfer': {
        const lines = tx.lines ?? [{ item: tx.item ?? '', qty: tx.qty ?? 0 }];
        for (const l of lines) {
          const s = stock[l.item];
          if (!s) continue;
          const a = av(l.item);
          s[tx.from] = (s[tx.from] ?? 0) - l.qty;
          s[tx.to] = (s[tx.to] ?? 0) + l.qty;
          M.push(
            {
              k: 'transfer',
              date: tx.date,
              no: tx.no,
              item: l.item,
              wh: tx.from,
              w2: tx.to,
              q: -l.qty,
              cost: a,
              avg: a,
            },
            {
              k: 'transfer',
              date: tx.date,
              no: tx.no,
              item: l.item,
              wh: tx.to,
              w2: tx.from,
              q: l.qty,
              cost: a,
              avg: a,
            },
          );
        }
        break;
      }
      case 'adjust': {
        const a = av(tx.item);
        const c = roundCents(tx.qty * a);
        M.push({
          k: 'adjust',
          date: tx.date,
          no: tx.no,
          item: tx.item,
          wh: tx.wh,
          q: -tx.qty,
          cost: a,
          avg: a,
          p: tx.reason || 'loss',
        });
        bump(tx.item, tx.wh, -tx.qty);
        take(tx.item, tx.qty);
        je(tx, 'Stock written off: ' + (tx.reason || 'loss'), [
          ['5100', c, 0],
          ['1200', 0, c],
        ]);
        break;
      }
      case 'journal':
        je(
          tx,
          tx.memo || 'Journal',
          tx.lines.map((l): [string, number, number] => [l.acc, l.dr, l.cr]),
        );
        break;
      case 'payroll': {
        let G = 0,
          PE = 0,
          NS = 0,
          SH = 0,
          HL = 0,
          NT = 0,
          EN = 0,
          EH = 0;
        for (const l of tx.lines) {
          G += l.gross;
          PE += l.paye;
          NS += l.nssf;
          SH += l.shif;
          HL += l.hl;
          NT += l.net;
          EN += l.ernssf;
          EH += l.erhl;
        }
        je(tx, 'Payroll for ' + tx.month, [
          ['6100', G, 0],
          ['6110', EN, 0],
          ['6120', EH, 0],
          ['2110', 0, PE],
          ['2120', 0, NS + EN],
          ['2130', 0, SH],
          ['2140', 0, HL + EH],
          ['2150', 0, NT],
        ]);
        der[tx.id] = { total: G, net: NT };
        break;
      }
      case 'salarypay':
        je(tx, 'Salaries paid', [
          ['2150', tx.amount, 0],
          [payAcc(tx.pay), 0, tx.amount],
        ]);
        break;
      case 'remit':
        je(tx, 'Paid ' + (chart.name[tx.acc] ?? tx.acc), [
          [tx.acc, tx.amount, 0],
          [payAcc(tx.pay), 0, tx.amount],
        ]);
        break;
      case 'cashdiff':
        if (tx.amount >= 0)
          je(tx, 'Cash over: ' + (tx.note || ''), [
            ['1000', tx.amount, 0],
            ['6095', 0, tx.amount],
          ]);
        else
          je(tx, 'Cash short: ' + (tx.note || ''), [
            ['6095', -tx.amount, 0],
            ['1000', 0, -tx.amount],
          ]);
        break;
      case 'produce': {
        let mc = 0;
        for (const m of tx.mats) {
          const a = av(m.item);
          mc += m.qty * a;
          M.push({
            k: 'produce',
            date: tx.date,
            no: tx.no,
            item: m.item,
            wh: tx.wh,
            q: -m.qty,
            cost: a,
            avg: a,
            p: 'production',
          });
          bump(m.item, tx.wh, -m.qty);
          take(m.item, m.qty);
        }
        const conv = (tx.labour || 0) + (tx.overhead || 0);
        const rawTotal = mc + conv;
        const unit = tx.outQty > 0 ? rawTotal / tx.outQty : 0;
        recv(tx.out, tx.wh, tx.outQty, unit);
        const MC = roundCents(mc);
        const CV = roundCents(conv);
        const TT = MC + CV;
        je(tx, 'Production: ' + tx.outQty + ' made', [
          ['1200', TT, 0],
          ['1200', 0, MC],
          ['5300', 0, CV],
        ]);
        der[tx.id] = { total: TT, mat: MC, conv: CV, unit };
        break;
      }
    }
  }
  return { stock, avg, qty, J, deb, cred, debQ, credQ, der, moves: M };
}
