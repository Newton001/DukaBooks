import { describe, expect, it } from 'vitest';
import enMain from '../messages/en.json';
import enBooks from '../messages/en.books.json';
import swMain from '../messages/sw.json';
import swBooks from '../messages/sw.books.json';
import { displayKePhone, normaliseKePhone, safeNext } from '../src/lib/phone';

describe('Kenyan phone numbers', () => {
  it.each([
    ['0712 345 678', '254712345678'],
    ['712345678', '254712345678'],
    ['+254 712-345-678', '254712345678'],
    ['254112345678', '254112345678'],
    ['0112345678', '254112345678'],
  ])('%s -> %s', (a, b) => expect(normaliseKePhone(a)).toBe(b));

  it.each(['12345', '0812345678', '25471234567', '', '+1 202 555 0100'])('rejects %s', (a) =>
    expect(normaliseKePhone(a)).toBeNull(),
  );

  it('displays the local form', () => expect(displayKePhone('254712345678')).toBe('0712 345 678'));
});

describe('safeNext', () => {
  it('keeps same-site paths only', () => {
    expect(safeNext('/settings/people')).toBe('/settings/people');
    expect(safeNext('//evil.com')).toBe('/home');
    expect(safeNext('/\\evil.com')).toBe('/home');
    expect(safeNext('https://evil.com')).toBe('/home');
    expect(safeNext(undefined)).toBe('/home');
  });
});

const en = { ...enMain, b: enBooks };
const sw = { ...swMain, b: swBooks };

describe('translations', () => {
  const keys = (o: object, p = ''): string[] =>
    Object.entries(o).flatMap(([k, v]) =>
      typeof v === 'object' ? keys(v as object, p + k + '.') : [p + k],
    );
  it('Swahili has exactly the same keys as English', () => {
    expect(keys(sw).sort()).toEqual(keys(en).sort());
  });
  it('placeholders match in every message', () => {
    const ph = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort().join();
    const flat = (o: object, p = ''): [string, string][] =>
      Object.entries(o).flatMap(([k, v]) =>
        typeof v === 'object' ? flat(v as object, p + k + '.') : [[p + k, v as string]],
      );
    const swm = new Map(flat(sw));
    for (const [k, v] of flat(en)) expect(ph(swm.get(k)!), k).toBe(ph(v));
  });
});
