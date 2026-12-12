/**
 * Runtime schemas for everything that crosses the network: transaction bodies and master records.
 * The server parses every pushed entry with these before it touches the database, so a malformed body
 * can never reach the replay that every report depends on. The client uses the same schemas.
 *
 * Money is integer cents. Quantities are finite numbers (goods are sold by the kg or litre).
 */
import { z } from 'zod';

const cents = z.number().int().min(0).max(1e13);
const signedCents = z.number().int().min(-1e13).max(1e13);
const qty = z.number().finite().gt(0).max(1e9);
const signedQty = z.number().finite().min(-1e9).max(1e9);
const id = z.string().min(1).max(64);
const name = z.string().trim().min(1).max(120);
const optText = (n: number) => z.string().max(n).optional();
export const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a date like 2026-12-31');
const pay = z.string().min(1).max(64);
const accCode = z.string().regex(/^\d{4}$/);

const stockLine = z.object({ item: id, qty });
/** Unit prices may be fractional cents (a pack of 3 for KSh 100); totals are rounded per entry. */
const unitPrice = z.number().finite().min(0).max(1e13);
const priceLine = stockLine.extend({ price: unitPrice });
const costLine = stockLine.extend({ cost: unitPrice });

export const payrollLineSchema = z.object({
  emp: id.optional(),
  name,
  gross: cents,
  nssf: cents,
  shif: cents,
  hl: cents,
  taxable: signedCents.optional(),
  tax: cents.optional(),
  paye: cents,
  net: signedCents,
  ernssf: cents,
  erhl: cents,
});

const bodies = [
  z.object({ type: z.literal('opening'), wh: id, lines: z.array(costLine).min(1).max(500) }),
  z.object({ type: z.literal('capital'), pay, amount: cents.positive() }),
  z.object({ type: z.literal('drawings'), pay, amount: cents.positive() }),
  z.object({
    type: z.literal('purchase'),
    wh: id,
    supplier: optText(120),
    pay,
    lines: z.array(costLine).min(1).max(500),
    vref: optText(40),
    vcu: optText(40),
  }),
  z.object({
    type: z.literal('sale'),
    wh: id,
    pay,
    customer: optText(120),
    lines: z.array(priceLine).min(1).max(500),
    inv: z.boolean().optional(),
    due: isoDate.optional(),
    cu: optText(40),
    rep: optText(120),
    note: optText(200),
  }),
  z.object({
    type: z.literal('creditnote'),
    wh: id,
    pay,
    customer: optText(120),
    lines: z.array(priceLine).min(1).max(500),
    empties: z.boolean().optional(),
    ref: optText(40),
    rep: optText(120),
  }),
  z.object({
    type: z.literal('openbal'),
    party: z.enum(['customer', 'supplier']),
    name,
    amount: cents.positive(),
  }),
  z.object({
    type: z.literal('vanclose'),
    van: id,
    to: id,
    rep: optText(120),
    lines: z.array(z.object({ item: id, counted: z.number().finite().min(0) })).max(500),
  }),
  z.object({
    type: z.literal('receipt'),
    customer: name,
    amount: cents,
    wht: cents.optional(),
    pay,
  }),
  z.object({ type: z.literal('supplierpay'), supplier: name, amount: cents.positive(), pay }),
  z.object({
    type: z.literal('expense'),
    cat: z.enum(['rent', 'wages', 'power', 'transport', 'licence', 'airtime', 'other']),
    amount: cents.positive(),
    pay,
    note: optText(140),
    tag: optText(40),
    vcu: optText(40),
  }),
  z.object({
    type: z.literal('transfer'),
    from: id,
    to: id,
    lines: z.array(stockLine).min(1).max(500).optional(),
    item: id.optional(),
    qty: qty.optional(),
    rep: optText(120),
  }),
  z.object({
    type: z.literal('adjust'),
    item: id,
    wh: id,
    qty,
    reason: optText(80),
  }),
  z.object({
    type: z.literal('journal'),
    memo: optText(140),
    lines: z
      .array(z.object({ acc: accCode, dr: cents, cr: cents }))
      .min(2)
      .max(100),
  }),
  z.object({
    type: z.literal('payroll'),
    month: z.string().regex(/^\d{4}-\d{2}$/),
    lines: z.array(payrollLineSchema).min(1).max(1000),
  }),
  z.object({ type: z.literal('salarypay'), amount: cents.positive(), pay }),
  z.object({ type: z.literal('remit'), acc: accCode, amount: cents.positive(), pay }),
  z.object({ type: z.literal('cashdiff'), amount: signedCents, note: optText(140) }),
  z.object({
    type: z.literal('produce'),
    wh: id,
    bom: id.optional(),
    out: id,
    outQty: qty,
    mats: z.array(stockLine).max(200),
    labour: cents.optional(),
    overhead: cents.optional(),
  }),
] as const;

