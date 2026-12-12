/**
 * Monthly payroll calculation, ported from the prototype's payCalc. The rates are never hard-coded:
 * they come from the effective-dated statutory_rates table (supabase/migrations), where each row
 * records its official source. A run cannot be calculated while any rate is missing.
 *
 * Amounts are integer cents. Percentages are plain numbers (6 means 6%).
 */
import { roundCents } from './format';
import type { Cents, PayrollLine } from './types';

export interface PayrollRates {
  /** monthly personal relief */
  relief: Cents;
  /** bands as [width in cents or null for "the rest", percent] */
  bands: [Cents | null, number][];
  nssf: { employee: number; employer: number; lel: Cents; uel: Cents };
  shif: { rate: number; min: Cents };
  housing: { employee: number; employer: number };
  /** which deductions reduce taxable pay */
  deductible: { nssf: boolean; shif: boolean; housing: boolean };
}

export type PayrollRateCode = 'PAYE_BANDS' | 'PAYE_RELIEF' | 'NSSF' | 'SHIF' | 'HOUSING_LEVY';

/** Builds the rate set from statutory_rates values; lists the codes still missing. */
export function payrollRates(
  values: Partial<Record<PayrollRateCode, unknown>>,
): { rates: PayrollRates | null; missing: PayrollRateCode[] } {
  const missing = (
    ['PAYE_BANDS', 'PAYE_RELIEF', 'NSSF', 'SHIF', 'HOUSING_LEVY'] as PayrollRateCode[]
  ).filter((k) => values[k] == null);
  if (missing.length) return { rates: null, missing };
  const bands = values.PAYE_BANDS as { bands: [Cents | null, number][] };
  const relief = values.PAYE_RELIEF as { monthly: Cents };
  const nssf = values.NSSF as PayrollRates['nssf'] & { deductible?: boolean };
  const shif = values.SHIF as PayrollRates['shif'] & { deductible?: boolean };
  const hl = values.HOUSING_LEVY as PayrollRates['housing'] & { deductible?: boolean };
  return {
    rates: {
      relief: relief.monthly,
      bands: bands.bands,
      nssf: { employee: nssf.employee, employer: nssf.employer, lel: nssf.lel, uel: nssf.uel },
      shif: { rate: shif.rate, min: shif.min },
      housing: { employee: hl.employee, employer: hl.employer },
      deductible: {
        nssf: nssf.deductible !== false,
        shif: shif.deductible !== false,
        housing: hl.deductible !== false,
      },
    },
    missing: [],
  };
}

/** One employee's month: statutory deductions, PAYE and net pay. */
export function payCalc(
  grossIn: Cents,
  r: PayrollRates,
): Omit<PayrollLine, 'emp' | 'name'> & { taxable: Cents; tax: Cents } {
  const gross = roundCents(grossIn);
  const pens = Math.min(gross, r.nssf.uel);
  const nssf = roundCents((pens * r.nssf.employee) / 100);
  const ernssf = roundCents((pens * r.nssf.employer) / 100);
  const shif = gross > 0 ? roundCents(Math.max(r.shif.min, (gross * r.shif.rate) / 100)) : 0;
  const hl = roundCents((gross * r.housing.employee) / 100);
  const erhl = roundCents((gross * r.housing.employer) / 100);
  const taxable =
    gross -
    (r.deductible.nssf ? nssf : 0) -
    (r.deductible.shif ? shif : 0) -
    (r.deductible.housing ? hl : 0);
  let tax = 0;
  let rem = Math.max(0, taxable);
  for (const [width, pct] of r.bands) {
    if (rem <= 0) break;
    const x = width == null ? rem : Math.min(rem, width);
    tax += (x * pct) / 100;
    rem -= x;
  }
  tax = roundCents(tax);
  const paye = Math.max(0, tax - r.relief);
  return {
    gross,
    nssf,
    shif,
    hl,
    taxable,
    tax,
    paye,
    net: gross - nssf - shif - hl - paye,
    ernssf,
    erhl,
  };
}

export interface PayEmployee {
  id: string;
  name: string;
  gross: Cents;
  allow: Cents;
  active: boolean;
}

/** The lines of a pay run: active employees with pay above 0 (gross plus allowances). */
export function payRows(emps: readonly PayEmployee[], r: PayrollRates): PayrollLine[] {
  return emps
    .filter((e) => e.active !== false && e.gross + (e.allow || 0) > 0)
    .map((e) => ({ ...payCalc(e.gross + (e.allow || 0), r), emp: e.id, name: e.name }));
}
