'use client';
import { PREFIX, type TxBody } from '@duka/ledger';
import { recordKey } from '../books/assemble';
import type { SyncRequest, SyncResponse } from '../books/protocol';
import {
  deviceId,
  getMeta,
  localDb,
  setMeta,
  type LocalTx,
  type Notice,
  type OrgCache,
  type OutItem,
} from './db';

/**
 * Sync engine. Changes are written to the device first (so the app works with no signal) and queued
 * in the outbox; a sync pushes the outbox and pulls what changed on the server since the last cursor.
 *
 * Entries are idempotent by UUID: re-sending one the server already has is harmless. Master records
 * carry the version they were edited from; the server applies the last write and says when it
 * replaced someone else's change, which becomes a notice on screen.
 */

export type SyncState =
  | { status: 'idle' | 'syncing'; at?: number }
  | { status: 'offline'; at?: number }
  | { status: 'signed-out' }
  | { status: 'error'; at?: number };

const BATCH = 200;
const PENDING_SEQ = 1e12;
const running = new Map<string, Promise<SyncState>>();
const again = new Map<string, Promise<SyncState>>();
const againWith = new Map<string, typeof fetch>();
const listeners = new Set<(org: string, s: SyncState) => void>();

export function onSyncState(fn: (org: string, s: SyncState) => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
const emit = (org: string, s: SyncState) => listeners.forEach((f) => f(org, s));

/** Changes waiting for the server. */
export async function pendingCount(org: string): Promise<number> {
  return localDb().outbox.where('org').equals(org).count();
}

async function addNotice(org: string, n: Omit<Notice, 'id' | 'at'>) {
  const list = (await getMeta<Notice[]>(org, 'notices')) ?? [];
  list.push({ ...n, id: crypto.randomUUID(), at: Date.now() });
  await setMeta(org, 'notices', list.slice(-50));
}

export async function dismissNotice(org: string, id: string) {
  const list = (await getMeta<Notice[]>(org, 'notices')) ?? [];
  await setMeta(
    org,
    'notices',
    list.filter((n) => n.id !== id),
  );
}

/** One sync round (repeated while the server has more to send). Only one runs per business. */
export function syncNow(org: string, fetcher: typeof fetch = fetch): Promise<SyncState> {
  const cur = running.get(org);
  if (cur) {
    // a change made while a round is in flight goes out in one more round right after it
    againWith.set(org, fetcher);
    let next = again.get(org);
    if (!next) {
      next = cur.then(() => {
        again.delete(org);
        return syncNow(org, againWith.get(org) ?? fetcher);
      });
      again.set(org, next);
    }
    return next;
  }
  const p = run(org, fetcher).finally(() => running.delete(org));
  running.set(org, p);
  return p;
}

async function run(org: string, fetcher: typeof fetch): Promise<SyncState> {
  emit(org, { status: 'syncing' });
  const db = localDb();
  const device = await deviceId();
  let state: SyncState = { status: 'idle', at: Date.now() };
  try {
    for (let round = 0; round < 50; round++) {
      const items = await db.outbox.where('org').equals(org).limit(BATCH).toArray();
      const since = (await getMeta<number>(org, 'cursor')) ?? 0;
      const req: SyncRequest = {
        org,
        device,
        deviceLabel: navigator.userAgent.slice(0, 60),
        since,
        tx: items.flatMap((i) => (i.type === 'tx' ? [i.payload] : [])),
        voids: items.flatMap((i) => (i.type === 'void' ? [i.payload] : [])),
        records: items.flatMap((i) => (i.type === 'rec' ? [i.payload] : [])),
      };
      let res: Response;
      try {
        res = await fetcher('/api/sync', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(req),
        });
      } catch {
        state = { status: 'offline', at: Date.now() };
        break;
      }
      if (res.status === 401) {
        state = { status: 'signed-out' };
        break;
      }
      if (!res.ok) {
        state = { status: 'error', at: Date.now() };
        break;
      }
      const body = (await res.json()) as SyncResponse;
      await apply(org, items, body);
      if (!body.pull.more && items.length < BATCH) break;
    }
  } catch (e) {
    console.error('sync', e);
    state = { status: 'error', at: Date.now() };
  }
  if (state.status === 'idle') await setMeta(org, 'lastSync', Date.now());
  emit(org, state);
  return state;
}

