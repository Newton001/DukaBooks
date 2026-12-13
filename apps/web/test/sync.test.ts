import 'fake-indexeddb/auto';
import type { TxBody } from '@duka/ledger';
import { beforeEach, describe, expect, it } from 'vitest';
import type { SyncRequest, SyncResponse } from '../src/lib/books/protocol';
import { getMeta, localDb, setMeta, type Notice } from '../src/lib/local/db';
import { discardRejected, retryRejected, saveRecord, saveTx, syncNow } from '../src/lib/local/sync';

const ORG = 'org-1';
const orgRow = {
  id: ORG,
  name: 'Duka',
  kra_pin: null,
  tax_regime: 'none' as const,
  prices_include_vat: true,
  lock_date: null,
  settings: {},
};

/** A tiny stand-in for /api/sync: numbers entries, can refuse some, reports record conflicts. */
function fakeServer(
  opts: { refuse?: (body: Record<string, unknown>) => string | null; conflict?: boolean } = {},
) {
  let seq = 0,
    rev = 0;
  const tx: SyncResponse['pull']['tx'] = [];
  const recs: SyncResponse['pull']['records'] = [];
  const revOf = new Map<string, number>();
  const seen: SyncRequest[] = [];
  const fetcher = (async (_url: string, init: { body: string }) => {
    const req = JSON.parse(init.body) as SyncRequest;
    seen.push(req);
    const results: SyncResponse['results'] = { tx: [], voids: [], records: [] };
    for (const r of req.records ?? []) {
      rev++;
      const version = (recs.find((x) => x.kind === r.kind && x.id === r.id)?.version ?? 0) + 1;
      const row = { kind: r.kind, id: r.id, data: r.data, version, deleted: !!r.deleted };
      const i = recs.findIndex((x) => x.kind === r.kind && x.id === r.id);
      if (i >= 0) recs[i] = row;
      else recs.push(row);
      revOf.set('r:' + r.kind + r.id, rev);
      results.records.push({
        kind: r.kind,
        id: r.id,
        ok: true,
        version,
        conflict: !!opts.conflict,
        replaced: null,
      });
    }
    for (const t of req.tx ?? []) {
      const p = t as SyncRequest['tx'] extends (infer U)[] | undefined ? U : never;
      const why = opts.refuse?.(p.body as unknown as Record<string, unknown>);
      if (why) {
        results.tx.push({ id: p.id, ok: false, code: why as never });
        continue;
      }
      seq++;
      rev++;
      const no = p.no ?? 'S' + String(seq).padStart(4, '0');
      const { type, ...body } = p.body;
      tx.push({ id: p.id, seq, no, type, date: p.date, body, ts: p.ts, voided: false });
      revOf.set('t:' + p.id, rev);
      results.tx.push({ id: p.id, ok: true, no, seq });
    }
    const pull = {
      tx: tx.filter((x) => (revOf.get('t:' + x.id) ?? 0) > req.since),
      records: recs.filter((x) => (revOf.get('r:' + x.kind + x.id) ?? 0) > req.since),
      rev,
      more: false,
    };
    const res: SyncResponse = { device: { code: 2 }, results, pull, org: orgRow, rates: [] };
    return new Response(JSON.stringify(res), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  }) as unknown as typeof fetch;
  return { fetcher, seen };
}
const offline = (async () => {
  throw new TypeError('network down');
}) as unknown as typeof fetch;

const sale: TxBody = {
  type: 'sale',
  wh: 'main',
  pay: 'cash',
  lines: [{ item: 'i1', qty: 1, price: 10000 }],
};

beforeEach(async () => {
  const db = localDb();
  await Promise.all([db.tx.clear(), db.rec.clear(), db.outbox.clear(), db.meta.clear()]);
});

describe('offline first', () => {
  it('keeps an entry made offline, numbered from this device once it has a series', async () => {
    const a = await saveTx(ORG, '2026-12-01', sale, { fetcher: offline, awaitNumber: true });
    expect(a.pending).toBe(true);
    expect(a.no).toBe(''); // this device has never synced, so it has no series yet
    await setMeta(ORG, 'deviceCode', 2);
    const b = await saveTx(ORG, '2026-12-01', sale, { fetcher: offline, awaitNumber: true });
    const c = await saveTx(ORG, '2026-12-01', sale, { fetcher: offline, awaitNumber: true });
    expect([b.no, c.no]).toEqual(['S-T2-0001', 'S-T2-0002']);
    expect(await localDb().outbox.count()).toBe(3);
    expect((await syncNow(ORG, offline)).status).toBe('offline');
  });

  it('sends the queue on reconnect, takes the server numbers and empties the outbox', async () => {
    await setMeta(ORG, 'deviceCode', 2);
    const off = await saveTx(ORG, '2026-12-01', sale, { fetcher: offline, awaitNumber: true });
    const s = fakeServer();
    const state = await syncNow(ORG, s.fetcher);
    expect(state.status).toBe('idle');
    expect(s.seen[0]!.tx).toHaveLength(1);
    expect(s.seen[0]!.tx![0]).toMatchObject({ id: off.id, no: 'S-T2-0001' });
    const local = await localDb().tx.get([ORG, off.id]);
    expect(local).toMatchObject({ pending: false, no: 'S-T2-0001', seq: 1 });
    expect(await localDb().outbox.count()).toBe(0);
    expect(await getMeta(ORG, 'cursor')).toBe(1);
    // online: the next sale gets the server's own number
    const on = await saveTx(ORG, '2026-12-01', sale, { fetcher: s.fetcher });
    await syncNow(ORG, s.fetcher);
    expect((await localDb().tx.get([ORG, on.id]))!.no).toMatch(/^S\d{4}$/);
  });

  it('re-sending the same entry is harmless (idempotent by id)', async () => {
    const s = fakeServer();
    const t = await saveTx(ORG, '2026-12-01', sale, { fetcher: offline });
    await syncNow(ORG, s.fetcher);
    await retryRejected(ORG, t.id); // not rejected: does nothing
    expect(await localDb().outbox.count()).toBe(0);
    expect((await localDb().tx.where('org').equals(ORG).toArray()).length).toBe(1);
  });
});

describe('refusals and conflicts are shown, never silently lost', () => {
  it('keeps a refused entry out of the books with a notice, and can retry or discard it', async () => {
    const s = fakeServer({ refuse: () => 'NO_STOCK' });
    const t = await saveTx(ORG, '2026-12-01', sale, { fetcher: offline });
    await syncNow(ORG, s.fetcher);
    const local = await localDb().tx.get([ORG, t.id]);
    expect(local!.rejected?.code).toBe('NO_STOCK');
    const notices = (await getMeta<Notice[]>(ORG, 'notices'))!;
    expect(notices.map((n) => n.kind)).toEqual(['rejected']);
    await retryRejected(ORG, t.id);
    expect(await localDb().outbox.count()).toBe(1);
    await syncNow(ORG, s.fetcher);
    await discardRejected(ORG, t.id);
    expect(await localDb().tx.get([ORG, t.id])).toBeUndefined();
  });

  it('merges repeated edits of a record and reports a last-write-wins conflict', async () => {
    const s = fakeServer({ conflict: true });
    await saveRecord(ORG, 'item', { id: 'i1', name: 'Sugar' });
    await saveRecord(ORG, 'item', { id: 'i1', name: 'Sugar 1kg' });
    expect(await localDb().outbox.count()).toBe(1);
    await syncNow(ORG, s.fetcher);
    const rec = await localDb().rec.get([ORG, 'item', 'i1']);
    expect(rec).toMatchObject({ version: 1, pending: false, data: { name: 'Sugar 1kg' } });
    const notices = (await getMeta<Notice[]>(ORG, 'notices'))!;
    expect(notices[0]).toMatchObject({ kind: 'conflict', subject: 'Sugar 1kg' });
  });
});
