/**
 * Domain types for the Duka Books ledger.
 *
 * Money: every money field is an integer number of cents (KES by default). Quantities are plain
 * numbers because goods are sold by the kg or the litre. Dates are ISO calendar dates (YYYY-MM-DD)
 * in the organisation's time zone. Timestamps are epoch milliseconds.
 */

export type Cents = number;
export type IsoDate = string;
export type AccountCode = string;

/** cash | mpesa | bank | an added payment account id | credit */
export type PayMethod = string;

export type AccountType = 'ca' | 'fa' | 'cl' | 'll' | 'eq' | 'inc' | 'cos' | 'exp';

export interface CustomAccount {
  code: AccountCode;
  name: string;
  type: AccountType;
  /** expense accounts only: a non-cash cost added back in the cash flow statement */
  dep?: boolean;
}

export interface PaymentAccount {
  id: string;
  name: string;
  code: AccountCode;
}

export interface Category {
  id: string;
  name: string;
  inc: AccountCode;
  cos: AccountCode;
}

export interface Pack {
  name: string;
  qty: number;
  price: Cents;
}

export type VatClass = '' | 'std' | 'red' | 'zero' | 'exempt';

export interface Item {
  id: string;
  name: string;
  unit: string;
  code?: string;
  sell: Cents;
  buy?: Cents;
  reorder: number;
  packs: Pack[];
  vat?: VatClass;
  cat?: string;
  raw?: boolean;
  container?: boolean;
  prices?: Record<string, Cents>;
}

export interface Warehouse {
  id: string;
  name: string;
  van?: boolean;
  rep?: string;
}

export type ExpenseCat = 'rent' | 'wages' | 'power' | 'transport' | 'licence' | 'airtime' | 'other';

export interface Settings {
  tax?: 'none' | 'tot' | 'vat';
  /** percentages, e.g. 16 */
  vatRate?: number;
  vatRed?: number;
  totRate?: number;
  pexc?: boolean;
  pin?: string;
  phone?: string;
  address?: string;
  /** period lock: entries dated on or before this date are refused */
  lock?: IsoDate;
}

interface TxBase {
  id: string;
  no: string;
  date: IsoDate;
  /** when it was recorded (epoch ms) */
  ts: number;
  /** per-org sequence used for numbering and stable ordering within a day */
  seq: number;
  void?: boolean;
  voidTs?: number;
}

export interface StockLine {
  item: string;
  qty: number;
}
export interface CostLine extends StockLine {
  cost: Cents;
}
export interface PriceLine extends StockLine {
  price: Cents;
}

export interface PayrollLine {
  emp?: string;
  name: string;
  gross: Cents;
  nssf: Cents;
  shif: Cents;
  hl: Cents;
  taxable?: Cents;
  tax?: Cents;
  paye: Cents;
  net: Cents;
  ernssf: Cents;
  erhl: Cents;
}

export interface JournalLineInput {
  acc: AccountCode;
  dr: Cents;
  cr: Cents;
}

export type TxBody =
  | { type: 'opening'; wh: string; lines: CostLine[] }
  | { type: 'capital'; pay: PayMethod; amount: Cents }
  | { type: 'drawings'; pay: PayMethod; amount: Cents }
  | {
      type: 'purchase';
      wh: string;
      supplier?: string;
      pay: PayMethod;
      lines: CostLine[];
      vref?: string;
      vcu?: string;
    }
  | {
      type: 'sale';
      wh: string;
      pay: PayMethod;
      customer?: string;
      lines: PriceLine[];
      inv?: boolean;
      due?: IsoDate;
      cu?: string;
      rep?: string;
      note?: string;
    }
  | {
      type: 'creditnote';
      wh: string;
      pay: PayMethod;
      customer?: string;
      lines: PriceLine[];
      empties?: boolean;
      ref?: string;
      rep?: string;
    }
  | { type: 'openbal'; party: 'customer' | 'supplier'; name: string; amount: Cents }
  | {
      type: 'vanclose';
      van: string;
      to: string;
      rep?: string;
      lines: { item: string; counted: number }[];
    }
  | { type: 'receipt'; customer: string; amount: Cents; wht?: Cents; pay: PayMethod }
  | { type: 'supplierpay'; supplier: string; amount: Cents; pay: PayMethod }
  | {
      type: 'expense';
      cat: ExpenseCat;
      amount: Cents;
      pay: PayMethod;
      note?: string;
      tag?: string;
      vcu?: string;
    }
  | {
      type: 'transfer';
      from: string;
      to: string;
      lines?: StockLine[];
      item?: string;
      qty?: number;
      rep?: string;
    }
  | { type: 'adjust'; item: string; wh: string; qty: number; reason?: string }
  | { type: 'journal'; memo?: string; lines: JournalLineInput[] }
  | { type: 'payroll'; month: string; lines: PayrollLine[] }
  | { type: 'salarypay'; amount: Cents; pay: PayMethod }
  | { type: 'remit'; acc: AccountCode; amount: Cents; pay: PayMethod }
  | { type: 'cashdiff'; amount: Cents; note?: string }
  | {
      type: 'produce';
      wh: string;
      bom?: string;
      out: string;
      outQty: number;
      mats: StockLine[];
      labour?: Cents;
      overhead?: Cents;
    };

export type TxType = TxBody['type'];
export type Tx = TxBase & TxBody;
export type TxOf<T extends TxType> = TxBase & Extract<TxBody, { type: T }>;

export interface Book {
  shop: string;
  items: Item[];
  whs: Warehouse[];
  tx: Tx[];
  coa: CustomAccount[];
  payaccs: PaymentAccount[];
  cats: Category[];
  settings: Settings;
  /** last used document sequence number */
  seq: number;
}

/** One balanced entry in the journal. Amounts are integer cents. */
export interface JournalEntry {
  txId: string;
  date: IsoDate;
  no: string;
  memo: string;
  lines: { acc: AccountCode; dr: Cents; cr: Cents }[];
}

export type MoveKind =
  'opening' | 'purchase' | 'sale' | 'creditnote' | 'transfer' | 'adjust' | 'produce';

export interface StockMove {
  k: MoveKind;
  date: IsoDate;
  no: string;
  item: string;
  wh: string;
  w2?: string;
  q: number;
  /** unit cost in cents (may be fractional) */
  cost: number;
  /** weighted average unit cost after the move, in cents */
  avg: number;
  p?: string;
}

export interface AgeEntry {
  date: IsoDate;
  amt: Cents;
}

export interface Derived {
  total: Cents;
  cogs?: Cents;
  net?: Cents;
  mat?: Cents;
  conv?: Cents;
  /** cost per unit produced, in cents (fractional) */
  unit?: number;
}

export interface ReplayResult {
  /** stock[item][warehouse] = quantity */
  stock: Record<string, Record<string, number>>;
  /** weighted average unit cost in cents (fractional) */
  avg: Record<string, number>;
  /** total quantity across all locations */
  qty: Record<string, number>;
  J: JournalEntry[];
  deb: Record<string, Cents>;
  cred: Record<string, Cents>;
  debQ: Record<string, AgeEntry[]>;
  credQ: Record<string, AgeEntry[]>;
  der: Record<string, Derived>;
  moves: StockMove[];
}
