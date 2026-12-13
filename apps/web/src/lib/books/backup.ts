/**
 * Backups. Export: the business's records and every entry (voided ones too) as JSON. Import into an
 * empty business: our own backups, or a backup file from the prototype (localStorage format, money
 * in shillings). Entries are re-sent in their original order, so an empty business gets the same
 * document numbers; voided entries are sent and then voided, so nothing is lost.
 */
import { fromPrototype, toCents, type TxBody } from '@duka/ledger';
import { MAIN_WH, type RecordRow, type TxRow } from './assemble';

export const BACKUP_FORMAT = 'duka-books/v2';

export interface Backup {
  format: typeof BACKUP_FORMAT;
  exportedAt: string;
  org: { name: string };
  records: { kind: string; id: string; data: unknown }[];
  tx: {
    id: string;
    no: string;
    seq: number;
    date: string;
    type: string;
    body: unknown;
    voided: boolean;
  }[];
}

export function makeBackup(name: string, records: RecordRow[], tx: TxRow[]): Backup {
  return {
    format: BACKUP_FORMAT,
    exportedAt: new Date().toISOString(),
    org: { name },
    records: records.filter((r) => !r.deleted).map(({ kind, id, data }) => ({ kind, id, data })),
    tx: tx
      .slice()
      .sort((a, b) => a.seq - b.seq)
      .map(({ id, no, seq, date, type, body, voided }) => ({
        id,
        no,
        seq,
        date,
        type,
        body,
        voided,
      })),
  };
}

export interface ImportPlan {
  shop: string;
  records: { kind: string; data: { id: string } & Record<string, unknown> }[];
  tx: { date: string; body: TxBody; voided: boolean }[];
}

/* eslint-disable @typescript-eslint/no-explicit-any */
const c = (x: unknown) => toCents(Number(x) || 0);

/** Reads a backup file: ours (v2) or the prototype's. Null when it is neither. */
export function planImport(text: string): ImportPlan | null {
  let o: any;
  try {
    o = JSON.parse(text);
  } catch {
    return null;
  }
  if (o?.format === BACKUP_FORMAT && Array.isArray(o.records) && Array.isArray(o.tx)) {
    return {
      shop: String(o.org?.name ?? ''),
      records: o.records.map((r: any) => ({ kind: r.kind, data: r.data })),
      tx: o.tx
        .slice()
        .sort((a: any, b: any) => a.seq - b.seq)
        .map((t: any) => ({ date: t.date, body: { ...t.body, type: t.type }, voided: !!t.voided })),
    };
  }
  if (
    !o ||
    typeof o.shop !== 'string' ||
    !Array.isArray(o.items) ||
    !Array.isArray(o.whs) ||
    !Array.isArray(o.tx) ||
    !o.whs.length
  )
    return null;
  const book = fromPrototype(o);
  // The prototype's first location becomes this business's main location.
  const first = book.whs[0]!.id;
  const wh = (id: string) => (id === first ? MAIN_WH : id);
  const records: ImportPlan['records'] = [];
  const add = (kind: string, data: any) => records.push({ kind, data });
  book.whs.forEach((w, i) => add('warehouse', { ...w, id: i === 0 ? MAIN_WH : w.id }));
  for (const it of book.items) add('item', { ...it, code: it.code ?? '' });
  for (const a of book.coa) add('account', { id: a.code, ...a });
  for (const p of book.payaccs) add('payacc', p);
  for (const k of book.cats) add('category', k);
  for (const x of o.contacts ?? [])
    add('contact', {
      ...x,
      limit: c(x.limit),
      terms: Math.round(Number(x.terms) || 0),
      role: x.role || 'customer',
    });
  for (const x of o.emps ?? [])
    add('employee', { ...x, gross: c(x.gross), allow: c(x.allow), active: x.active !== false });
  for (const x of o.boms ?? []) add('bom', { ...x, labour: c(x.labour), overhead: c(x.overhead) });
  for (const x of o.notes ?? []) add('note', { ...x, due: x.due || '', done: !!x.done });
  for (const x of o.quotes ?? [])
    add('quote', {
      ...x,
      lines: (x.lines ?? []).map((l: any) => ({ ...l, price: c(l.price) })),
      inv: x.inv || '',
    });
  for (const x of o.reps ?? []) add('rep', x);
  for (const x of o.tiers ?? []) add('tier', x);
  const tx = book.tx
    .slice()
    .sort((a, b) => a.seq - b.seq)
    .map((t) => {
      const { date, void: v, ...rest } = t as any;
      const body: any = { ...rest };
      for (const k of ['id', 'no', 'seq', 'ts', 'voidTs']) delete body[k];
      for (const k of ['wh', 'from', 'to', 'van'])
        if (typeof body[k] === 'string') body[k] = wh(body[k]);
      for (const k of Object.keys(body)) if (body[k] === '' || body[k] == null) delete body[k];
      return { date, body: body as TxBody, voided: !!v };
    });
  return { shop: book.shop, records, tx };
}
