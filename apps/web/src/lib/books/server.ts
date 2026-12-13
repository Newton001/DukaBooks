import 'server-only';
import {
  checkTx,
  recordSchemas,
  replay,
  txInputSchema,
  type RecordKind,
  type Tx,
} from '@duka/ledger';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createAdminClient } from '../supabase/admin';
import { assembleBook, type OrgRow, type RecordRow, type TxRow } from './assemble';
import type {
  RateRow,
  RecordResult,
  SyncCode,
  SyncRequest,
  SyncResponse,
  TxResult,
  VoidResult,
} from './protocol';

const PAGE = 1000;
const TX_COLS = 'id, seq, no, type, date, body, recorded_at, client_ts, voided_at, rev, device_id';
const REC_COLS = 'kind, id, data, version, deleted, rev';
const ORG_COLS = 'id, name, kra_pin, tax_regime, prices_include_vat, lock_date, settings';

interface DbTx {
  id: string;
  seq: number;
  no: string;
  type: string;
  date: string;
  body: unknown;
  recorded_at: string;
  client_ts: string | null;
  voided_at: string | null;
  rev: number;
  device_id: string | null;
}

export const toTxRow = (t: DbTx): TxRow => ({
  id: t.id,
  seq: Number(t.seq),
  no: t.no,
  type: t.type,
  date: t.date,
  body: t.body,
  ts: Date.parse(t.client_ts ?? t.recorded_at),
  voided: !!t.voided_at,
  voidTs: t.voided_at ? Date.parse(t.voided_at) : null,
  device: t.device_id,
});

/** Reads every row of a query in pages (PostgREST returns at most 1,000 rows per request). */
async function all<T>(
  q: (
    from: number,
    to: number,
  ) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>,
): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await q(from, from + PAGE - 1);
    if (error) throw new Error(error.message);
    out.push(...(data ?? []));
    if (!data || data.length < PAGE) return out;
  }
}

/** Maps a database error to a sync code (our triggers raise "CODE: message"). */
export function codeOf(message: string | undefined): SyncCode {
  const m = /^([A-Z_]+):/.exec(message ?? '');
  const known: SyncCode[] = [
    'PERIOD_LOCKED',
    'UNBALANCED',
    'BAD_NUMBER',
    'ALREADY_VOID',
    'FORBIDDEN',
    'DUPLICATE_ID',
    'INVALID',
  ];
  if (m && known.includes(m[1] as SyncCode)) return m[1] as SyncCode;
  if (/row-level security|permission denied/i.test(message ?? '')) return 'FORBIDDEN';
  if (/duplicate key/i.test(message ?? '')) return 'BAD_NUMBER';
  return 'SERVER';
}

export async function handleSync(sb: SupabaseClient, req: SyncRequest): Promise<SyncResponse> {
  const { org, device } = req;
  const { data: code, error: devErr } = await sb.rpc('register_device', {
    p_org: org,
    p_device: device,
    p_label: req.deviceLabel ?? null,
  });
  if (devErr) throw Object.assign(new Error(devErr.message), { status: 403 });

  const [{ data: orgRow, error: orgErr }, { data: rateRows }] = await Promise.all([
    sb.from('organizations').select(ORG_COLS).eq('id', org).single(),
    sb
      .from('statutory_rates')
      .select('code, value, valid_from, valid_to, source_title, source_url, verified_on'),
  ]);
  if (orgErr || !orgRow) throw Object.assign(new Error('Organisation not found'), { status: 404 });
  const orgData = orgRow as OrgRow & { id: string };
  const rates = (rateRows ?? []) as RateRow[];

  const results: SyncResponse['results'] = { tx: [], voids: [], records: [] };

  // Master records first: entries pushed in the same batch may refer to a new product or location.
  for (const r of req.records ?? []) results.records.push(await putRecord(sb, org, device, r));

  let projection: SyncResponse['projection'];
  if (req.tx?.length || req.voids?.length) {
    const changed = await pushEntries(sb, org, device, orgData, req, results);
    projection = changed ? await project(org, orgData) : undefined;
  }

  const pull = await pullSince(sb, org, req.since);
  return { device: { code: Number(code) }, results, pull, org: orgData, rates, projection };
}

