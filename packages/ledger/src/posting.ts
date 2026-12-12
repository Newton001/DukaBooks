import type { Book, IsoDate, Tx, TxBody, TxType } from './types';

/** Document number prefixes, as in the prototype. */
export const PREFIX: Readonly<Record<TxType, string>> = Object.freeze({
  creditnote: 'CN',
  vanclose: 'V',
  openbal: 'OB',
  sale: 'S',
  purchase: 'P',
  expense: 'E',
  receipt: 'R',
  supplierpay: 'SP',
  transfer: 'T',
  adjust: 'A',
  opening: 'O',
  capital: 'C',
  drawings: 'D',
  payroll: 'PR',
  salarypay: 'SA',
  remit: 'RM',
  produce: 'MF',
  cashdiff: 'CD',
  journal: 'J',
});

export function docNumber(type: TxType, seq: number): string {
  return PREFIX[type] + String(seq).padStart(4, '0');
}

export class LedgerError extends Error {
  constructor(
    public readonly code: 'PERIOD_LOCKED' | 'UNBALANCED' | 'INVALID' | 'ALREADY_VOID' | 'NOT_FOUND',
    message: string,
  ) {
    super(message);
    this.name = 'LedgerError';
  }
}

export function isLocked(book: Pick<Book, 'settings'>, date: IsoDate): boolean {
  const l = book.settings.lock;
  return !!l && date <= l;
}

export function assertOpen(book: Pick<Book, 'settings'>, date: IsoDate): void {
  if (isLocked(book, date))
    throw new LedgerError(
      'PERIOD_LOCKED',
      'That date is in a closed period. Open it under Settings first.',
    );
}

export interface PostOptions {
  id: string;
  date: IsoDate;
  ts: number;
}

/**
 * Appends a transaction to a book (mutates the book). Enforces the period lock and balanced journals.
 * The server repeats these checks; see supabase/migrations for the database-side enforcement.
 */
export function post(book: Book, body: TxBody, o: PostOptions): Tx {
  assertOpen(book, o.date);
  if (body.type === 'journal') {
    const dr = body.lines.reduce((a, l) => a + l.dr, 0);
    const cr = body.lines.reduce((a, l) => a + l.cr, 0);
    if (dr !== cr || dr <= 0)
      throw new LedgerError('UNBALANCED', 'Debits and credits must be equal and above 0.');
    if (body.lines.some((l) => !Number.isInteger(l.dr) || !Number.isInteger(l.cr)))
      throw new LedgerError('INVALID', 'Amounts must be whole cents.');
  }
  if (book.tx.some((t) => t.id === o.id)) {
    // idempotent: same id posted twice returns the first
    return book.tx.find((t) => t.id === o.id)!;
  }
  const seq = book.seq + 1;
  book.seq = seq;
  const tx = {
    ...body,
    id: o.id,
    ts: o.ts,
    seq,
    no: docNumber(body.type, seq),
    date: o.date,
  } as Tx;
  book.tx.push(tx);
  return tx;
}

/** Voids a transaction. Entries are never deleted. Voiding inside a locked period is refused. */
export function voidTx(book: Book, id: string, ts: number): Tx {
  const tx = book.tx.find((t) => t.id === id);
  if (!tx) throw new LedgerError('NOT_FOUND', 'Entry not found.');
  if (tx.void) throw new LedgerError('ALREADY_VOID', 'This entry is already voided.');
  assertOpen(book, tx.date);
  tx.void = true;
  tx.voidTs = ts;
  return tx;
}
