'use client';
import { c2, label, qf, runReport, type ReportId, type Row } from '@duka/ledger';
import { makePdf, type Brand, type PdfDoc } from '@/lib/files/pdf';
import type { Books } from './provider';

/** The business header printed on every report, invoice and quotation. */
export function brandOf(b: Books): Brand {
  const s = b.book.settings;
  return {
    shop: b.org.name,
    pin: s.pin,
    phone: s.phone,
    address: s.address,
    logo: b.org.settings?.logo ?? null,
  };
}

export function bizLine(b: Books): string {
  const s = b.book.settings;
  return [s.address, s.phone ? 'Tel ' + s.phone : '', s.pin ? 'KRA PIN ' + s.pin : '']
    .filter(Boolean)
    .join('  |  ');
}

/** VAT inside document lines, by class (prototype docVat). Null when the business is not on VAT. */
export function docVat(b: Books, lines: { item: string; qty: number; price: number }[]) {
  const s = b.book.settings;
  if (s.tax !== 'vat') return null;
  const by = { std: 0, red: 0 };
  for (const l of lines) {
    const it = b.book.items.find((i) => i.id === l.item);
    if (it?.vat === 'std' || it?.vat === 'red') by[it.vat] += l.qty * l.price;
  }
  const parts: { label: string; vat: number }[] = [];
  let tot = 0;
  if (by.std > 0 && s.vatRate) {
    const v = (by.std * s.vatRate) / (100 + s.vatRate);
    parts.push({ label: `VAT ${qf(s.vatRate)}%`, vat: v });
    tot += v;
  }
  if (by.red > 0 && s.vatRed) {
    const v = (by.red * s.vatRed) / (100 + s.vatRed);
    parts.push({ label: `VAT ${qf(s.vatRed)}%`, vat: v });
    tot += v;
  }
  return { parts, vat: tot };
}

export interface DocInput {
  kind: 'inv' | 'q';
  no: string;
  customer: string;
  date: string;
  due?: string;
  cu?: string;
  note?: string;
  lines: { item: string; qty: number; price: number }[];
}

/** An invoice or quotation as a branded PDF (prototype docFile). */
export function docPdf(
  b: Books,
  d: DocInput,
  words: Record<string, string>,
): { file: string; bytes: Uint8Array } {
  const rows: Row[] = [];
  let tot = 0;
  for (const l of d.lines) {
    const it = b.book.items.find((i) => i.id === l.item);
    const a = l.qty * l.price;
    tot += a;
    rows.push({ c: [it?.name ?? '', qf(l.qty) + ' ' + (it?.unit ?? ''), c2(l.price), c2(a)] });
  }
  const dv = docVat(b, d.lines);
  let title = (d.kind === 'inv' ? words.invoice : words.quotation) + ' ' + d.no;
  if (dv) {
    rows.push({ c: [words.exclVat, '', '', c2(tot - dv.vat)] });
    for (const p of dv.parts) rows.push({ c: [p.label, '', '', c2(p.vat)] });
    title = words.taxPrefix + ' ' + title;
  }
  rows.push({ k: 't', c: [words.total, '', '', c2(tot)] });
  if (dv) rows.push({ k: 'n', c: [words.vatNote] });
  if (d.note) rows.push({ k: 'n', c: [d.note] });
  const extra =
    d.kind === 'inv'
      ? `${words.due} ${label(d.due ?? d.date)}${d.cu ? `   ${words.cu}: ${d.cu}` : ''}`
      : words.validity;
  const doc: PdfDoc = {
    title,
    sub: `${words.billTo}: ${d.customer}   ${words.date}: ${label(d.date)}   ${extra}`,
    extra: bizLine(b),
    cols: [
      { t: words.item, a: 'l' },
      { t: words.qty, a: 'r' },
      { t: words.price, a: 'r' },
      { t: words.amount, a: 'r' },
    ],
    rows,
  };
  return {
    file: `${d.kind === 'inv' ? 'invoice' : 'quotation'}-${d.no}.pdf`,
    bytes: makePdf(doc, brandOf(b)),
  };
}

/** Runs a report with the organisation's options. */
export function report(
  b: Books,
  id: ReportId,
  from: string,
  to: string,
  extra: Record<string, string> = {},
) {
  return runReport(b.book, id, { from, to, timeZone: b.timeZone, ...extra }, b.R);
}