async function putRecord(
  sb: SupabaseClient,
  org: string,
  device: string,
  r: NonNullable<SyncRequest['records']>[number],
): Promise<RecordResult> {
  const schema = recordSchemas[r.kind as RecordKind];
  if (
    !schema ||
    (!r.deleted && !schema.safeParse(r.data).success) ||
    r.id !== (r.data as { id?: string })?.id
  )
    return { kind: r.kind, id: r.id, ok: false, code: 'INVALID' };
  const { data, error } = await sb.rpc('put_record', {
    p_org: org,
    p_kind: r.kind,
    p_id: r.id,
    p_data: r.data,
    p_base_version: r.base,
    p_deleted: !!r.deleted,
    p_device: device,
  });
  if (error) return { kind: r.kind, id: r.id, ok: false, code: codeOf(error.message) };
  const d = data as { version: number; conflict: boolean; replaced: unknown };
  return {
    kind: r.kind,
    id: r.id,
    ok: true,
    version: d.version,
    conflict: d.conflict,
    replaced: d.replaced as never,
  };
}

async function loadAll(sb: SupabaseClient, org: string) {
  const [txs, recs] = await Promise.all([
    all<DbTx>((a, b) =>
      sb.from('transactions').select(TX_COLS).eq('org_id', org).order('seq').range(a, b),
    ),
    all<RecordRow & { rev: number }>((a, b) =>
      sb.from('records').select(REC_COLS).eq('org_id', org).order('rev').range(a, b),
    ),
  ]);
  return { txs, recs };
}

/** Validates and inserts each pushed entry in order, then applies voids. Returns whether anything changed. */
async function pushEntries(
  sb: SupabaseClient,
  org: string,
  device: string,
  orgRow: OrgRow,
  req: SyncRequest,
  results: SyncResponse['results'],
): Promise<boolean> {
  const { txs, recs } = await loadAll(sb, org);
  const a = assembleBook(orgRow, recs, txs.map(toTxRow));
  const { book, contacts } = a;
  const byId = new Map(txs.map((t) => [t.id, t]));
  let changed = false;

  for (const raw of req.tx ?? []) {
    const parsed = txInputSchema.safeParse(raw);
    const id = (raw as { id?: string })?.id ?? '';
    if (!parsed.success) {
      results.tx.push({ id, ok: false, code: 'INVALID' });
      continue;
    }
    const t = parsed.data;
    const existing = byId.get(t.id);
    if (existing) {
      // already synced (the response to an earlier attempt was lost): report its number
      results.tx.push({ id: t.id, ok: true, no: existing.no, seq: Number(existing.seq) });
      continue;
    }
    const problem = checkTx({ book, contacts }, t.date, t.body);
    if (problem) {
      results.tx.push({ id: t.id, ok: false, code: problem.code, params: problem.params });
      continue;
    }
    const { type, ...body } = t.body;
    const { data, error } = await sb
      .from('transactions')
      .insert({
        id: t.id,
        org_id: org,
        seq: 0,
        no: t.no ?? '',
        type,
        date: t.date,
        body,
        client_ts: new Date(t.ts).toISOString(),
        device_id: device,
      })
      .select(TX_COLS)
      .maybeSingle();
    if (error || !data) {
      const res: TxResult = error
        ? { id: t.id, ok: false, code: codeOf(error.message) }
        : await (async () => {
            const { data: again } = await sb
              .from('transactions')
              .select('no, seq')
              .eq('id', t.id)
              .maybeSingle();
            return again
              ? { id: t.id, ok: true as const, no: again.no, seq: Number(again.seq) }
              : { id: t.id, ok: false as const, code: 'DUPLICATE_ID' as const };
          })();
      results.tx.push(res);
      continue;
    }
    const row = data as DbTx;
    byId.set(row.id, row);
    book.tx.push({
      ...t.body,
      id: row.id,
      no: row.no,
      date: row.date,
      ts: t.ts,
      seq: Number(row.seq),
    } as Tx);
    results.tx.push({ id: row.id, ok: true, no: row.no, seq: Number(row.seq) });
    changed = true;
  }

  for (const v of req.voids ?? []) {
    const { data, error } = await sb
      .from('transactions')
      .update({
        voided_at: new Date().toISOString(),
        void_reason: (v.reason ?? '').slice(0, 200) || null,
      })
      .eq('id', v.id)
      .eq('org_id', org)
      .select('id')
      .maybeSingle();
    const res: VoidResult = error
      ? { id: v.id, ok: false, code: codeOf(error.message) }
      : data
        ? { id: v.id, ok: true }
        : { id: v.id, ok: false, code: 'NOT_FOUND' };
    results.voids.push(res);
    if (res.ok) changed = true;
  }
  return changed;
}