async function apply(org: string, sent: OutItem[], body: SyncResponse) {
  const db = localDb();
  await db.transaction('rw', db.tx, db.rec, db.outbox, db.meta, async () => {
    await setMeta(org, 'deviceCode', body.device.code);
    await setMeta(org, 'org', { org: body.org, rates: body.rates } satisfies OrgCache);
    const sentByKey = new Map(sent.map((i) => [`${i.type}|${i.key}`, i]));
    const done = async (type: string, key: string) => {
      const it = sentByKey.get(`${type}|${key}`);
      // delete only the exact item that was sent: an edit made meanwhile stays queued
      if (it?.n != null) {
        const now = await db.outbox.get(it.n);
        if (now && JSON.stringify(now.payload) === JSON.stringify(it.payload))
          await db.outbox.delete(it.n);
      }
    };

    for (const r of body.results.tx) {
      const local = await db.tx.get([org, r.id]);
      if (r.ok) {
        if (local)
          await db.tx.put({ ...local, no: r.no, seq: r.seq, pending: false, rejected: undefined });
        await done('tx', r.id);
      } else if (r.code !== 'SERVER') {
        if (local) {
          await db.tx.put({
            ...local,
            pending: false,
            rejected: { code: r.code, params: r.params },
          });
          await addNotice(org, {
            kind: 'rejected',
            subject: local.no || local.type,
            code: r.code,
            params: r.params,
            txId: r.id,
          });
        }
        await done('tx', r.id);
      }
    }
    for (const r of body.results.voids) {
      await done('void', r.id);
      if (!r.ok && r.code !== 'SERVER') {
        const local = await db.tx.get([org, r.id]);
        if (local && r.code !== 'ALREADY_VOID') await db.tx.put({ ...local, voided: false });
        await addNotice(org, { kind: 'rejected', subject: local?.no ?? r.id, code: r.code });
      }
    }
    let resync = false;
    for (const r of body.results.records) {
      const key = recordKey(r.kind, r.id);
      if (r.ok) {
        const local = await db.rec.get([org, r.kind, r.id]);
        await done('rec', key);
        const still = await db.outbox.where('[org+key]').equals([org, key]).first();
        if (still?.n != null && still.type === 'rec')
          await db.outbox.update(still.n, { payload: { ...still.payload, base: r.version } });
        if (local) await db.rec.put({ ...local, version: r.version, pending: !!still });
        if (r.conflict)
          await addNotice(org, {
            kind: 'conflict',
            subject: String(
              (local?.data as { name?: string; text?: string })?.name ??
                (local?.data as { text?: string })?.text ??
                r.id,
            ),
            code: r.kind,
          });
      } else if (r.code !== 'SERVER') {
        await done('rec', key);
        resync = true;
        await addNotice(org, {
          kind: 'record-refused',
          subject: r.id,
          code: r.code,
          params: { kind: r.kind },
        });
      }
    }

    // pulled changes: the server copy wins, except records with an edit still queued here
    for (const t of body.pull.tx) {
      // a void still queued here keeps the entry voided on this device
      const voidQueued = await db.outbox
        .where('[org+key]')
        .equals([org, t.id])
        .filter((i) => i.type === 'void')
        .count();
      await db.tx.put({
        ...t,
        org,
        pending: false,
        rejected: undefined,
        voided: t.voided || voidQueued > 0,
      });
    }
    for (const r of body.pull.records) {
      const queued = await db.outbox
        .where('[org+key]')
        .equals([org, recordKey(r.kind, r.id)])
        .count();
      if (!queued) await db.rec.put({ ...r, org, pending: false });
    }
    await setMeta(org, 'cursor', resync ? 0 : body.pull.rev);
  });
}

// ---------------------------------------------------------------------------------------------
// Local writes
// ---------------------------------------------------------------------------------------------

async function nextDeviceNo(org: string, type: TxBody['type']): Promise<string> {
  const code = await getMeta<number>(org, 'deviceCode');
  if (!code) return '';
  const prefix = PREFIX[type];
  const k = `num:${prefix}`;
  const n = ((await getMeta<number>(org, k)) ?? 0) + 1;
  await setMeta(org, k, n);
  return `${prefix}-T${code}-${String(n).padStart(4, '0')}`;
}

export interface SaveOptions {
  /** wait (briefly) for the server number, falling back to this device's series when offline */
  awaitNumber?: boolean;
  fetcher?: typeof fetch;
  timeoutMs?: number;
}

