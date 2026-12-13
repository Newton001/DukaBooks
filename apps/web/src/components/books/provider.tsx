'use client';
import { buildChart, replay, type Chart, type ReplayResult } from '@duka/ledger';
import { useLiveQuery } from 'dexie-react-hooks';
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { assembleBook, type Assembled, type OrgRow } from '@/lib/books/assemble';
import { rateOn, type RateRow } from '@/lib/books/protocol';
import { deviceId, localDb, type LocalTx, type Notice, type OrgCache } from '@/lib/local/db';
import { onSyncState, syncNow, type SyncState } from '@/lib/local/sync';

export interface SessionInfo {
  orgId: string;
  role: string;
  permissions: string[];
  userName: string;
  timeZone: string;
  org: OrgRow & { id: string };
}

export interface Books extends Assembled {
  org: OrgRow & { id: string };
  orgId: string;
  chart: Chart;
  R: ReplayResult;
  rates: RateRow[];
  today: string;
  timeZone: string;
  role: string;
  userName: string;
  can: (perm: string) => boolean;
  /** a module is switched on in Settings */
  on: (mod: string) => boolean;
  sync: SyncState;
  pending: number;
  notices: Notice[];
  rejected: LocalTx[];
  /** the device has loaded this business at least once */
  ready: boolean;
  /** this browser's device id */
  device: string;
}

const Ctx = createContext<Books | null>(null);

export function useBooks(): Books {
  const v = useContext(Ctx);
  if (!v) throw new Error('useBooks outside BooksProvider');
  return v;
}

function todayIn(tz: string): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(new Date());
}

const SYNC_EVERY_MS = 20_000;

export function BooksProvider({
  session,
  children,
}: {
  session: SessionInfo;
  children: ReactNode;
}) {
  const org = session.orgId;
  const db = localDb();
  const txRows = useLiveQuery(() => db.tx.where('org').equals(org).toArray(), [org]);
  const recRows = useLiveQuery(() => db.rec.where('org').equals(org).toArray(), [org]);
  const cache = useLiveQuery(
    async () => (await db.meta.get([org, 'org']))?.value as OrgCache | undefined,
    [org],
  );
  const cursor = useLiveQuery(async () => (await db.meta.get([org, 'cursor']))?.value, [org]);
  const notices = useLiveQuery(
    async () => ((await db.meta.get([org, 'notices']))?.value as Notice[] | undefined) ?? [],
    [org],
  );
  const pending = useLiveQuery(() => db.outbox.where('org').equals(org).count(), [org]) ?? 0;
  const [sync, setSync] = useState<SyncState>({ status: 'idle' });
  const [today, setToday] = useState(() => todayIn(session.timeZone));
  const [device, setDevice] = useState('');
  useEffect(() => {
    void deviceId().then(setDevice);
  }, []);

  useEffect(() => onSyncState((o, s) => o === org && setSync(s)), [org]);
  useEffect(() => {
    void syncNow(org);
    const tick = () => {
      setToday(todayIn(session.timeZone));
      if (document.visibilityState === 'visible') void syncNow(org);
    };
    const id = setInterval(tick, SYNC_EVERY_MS);
    const online = () => void syncNow(org);
    window.addEventListener('online', online);
    document.addEventListener('visibilitychange', tick);
    return () => {
      clearInterval(id);
      window.removeEventListener('online', online);
      document.removeEventListener('visibilitychange', tick);
    };
  }, [org, session.timeZone]);

  const orgRow = cache?.org ?? session.org;
  const rates = useMemo(() => cache?.rates ?? [], [cache]);

  const assembled = useMemo(() => {
    const vat = rateOn<{ rate: number }>(rates, 'VAT_STD', today)?.rate;
    const tot = rateOn<{ rate: number }>(rates, 'TOT', today)?.rate;
    return assembleBook(
      orgRow,
      recRows ?? [],
      (txRows ?? []).filter((t) => !t.rejected),
      { vat, tot },
    );
  }, [orgRow, recRows, txRows, rates, today]);

  const chart = useMemo(() => buildChart(assembled.book), [assembled.book]);
  const R = useMemo(() => replay(assembled.book, { chart }), [assembled.book, chart]);
  const rejected = useMemo(() => (txRows ?? []).filter((t) => t.rejected), [txRows]);

  const value = useMemo<Books>(() => {
    const perms = new Set(session.permissions);
    const off = orgRow.settings?.off ?? {};
    return {
      ...assembled,
      org: orgRow,
      orgId: org,
      chart,
      R,
      rates,
      today,
      timeZone: session.timeZone,
      role: session.role,
      userName: session.userName,
      can: (p) => perms.has(p),
      on: (m) => !off[m],
      sync,
      pending,
      notices: notices ?? [],
      rejected,
      ready: !!device && cursor !== undefined && txRows !== undefined && recRows !== undefined,
      device,
    };
  }, [
    assembled,
    orgRow,
    org,
    chart,
    R,
    rates,
    today,
    session,
    sync,
    pending,
    notices,
    rejected,
    cursor,
    txRows,
    recRows,
    device,
  ]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