export const txBodySchema = z.discriminatedUnion('type', bodies);

/** An entry as the client sends it: its UUID, date and body. The server assigns seq and number. */
export const txInputSchema = z.object({
  id: z.uuid(),
  date: isoDate,
  ts: z.number().int().positive(),
  /** Set only for entries numbered offline from this device's own series (S-T2-0001). */
  no: z
    .string()
    .regex(/^[A-Z]{1,2}-T\d{1,4}-\d{4,}$/)
    .optional(),
  body: txBodySchema,
});
export type TxInput = z.infer<typeof txInputSchema>;

// ---------------------------------------------------------------------------------------------
// Master records: synced with a version number, last write wins, conflicts shown to the user.
// ---------------------------------------------------------------------------------------------
const packSchema = z.object({ name: z.string().trim().min(1).max(40), qty, price: cents });

export const recordSchemas = {
  item: z.object({
    id,
    name,
    unit: z.string().trim().min(1).max(20),
    code: optText(30),
    sell: cents,
    buy: cents.optional(),
    reorder: z.number().finite().min(0),
    packs: z.array(packSchema).max(20),
    vat: z.enum(['', 'std', 'red', 'zero', 'exempt']).optional(),
    cat: optText(64),
    raw: z.boolean().optional(),
    container: z.boolean().optional(),
    prices: z.record(z.string(), cents).optional(),
  }),
  warehouse: z.object({
    id,
    name: z.string().trim().min(1).max(40),
    van: z.boolean().optional(),
    rep: optText(120),
  }),
  account: z.object({
    id: accCode,
    code: accCode,
    name: z.string().trim().min(1).max(60),
    type: z.enum(['ca', 'fa', 'cl', 'll', 'eq', 'inc', 'cos', 'exp']),
    dep: z.boolean().optional(),
  }),
  payacc: z.object({ id, name: z.string().trim().min(1).max(30), code: accCode }),
  category: z.object({ id, name: z.string().trim().min(1).max(40), inc: accCode, cos: accCode }),
  contact: z.object({
    id,
    name: z.string().trim().min(1).max(60),
    phone: optText(20),
    pin: optText(11),
    email: optText(120),
    role: z.enum(['customer', 'supplier', 'both']),
    limit: cents,
    terms: z.number().int().min(0).max(365),
    tier: optText(64),
    ic: z.boolean().optional(),
  }),
  employee: z.object({
    id,
    name: z.string().trim().min(1).max(60),
    title: optText(40),
    gross: cents,
    allow: cents,
    phone: optText(20),
    pin: optText(11),
    idno: optText(20),
    nssf: optText(20),
    sha: optText(20),
    active: z.boolean(),
  }),
  bom: z.object({
    id,
    out: id,
    outQty: qty,
    comps: z.array(stockLine).min(1).max(100),
    labour: cents,
    overhead: cents,
  }),
  note: z.object({
    id,
    text: z.string().trim().min(1).max(200),
    due: z.union([isoDate, z.literal('')]),
    contact: optText(60),
    done: z.boolean(),
    created: isoDate,
  }),
  quote: z.object({
    id,
    no: z.string().max(20),
    date: isoDate,
    customer: name,
    lines: z.array(priceLine).min(1).max(500),
    note: optText(140),
    inv: optText(40),
  }),
  shift: z.object({
    id,
    cashier: z.string().trim().min(1).max(60),
    float: cents,
    ts: z.number().int().positive(),
    wh: optText(64),
    /** the till (device) this shift belongs to */
    device: optText(64),
    close: z
      .object({ ts: z.number().int(), counted: cents, expected: signedCents, diff: signedCents })
      .nullable(),
  }),
  rep: z.object({ id, name: z.string().trim().min(1).max(40) }),
  tier: z.object({ id, name: z.string().trim().min(1).max(40) }),
} as const;

export type RecordKind = keyof typeof recordSchemas;
export const RECORD_KINDS = Object.keys(recordSchemas) as RecordKind[];
export type RecordOf<K extends RecordKind> = z.infer<(typeof recordSchemas)[K]>;

export type Contact = RecordOf<'contact'>;
export type Employee = RecordOf<'employee'>;
export type Bom = RecordOf<'bom'>;
export type Note = RecordOf<'note'>;
export type Quote = RecordOf<'quote'>;
export type Shift = RecordOf<'shift'>;
export type Rep = RecordOf<'rep'>;
export type Tier = RecordOf<'tier'>;

export function parseRecord<K extends RecordKind>(kind: K, data: unknown): RecordOf<K> {
  return recordSchemas[kind].parse(data) as RecordOf<K>;
}
