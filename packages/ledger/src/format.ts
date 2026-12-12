import type { Cents, IsoDate } from './types';

/** Round a (possibly fractional) cent value to whole cents. Half away from zero, like the prototype's r2. */
export function roundCents(x: number): Cents {
  const r = Math.round(Math.abs(x)) * Math.sign(x);
  return r === 0 ? 0 : r;
}

/** KSh (decimal shillings, as typed by a user) to integer cents. */
export function toCents(ksh: number): Cents {
  return roundCents(ksh * 100);
}

/** Integer cents to decimal shillings, for display only. */
export function toKsh(c: Cents): number {
  return c / 100;
}

const r2 = (x: number) => Math.round(x * 100) / 100;

/** Plain number with up to 2 decimals and thousands separators (prototype n2). Takes shillings. */
export function n2(ksh: number): string {
  return r2(ksh).toLocaleString('en-KE', { maximumFractionDigits: 2 });
}

/** n2 for a cent amount. */
export function c2(c: number): string {
  return n2(c / 100);
}

/** Quantity format (prototype qf). */
export function qf(x: number): string {
  return String(r2(x));
}

/** Whole shillings with currency (prototype fmt). Takes cents. */
export function fmt(c: number): string {
  const n = Math.round(c / 100);
  return (n < 0 ? '-' : '') + 'KSh ' + Math.abs(n).toLocaleString('en-KE');
}

/** Debit/credit balance label. Takes cents. */
export function dc(c: number): string {
  const v = c / 100;
  return n2(Math.abs(v)) + (v < -0.004 ? ' Cr' : ' Dr');
}

// ---------- calendar dates (time-zone free: an IsoDate is a calendar date, not an instant) ----------

const pad = (n: number) => (n < 10 ? '0' : '') + n;

function utcOf(s: IsoDate): Date {
  const [y, m, d] = s.split('-').map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d));
}

function isoOfUtc(d: Date): IsoDate {
  return d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate());
}

export function addDays(s: IsoDate, n: number): IsoDate {
  const d = utcOf(s);
  d.setUTCDate(d.getUTCDate() + n);
  return isoOfUtc(d);
}

export function daysBetween(a: IsoDate, b: IsoDate): number {
  return Math.round((utcOf(b).getTime() - utcOf(a).getTime()) / 864e5);
}

/** "12 Nov" */
export function label(s: IsoDate): string {
  return utcOf(s).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
}

/** "2026-11" -> "Nov 2026" */
export function mname(ym: string): string {
  const [y, m] = ym.split('-').map(Number) as [number, number];
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString('en-GB', {
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

/** Return date for a monthly KRA return: the 20th of the following month. "2026-11" -> "20 Dec 2026" */
export function dueOn(ym: string): string {
  const [y, m] = ym.split('-').map(Number) as [number, number];
  return new Date(Date.UTC(y, m, 20)).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

/** Calendar date of an instant in a time zone. */
export function isoDateAt(ts: number, timeZone: string): IsoDate {
  const p = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date(ts));
  const g = (t: string) => p.find((x) => x.type === t)?.value ?? '';
  return `${g('year')}-${g('month')}-${g('day')}`;
}

/** "25 Nov 2026, 08:00" */
export function stamp(ts: number, timeZone: string): string {
  return new Date(ts).toLocaleString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZone,
  });
}
