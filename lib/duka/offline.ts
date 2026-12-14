'use client'
import type { Book, RecordData } from './types'
import { PFX } from './engine'

/* Offline support for the owner's books.
   The device keeps two copies per business: `base`, the last version the server
   confirmed, and `local`, which includes changes made while offline. When the
   connection returns, local changes are saved; if another device saved in the
   meantime, the offline changes are merged onto the server's newer copy. */

export class OfflineError extends Error {
  constructor() {
    super('You are offline. Changes are kept on this device and will sync when you are back online.')
    this.name = 'OfflineError'
  }
}
export const isOffline = (e: unknown) =>
  e instanceof OfflineError || (e instanceof TypeError && /fetch|network|load failed/i.test(e.message))

export type Cached = {
  base: { book: Book; revision: number }
  local: Book
  pending: boolean
  savedAt: number
}

const DB = 'duka-offline',
  STORE = 'books'
function open(): Promise<IDBDatabase> {
  return new Promise((ok, fail) => {
    const r = indexedDB.open(DB, 1)
    r.onupgradeneeded = () => r.result.createObjectStore(STORE)
    r.onsuccess = () => ok(r.result)
    r.onerror = () => fail(r.error)
  })
}
async function run<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest): Promise<T> {
  const db = await open()
  return new Promise((ok, fail) => {
    const t = db.transaction(STORE, mode)
    const r = fn(t.objectStore(STORE))
    t.oncomplete = () => {
      db.close()
      ok(r.result as T)
    }
    t.onerror = () => {
      db.close()
      fail(t.error)
    }
  })
}
export const readCache = (key: string) => run<Cached | undefined>('readonly', (s) => s.get(key)).catch(() => undefined)
export const writeCache = (key: string, v: Cached) => run('readwrite', (s) => s.put(v, key)).catch(() => undefined)
export const clearCache = () => run('readwrite', (s) => s.clear()).catch(() => undefined)

const LISTS = [
  'tx',
  'items',
  'whs',
  'contacts',
  'emps',
  'boms',
  'notes',
  'shifts',
  'held',
  'quotes',
  'coa',
  'payaccs',
  'reps',
  'tiers',
  'cats',
  'laybys',
  'recurring',
  'recs',
  'agreements',
  'porders',
  'recurringExp',
  'yearEnds',
]
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
const keyOf = (x: RecordData) => x?.id ?? x?.code ?? JSON.stringify(x)

/** Three-way merge: apply what changed between `base` and `local` onto `server`.
    A record changed on both sides keeps the server's version and counts as a conflict. */
export function rebase(server: Book, base: Book, local: Book): { book: Book; conflicts: number; added: number } {
  const out: Book = structuredClone(server)
  let conflicts = 0,
    added = 0
  for (const k of LISTS) {
    const b = new Map<string, RecordData>(((base as any)[k] || []).map((x: RecordData) => [keyOf(x), x]))
    const l = new Map<string, RecordData>(((local as any)[k] || []).map((x: RecordData) => [keyOf(x), x]))
    const list: RecordData[] = ((out as any)[k] ||= [])
    const index = () => new Map(list.map((x, i) => [keyOf(x), i]))
    let at = index()
    for (const [id, x] of l) {
      if (!b.has(id)) {
        if (!at.has(id)) {
          list.push(structuredClone(x))
          added++
        }
      } else if (!same(b.get(id), x)) {
        const i = at.get(id)
        if (i === undefined) conflicts++
        else if (same(list[i], b.get(id))) list[i] = structuredClone(x)
        else if (!same(list[i], x)) conflicts++
      }
    }
    for (const [id, x] of b) {
      if (l.has(id)) continue
      const i = at.get(id)
      if (i === undefined) continue
      if (same(list[i], x)) {
        list.splice(i, 1)
        at = index()
      } else conflicts++
    }
  }
  if (!same(base.settings, local.settings)) {
    if (same(server.settings, base.settings)) out.settings = structuredClone(local.settings)
    else if (!same(server.settings, local.settings)) conflicts++
  }
  for (const k of ['shop', 'logo'] as const)
    if (!same((base as any)[k], (local as any)[k]) && same((server as any)[k], (base as any)[k])) (out as any)[k] = (local as any)[k]

  // Records numbered offline can clash with numbers another device used: renumber the offline ones.
  const baseIds = new Set(base.tx.map((t) => t.id))
  const used = new Set<string>()
  let seq = Math.max(num(server.seq), num(local.seq))
  for (const t of out.tx) if (baseIds.has(t.id) || !local.tx.some((x) => x.id === t.id)) used.add(t.no)
  for (const t of out.tx) {
    if (baseIds.has(t.id) || !local.tx.some((x) => x.id === t.id)) continue
    if (used.has(t.no)) {
      seq++
      t.no = (PFX[t.type] || 'T') + String(seq).padStart(4, '0')
    }
    used.add(t.no)
  }
  out.seq = seq
  return { book: out, conflicts, added }
}
const num = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : 0)

/* The staff till keeps a small queue of sales made offline. Each has its own
   request id, and the server ignores a repeat of the same id, so retrying is safe. */
export type QueuedSale = { requestId: string; lines: { item: string; qty: number }[]; wh: string; pay: string; at: number; total: number }
const qKey = (user: string, business: string) => `duka-queue:${user}:${business}`
export function readQueue(user: string, business: string): QueuedSale[] {
  try {
    return JSON.parse(localStorage.getItem(qKey(user, business)) || '[]')
  } catch {
    return []
  }
}
export function writeQueue(user: string, business: string, q: QueuedSale[]) {
  try {
    if (q.length) localStorage.setItem(qKey(user, business), JSON.stringify(q))
    else localStorage.removeItem(qKey(user, business))
  } catch {}
}
