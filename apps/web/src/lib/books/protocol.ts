/**
 * The sync protocol between a device and POST /api/sync. One round trip pushes what the device
 * queued (entries, voids, master records) and pulls everything that changed since its cursor.
 */
import type { CheckCode, TxBody } from '@duka/ledger';
import type { OrgRow, RecordRow, TxRow } from './assemble';

export interface PushTx {
  id: string;
  date: string;
  ts: number;
  /** offline number from this device's series, e.g. S-T2-0001 */
  no?: string;
  body: TxBody;
}

export interface PushVoid {
  id: string;
  reason?: string;
}

export interface PushRecord {
  kind: string;
  id: string;
  data: unknown;
  /** the version this edit started from; null for a new record */
  base: number | null;
  deleted?: boolean;
}

export interface SyncRequest {
  org: string;
  device: string;
  deviceLabel?: string;
  since: number;
  tx?: PushTx[];
  voids?: PushVoid[];
  records?: PushRecord[];
}

/** Server-side reasons on top of the ledger's own checks. */
export type SyncCode =
  | CheckCode
  | 'INVALID'
  | 'FORBIDDEN'
  | 'BAD_NUMBER'
  | 'ALREADY_VOID'
  | 'NOT_FOUND'
  | 'DUPLICATE_ID'
  | 'SERVER';

export type TxResult =
  | { id: string; ok: true; no: string; seq: number }
  | { id: string; ok: false; code: SyncCode; params?: Record<string, string | number> };

export type VoidResult = { id: string; ok: true } | { id: string; ok: false; code: SyncCode };

export type RecordResult =
  | {
      kind: string;
      id: string;
      ok: true;
      version: number;
      conflict: boolean;
      replaced?: { data: unknown; version: number; updated_at: string } | null;
    }
  | { kind: string; id: string; ok: false; code: SyncCode };

export interface RateRow {
  code: string;
  value: unknown;
  valid_from: string;
  valid_to: string | null;
  source_title: string;
  source_url: string;
  verified_on: string;
}

export interface SyncResponse {
  device: { code: number };
  results: { tx: TxResult[]; voids: VoidResult[]; records: RecordResult[] };
  pull: {
    tx: TxRow[];
    records: RecordRow[];
    rev: number;
    more: boolean;
  };
  org: OrgRow & { id: string };
  rates: RateRow[];
  /** the server could not write the journal projection (reports on the device are unaffected) */
  projection?: 'ok' | 'skipped';
}

/** The rate value in force on a date, from the statutory_rates rows. */
export function rateOn<T = unknown>(rates: readonly RateRow[], code: string, on: string): T | null {
  const r = rates.find(
    (x) => x.code === code && x.valid_from <= on && (x.valid_to == null || x.valid_to >= on),
  );
  return (r?.value as T) ?? null;
}