/** Records an entry on this device and queues it. Returns it with its number when it has one. */
export async function saveTx(
  org: string,
  date: string,
  body: TxBody,
  opts: SaveOptions = {},
): Promise<LocalTx> {
  const db = localDb();
  const id = crypto.randomUUID();
  const ts = Date.now();
  const device = await deviceId();
  const { type, ...rest } = body;
  const local: LocalTx = {
    device,
    org,
    id,
    seq: PENDING_SEQ + ts,
    no: '',
    type,
    date,
    body: rest,
    ts,
    voided: false,
    pending: true,
  };
  await db.transaction('rw', db.tx, db.outbox, async () => {
    await db.tx.put(local);
    await db.outbox.add({ org, type: 'tx', key: id, payload: { id, date, ts, body } });
  });
  if (opts.awaitNumber && typeof navigator !== 'undefined' && navigator.onLine) {
    await Promise.race([
      syncNow(org, opts.fetcher),
      new Promise((r) => setTimeout(r, opts.timeoutMs ?? 6000)),
    ]);
  }
  const now = await db.tx.get([org, id]);
  if (opts.awaitNumber && now && !now.no && !now.rejected) {
    // no server number in time (offline): number it from this device's own series so the receipt
    // can be printed now. Entries that do not need a number at once get the server's when they sync.
    const no = await nextDeviceNo(org, type);
    if (no) {
      await db.transaction('rw', db.tx, db.outbox, async () => {
        await db.tx.update([org, id], { no });
        const item = await db.outbox.where('[org+key]').equals([org, id]).first();
        if (item?.n != null && item.type === 'tx')
          await db.outbox.update(item.n, { payload: { ...item.payload, no } });
      });
    }
  }
  if (!opts.awaitNumber) void syncNow(org, opts.fetcher);
  return (await db.tx.get([org, id]))!;
}

/** Voids an entry (never deletes it). */
export async function voidTx(org: string, id: string, reason = ''): Promise<void> {
  const db = localDb();
  await db.transaction('rw', db.tx, db.outbox, async () => {
    const t = await db.tx.get([org, id]);
    if (!t || t.voided) return;
    await db.tx.put({ ...t, voided: true, voidTs: Date.now() });
    // an entry not yet on the server is sent first and voided right after (both stay in the audit)
    await db.outbox.add({ org, type: 'void', key: id, payload: { id, reason } });
  });
  void syncNow(org);
}

/** Discards an entry the server refused (it never reached the books). */
export async function discardRejected(org: string, id: string): Promise<void> {
  const db = localDb();
  const t = await db.tx.get([org, id]);
  if (t?.rejected) await db.tx.delete([org, id]);
}

/** Sends a refused entry again, for example after recording the purchase that was missing. */
export async function retryRejected(org: string, id: string): Promise<void> {
  const db = localDb();
  const t = await db.tx.get([org, id]);
  if (!t?.rejected) return;
  await db.transaction('rw', db.tx, db.outbox, async () => {
    await db.tx.put({ ...t, rejected: undefined, pending: true });
    await db.outbox.add({
      org,
      type: 'tx',
      key: id,
      payload: {
        id,
        date: t.date,
        ts: t.ts,
        ...(t.no ? { no: t.no } : {}),
        body: { ...(t.body as object), type: t.type } as TxBody,
      },
    });
  });
  void syncNow(org);
}

/** Saves a master record on this device and queues it. Repeated edits before a sync are merged. */
export async function saveRecord<T extends { id: string }>(
  org: string,
  kind: string,
  data: T,
  opts: { deleted?: boolean } = {},
): Promise<void> {
  const db = localDb();
  const key = recordKey(kind, data.id);
  await db.transaction('rw', db.rec, db.outbox, async () => {
    const cur = await db.rec.get([org, kind, data.id]);
    await db.rec.put({
      org,
      kind,
      id: data.id,
      data,
      version: cur?.version ?? 0,
      deleted: !!opts.deleted,
      pending: true,
    });
    const queued = await db.outbox.where('[org+key]').equals([org, key]).first();
    const payload = {
      kind,
      id: data.id,
      data,
      base: queued?.type === 'rec' ? queued.payload.base : cur ? cur.version : null,
      deleted: !!opts.deleted,
    };
    if (queued?.n != null) await db.outbox.update(queued.n, { payload });
    else await db.outbox.add({ org, type: 'rec', key, payload });
  });
  void syncNow(org);
}
