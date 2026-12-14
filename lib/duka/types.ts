/* Source-compatible Duka Books v2 documents deliberately retain extension fields. */
export type RecordData = { [key: string]: any }
export type Item = RecordData & {
  id: string
  name: string
  unit: string
  sell: number
  reorder: number
  packs: RecordData[]
}
export type Transaction = RecordData & { id: string; type: string; date: string; no: string; ts: number }
export type Book = RecordData & {
  shop: string
  sample: boolean
  seq: number
  settings: RecordData
  items: Item[]
  whs: RecordData[]
  tx: Transaction[]
  contacts: RecordData[]
  emps: RecordData[]
  boms: RecordData[]
  notes: RecordData[]
  shifts: RecordData[]
  held: RecordData[]
  quotes: RecordData[]
  coa: RecordData[]
  payaccs: RecordData[]
  reps: RecordData[]
  tiers: RecordData[]
  cats: RecordData[]
}
export type Replay = {
  stock: RecordData
  avg: RecordData
  qty: RecordData
  J: RecordData[]
  deb: RecordData
  cred: RecordData
  debQ: RecordData
  credQ: RecordData
  der: RecordData
  moves: RecordData[]
  layPaid: RecordData
  loans: RecordData
}
export type ModuleProps = {
  book: Book
  R: Replay
  mutate: (change: (draft: Book) => void, message?: string) => Promise<void>
  replace: (book: Book) => Promise<void>
  go: (module: string, options?: RecordData) => void
  busy: boolean
  notify: (message: string) => void
  businessId?: string
}
export type Report = RecordData & {
  cols: { t: string; a?: string }[]
  rows: { k?: string; c: (string | number)[] }[]
  sub?: string
}