/**
 * Rewrites the journal projection (D4) from the authoritative replay. Needs the secret key; without
 * it the projection is skipped and rebuilt on the next sync that has it. Device reports do not use it.
 */
async function project(org: string, orgRow: OrgRow): Promise<'ok' | 'skipped'> {
  let admin;
  try {
    admin = createAdminClient();
  } catch {
    return 'skipped';
  }
  try {
    const { txs, recs } = await loadAll(admin, org);
    const { book } = assembleBook(orgRow, recs, txs.map(toTxRow));
    const R = replay(book);
    const lines = R.J.flatMap((e) =>
      e.lines
        .filter((l) => l.dr !== 0 || l.cr !== 0)
        .map((l, i) => ({ tx: e.txId, n: i + 1, date: e.date, acc: l.acc, dr: l.dr, cr: l.cr })),
    );
    const { error } = await admin.rpc('replace_journal', {
      p_org: org,
      p_full: true,
      p_tx: null,
      p_lines: lines,
    });
    if (error) throw new Error(error.message);
    return 'ok';
  } catch (e) {
    console.error('journal projection failed', org, e);
    return 'skipped';
  }
}

async function pullSince(
  sb: SupabaseClient,
  org: string,
  since: number,
): Promise<SyncResponse['pull']> {
  const [{ data: t, error: e1 }, { data: r, error: e2 }] = await Promise.all([
    sb
      .from('transactions')
      .select(TX_COLS)
      .eq('org_id', org)
      .gt('rev', since)
      .order('rev')
      .limit(PAGE),
    sb.from('records').select(REC_COLS).eq('org_id', org).gt('rev', since).order('rev').limit(PAGE),
  ]);
  if (e1 || e2) throw new Error((e1 ?? e2)!.message);
  let tx = (t ?? []) as DbTx[];
  let recs = (r ?? []) as (RecordRow & { rev: number })[];
  // When either list is cut off, only hand out changes up to the smaller of the two last cursors.
  let cap = Infinity;
  if (tx.length === PAGE) cap = Math.min(cap, Number(tx[tx.length - 1]!.rev));
  if (recs.length === PAGE) cap = Math.min(cap, Number(recs[recs.length - 1]!.rev));
  const more = cap !== Infinity;
  if (more) {
    tx = tx.filter((x) => Number(x.rev) <= cap);
    recs = recs.filter((x) => Number(x.rev) <= cap);
  }
  const rev = Math.max(since, ...tx.map((x) => Number(x.rev)), ...recs.map((x) => Number(x.rev)));
  return {
    tx: tx.map(toTxRow),
    records: recs.map(({ kind, id, data, version, deleted }) => ({
      kind,
      id,
      data,
      version,
      deleted,
    })),
    rev,
    more,
  };
}
