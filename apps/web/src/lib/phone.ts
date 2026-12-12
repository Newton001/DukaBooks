/**
 * Kenyan mobile numbers. Accepts 0712 345 678, 712345678, +254 712 345 678, 254712345678 (and 01xx
 * numbers). Returns 2547XXXXXXXX, matching public.normalise_ke_phone() in the database, or null.
 */
export function normaliseKePhone(input: string): string | null {
  const d = input.replace(/\D/g, '');
  if (/^254[17]\d{8}$/.test(d)) return d;
  if (/^0[17]\d{8}$/.test(d)) return '254' + d.slice(1);
  if (/^[17]\d{8}$/.test(d)) return '254' + d;
  return null;
}

/** E.164 form for Supabase Auth: +2547XXXXXXXX */
export const toE164 = (p: string) => '+' + p;

/** 0712 345 678 */
export function displayKePhone(p: string): string {
  const n = normaliseKePhone(p);
  if (!n) return p;
  const local = '0' + n.slice(3);
  return `${local.slice(0, 4)} ${local.slice(4, 7)} ${local.slice(7)}`;
}

/** Safe in-app redirect target: a path on this site, never another domain. */
export function safeNext(next: unknown, fallback = '/home'): string {
  return typeof next === 'string' &&
    next.startsWith('/') &&
    !next.startsWith('//') &&
    !next.startsWith('/\\')
    ? next
    : fallback;
}
