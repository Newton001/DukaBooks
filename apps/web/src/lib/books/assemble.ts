/**
 * Builds the ledger's Book from synced rows. Used on the device (from IndexedDB) and on the server
 * (from Postgres), so both replay exactly the same thing.
 *
 * Every record and entry body is checked against the shared schemas: anything malformed is left out
 * and reported, so one bad row can never break the replay that every screen depends on.
 */
import {
  recordSchemas,
  txBodySchema,
  type Book,
  type Bom,
  type Contact,
  type Employee,
  type Note,
  type Quote,
  type RecordKind,
  type Rep,
  type Settings,
  type Shift,
  type Tier,
  type Tx,
} from '@duka/ledger';

/** The default location every organisation has. It can be renamed by saving a warehouse record "main". */
export const MAIN_WH = 'main';

export interface RecordRow {
  kind: string;
  id: string;
  data: unknown;
  version: number;
  deleted: boolean;
}

export interface TxRow {
  id: string;
  seq: number;
  no: string;
  type: string;
  date: string;
  body: unknown;
  /** epoch ms when recorded */
  ts: number;
  voided: boolean;
  voidTs?: number | null;
  /** the device that recorded it */
  device?: string | null;
}

export interface OrgRow {
  name: string;
  kra_pin: string | null;
  tax_regime: 'none' | 'tot' | 'vat';
  prices_include_vat: boolean;
  lock_date: string | null;
  settings: OrgSettings;
}

/** Organisation settings kept in organizations.settings (jsonb). */
export interface OrgSettings {
  phone?: string;
  address?: string;
  /** JPEG logo (data URL and pixel size), printed on documents and reports */
  logo?: { d: string; w: number; h: number } | null;
  vatRate?: number;
  vatRed?: number;
  totRate?: number;
  /** module id -> true when switched off */
  off?: Record<string, boolean>;
  reorder?: number;
  /** default pay method at the till */
  pay?: string;
  /** default selling location */
  wh?: string;
  /** require a KRA CU number on invoices / supplier bills */
  cuInv?: boolean;
  cuBill?: boolean;
}

export interface Extras {
  contacts: Contact[];
  emps: Employee[];
  boms: Bom[];
  notes: Note[];
  quotes: Quote[];
  shifts: Shift[];
  reps: Rep[];
  tiers: Tier[];
}

export interface Assembled extends Extras {
  book: Book;
  /** what was left out because it did not match the schema */
  damaged: { what: 'record' | 'entry'; id: string; kind: string }[];
  versions: Map<string, number>;
  /** entry id -> device that recorded it (for till shifts) */
  deviceOf: Map<string, string>;
}

export const recordKey = (kind: string, id: string) => `${kind}:${id}`;

export function assembleBook(
  org: OrgRow,
  records: Iterable<RecordRow>,
  txRows: Iterable<TxRow>,
  rates: { vat?: number; tot?: number } = {},
): Assembled {
  const damaged: Assembled['damaged'] = [];
  const versions = new Map<string, number>();
  const by: Partial<Record<RecordKind, unknown[]>> = {};
  for (const r of records) {
    versions.set(recordKey(r.kind, r.id), r.version);
    if (r.deleted) continue;
    const schema = recordSchemas[r.kind as RecordKind];
    const parsed = schema?.safeParse(r.data);
    if (!parsed?.success) {
      damaged.push({ what: 'record', id: r.id, kind: r.kind });
      continue;
    }
    (by[r.kind as RecordKind] ??= []).push(parsed.data);
  }
  const list = <T>(k: RecordKind) => (by[k] ?? []) as T[];

  const whs = list<{ id: string; name: string; van?: boolean; rep?: string }>('warehouse');
  if (!whs.some((w) => w.id === MAIN_WH)) whs.unshift({ id: MAIN_WH, name: 'Shop' });

  const tx: Tx[] = [];
  const deviceOf = new Map<string, string>();
  for (const t of txRows) {
    if (t.device) deviceOf.set(t.id, t.device);
    const parsed = txBodySchema.safeParse({ ...(t.body as object), type: t.type });
    if (!parsed.success) {
      damaged.push({ what: 'entry', id: t.id, kind: t.type });
      continue;
    }
    tx.push({
      ...parsed.data,
      id: t.id,
      no: t.no,
      date: t.date,
      ts: t.ts,
      seq: t.seq,
      ...(t.voided ? { void: true, voidTs: t.voidTs ?? t.ts } : {}),
    } as Tx);
  }
  tx.sort((a, b) => a.seq - b.seq);

  const s = org.settings ?? {};
  const settings: Settings = {
    tax: org.tax_regime,
    vatRate: s.vatRate ?? rates.vat,
    vatRed: s.vatRed,
    totRate: s.totRate ?? rates.tot,
    pexc: !org.prices_include_vat,
    pin: org.kra_pin ?? undefined,
    phone: s.phone,
    address: s.address,
    lock: org.lock_date ?? undefined,
  };

  const book: Book = {
    shop: org.name,
    items: list('item'),
    whs,
    tx,
    coa: list<{ code: string; name: string; type: Book['coa'][number]['type']; dep?: boolean }>(
      'account',
    ).map(({ code, name, type, dep }) => ({ code, name, type, ...(dep ? { dep } : {}) })),
    payaccs: list('payacc'),
    cats: list('category'),
    settings,
    seq: tx.reduce((m, t) => Math.max(m, t.seq), 0),
  };
  return {
    book,
    contacts: list('contact'),
    emps: list('employee'),
    boms: list('bom'),
    notes: list('note'),
    quotes: list('quote'),
    shifts: list('shift'),
    reps: list('rep'),
    tiers: list('tier'),
    damaged,
    versions,
    deviceOf,
  };
}
