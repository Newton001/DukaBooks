'use client';
import Dexie, { type Table } from 'dexie';
import type { CheckCode } from '@duka/ledger';
import type { OrgRow, RecordRow, TxRow } from '../books/assemble';
import type { PushRecord, PushTx, PushVoid, RateRow, SyncCode } from '../books/protocol';

/**
 * The device's copy of each business it has opened: entries, master records, an outbox of changes
 * not yet on the server, and small settings (sync cursor, device number series, notices).
 * Everything is keyed by organisation, so several businesses can live on one phone.
 */
export interface LocalTx extends TxRow {
  org: string;
  /** made on this device and not yet accepted by the server */
  pending?: boolean;
  /** the server refused it; it is kept out of the books until fixed or discarded */
  rejected?: { code: CheckCode | SyncCode; params?: Record<string, string | number> };
}

export interface LocalRec extends RecordRow {
  org: string;
  pending?: boolean;
}

export type OutItem =
  | { n?: number; org: string; type: 'tx'; key: string; payload: PushTx }
  | { n?: number; org: string; type: 'void'; key: string; payload: PushVoid }
  | { n?: number; org: string; type: 'rec'; key: string; payload: PushRecord };

export interface Meta {
  org: string;
  key: string;
  value: unknown;
}

export interface Notice {
  id: string;
  kind: 'conflict' | 'rejected' | 'record-refused';
  at: number;
  /** what it is about, e.g. a product name or an entry number */
  subject: string;
  code?: string;
  params?: Record<string, string | number>;
  txId?: string;
}

export interface OrgCache {
  org: OrgRow & { id: string };
  rates: RateRow[];
}

class LocalDb extends Dexie {
  tx!: Table<LocalTx, [string, string]>;
  rec!: Table<LocalRec, [string, string, string]>;
  outbox!: Table<OutItem, number>;
  meta!: Table<Meta, [string, string]>;

  constructor() {
    super('duka-books');
    this.version(1).stores({
      tx: '[org+id], org',
      rec: '[org+kind+id], [org+kind], org',
      outbox: '++n, org, [org+key]',
      meta: '[org+key], org',
    });
  }
}

let instance: LocalDb | null = null;
export function localDb(): LocalDb {
  instance ??= new LocalDb();
  return instance;
}

export async function getMeta<T>(org: string, key: string): Promise<T | undefined> {
  return (await localDb().meta.get([org, key]))?.value as T | undefined;
}

export async function setMeta(org: string, key: string, value: unknown): Promise<void> {
  await localDb().meta.put({ org, key, value });
}

/** This browser's device id (one per installation, shared by all businesses on it). */
export async function deviceId(): Promise<string> {
  const have = await getMeta<string>('*', 'device');
  if (have) return have;
  const id = crypto.randomUUID();
  await setMeta('*', 'device', id);
  return id;
}
