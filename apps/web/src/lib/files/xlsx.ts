/**
 * Excel (.xlsx) writer and reader, ported from the prototype: report sheets with the business name,
 * KRA PIN and address at the top, frozen headers, number formats; and a reader for product imports.
 */
import type { Col, Row } from '@duka/ledger';
import { unzipRead, zipStore } from './zip';

export interface Sheet {
  name: string;
  title: string;
  sub?: string;
  /** business name: printed first when given */
  shop?: string;
  /** KRA PIN, address and phone line */
  pinline?: string;
  extra?: string;
  cols: Col[];
  rows: Row[];
}

const xmlEsc = (s: unknown) =>
  String(s)
    .replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '');

function colName(i: number): string {
  let s = '';
  i++;
  while (i > 0) {
    const m = (i - 1) % 26;
    s = String.fromCharCode(65 + m) + s;
    i = Math.floor((i - 1) / 26);
  }
  return s;
}

const numOf = (x: string) =>
  /^-?\d[\d,]*(\.\d+)?$/.test(x) ? parseFloat(x.replace(/,/g, '')) : null;

export function makeXlsx(
  sheets: Sheet[],
  generated = new Date().toISOString().slice(0, 10),
): Uint8Array {
  const enc = new TextEncoder();
  const xfs: [number, number, number, number, string][] = [];
  const xk: Record<string, number> = {};
  const xf = (font: number, fill: number, border: number, fmt: number, al: string) => {
    const k = [font, fill, border, fmt, al].join('|');
    if (xk[k] == null) {
      xk[k] = xfs.length;
      xfs.push([font, fill, border, fmt, al]);
    }
    return xk[k]!;
  };
  xf(0, 0, 0, 0, '');
  const names: Record<string, 1> = {};
  const sheetFiles: { name: string; data: Uint8Array }[] = [];
  let wbSheets = '',
    wbRels = '',
    ctSheets = '';
  sheets.forEach((sh, si) => {
    let nm =
      sh.name
        .replace(/[[\]:*?/\\]/g, ' ')
        .trim()
        .slice(0, 31) || 'Sheet' + (si + 1);
    const base = nm;
    let n = 2;
    while (names[nm.toLowerCase()]) nm = base.slice(0, 28) + ' ' + n++;
    names[nm.toLowerCase()] = 1;
    const cols = sh.cols,
      HR = 5;
    let xml = '';
    const widths = cols.map((c) => String(c.t).length);
    const cell = (r: number, c: number, v: string | number, style: number) => {
      const ref = colName(c) + r;
      if (typeof v === 'number') return `<c r="${ref}" s="${style}"><v>${v}</v></c>`;
      if (v === '' || v == null) return `<c r="${ref}" s="${style}"/>`;
      return `<c r="${ref}" s="${style}" t="inlineStr"><is><t xml:space="preserve">${xmlEsc(v)}</t></is></c>`;
    };
    const l1 = sh.shop || sh.title;
    const l2 = sh.shop ? sh.title + (sh.sub ? '  |  ' + sh.sub : '') : sh.sub || '';
    const l3 = sh.shop
      ? (sh.pinline ? sh.pinline + '  |  ' : '') + 'Generated ' + generated + ' by Duka Books'
      : 'Generated ' + generated + ' by Duka Books' + (sh.extra ? '  |  ' + sh.extra : '');
    xml +=
      `<row r="1">${cell(1, 0, l1, xf(3, 0, 0, 0, ''))}</row>` +
      `<row r="2">${cell(2, 0, l2, xf(0, 0, 0, 0, ''))}</row>` +
      `<row r="3">${cell(3, 0, l3, xf(0, 0, 0, 0, ''))}</row>`;
    xml += `<row r="${HR}">${cols.map((c, i) => cell(HR, i, c.t, xf(2, 2, 0, 0, c.a === 'l' ? 'left' : 'right'))).join('')}</row>`;
    let r = HR;
    for (const row of sh.rows) {
      r++;
      if (row.k === 'n') {
        xml += `<row r="${r}">${cell(r, 0, row.c[0] ?? '', xf(0, 0, 0, 0, 'left'))}</row>`;
        continue;
      }
      if (row.k === 'h') {
        xml += `<row r="${r}">${cols.map((_, i) => cell(r, i, i === 0 ? (row.c[0] ?? '') : '', xf(1, 3, 0, 0, 'left'))).join('')}</row>`;
        if (String(row.c[0]).length > widths[0]!) widths[0] = String(row.c[0]).length;
        continue;
      }
      const bold = row.k === 't' || row.k === 'b',
        border = row.k === 't' ? 1 : 0;
      xml +=
        `<row r="${r}">` +
        cols
          .map((c, i) => {
            const v = row.c[i] == null ? '' : row.c[i]!;
            const nv = i > 0 || c.a !== 'l' ? numOf(String(v)) : null;
            const len = String(v).length;
            if (len > widths[i]!) widths[i] = len;
            if (nv != null)
              return cell(
                r,
                i,
                nv,
                xf(bold ? 1 : 0, 0, border, Number.isInteger(nv) ? 164 : 165, 'right'),
              );
            return cell(r, i, v, xf(bold ? 1 : 0, 0, border, 0, c.a === 'l' ? 'left' : 'right'));
          })
          .join('') +
        '</row>';
    }
    const wide = cols.length > 4;
    const sx =
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>' +
      `<sheetViews><sheetView workbookViewId="0"${si === 0 ? ' tabSelected="1"' : ''}><pane ySplit="${HR}" topLeftCell="A${HR + 1}" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>` +
      '<sheetFormatPr defaultRowHeight="15"/><cols>' +
      widths
        .map(
          (w, i) =>
            `<col min="${i + 1}" max="${i + 1}" width="${Math.min(60, Math.max(10, w + 2))}" customWidth="1"/>`,
        )
        .join('') +
      `</cols><sheetData>${xml}</sheetData><pageMargins left="0.5" right="0.5" top="0.6" bottom="0.6" header="0.3" footer="0.3"/><pageSetup paperSize="9" orientation="${wide ? 'landscape' : 'portrait'}" fitToWidth="1" fitToHeight="0"/></worksheet>`;
    sheetFiles.push({ name: `xl/worksheets/sheet${si + 1}.xml`, data: enc.encode(sx) });
    wbSheets += `<sheet name="${xmlEsc(nm)}" sheetId="${si + 1}" r:id="rId${si + 1}"/>`;
    wbRels += `<Relationship Id="rId${si + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${si + 1}.xml"/>`;
    ctSheets += `<Override PartName="/xl/worksheets/sheet${si + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`;
  });
  const sid = sheets.length + 1;
  const styles =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
    '<numFmts count="2"><numFmt numFmtId="164" formatCode="#,##0"/><numFmt numFmtId="165" formatCode="#,##0.00"/></numFmts>' +
    '<fonts count="4"><font><sz val="10"/><name val="Arial"/></font><font><b/><sz val="10"/><name val="Arial"/></font><font><b/><sz val="10"/><color rgb="FFFFFFFF"/><name val="Arial"/></font><font><b/><sz val="14"/><name val="Arial"/></font></fonts>' +
    '<fills count="4"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF1F6F4F"/><bgColor indexed="64"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFE6F1EC"/><bgColor indexed="64"/></patternFill></fill></fills>' +
    '<borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border><left/><right/><top style="thin"><color auto="1"/></top><bottom/><diagonal/></border></borders>' +
    `<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="${xfs.length}">` +
    xfs
      .map(
        (x) =>
          `<xf numFmtId="${x[3]}" fontId="${x[0]}" fillId="${x[1]}" borderId="${x[2]}" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1"` +
          (x[4] ? ` applyAlignment="1"><alignment horizontal="${x[4]}"/></xf>` : '/>'),
      )
      .join('') +
    '</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>';
  const files = [
    {
      name: '[Content_Types].xml',
      data: enc.encode(
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
          ctSheets +
          '</Types>',
      ),
    },
    {
      name: '_rels/.rels',
      data: enc.encode(
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>',
      ),
    },
    {
      name: 'xl/workbook.xml',
      data: enc.encode(
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><bookViews><workbookView/></bookViews><sheets>' +
          wbSheets +
          '</sheets></workbook>',
      ),
    },
    {
      name: 'xl/_rels/workbook.xml.rels',
      data: enc.encode(
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
          wbRels +
          `<Relationship Id="rId${sid}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`,
      ),
    },
    { name: 'xl/styles.xml', data: enc.encode(styles) },
    ...sheetFiles,
  ];
  return zipStore(files);
}

const xmlUn = (s: string) =>
  s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, d) => String.fromCharCode(+d))
    .replace(/&#x([0-9a-f]+);/gi, (_, d) => String.fromCharCode(parseInt(d, 16)))
    .replace(/&amp;/g, '&');

const tText = (x: string) =>
  xmlUn((x.match(/<t\b[^>]*>[\s\S]*?<\/t>/g) ?? []).map((t) => t.replace(/<[^>]+>/g, '')).join(''));

function colIdx(ref: string): number {
  const m = /^([A-Z]+)/.exec(ref);
  if (!m) return 0;
  let n = 0;
  for (let i = 0; i < m[1]!.length; i++) n = n * 26 + m[1]!.charCodeAt(i) - 64;
  return n - 1;
}

/** Rows of the first sheet of an .xlsx file, as strings. */
export async function xlsxRows(buf: ArrayBuffer | Uint8Array): Promise<string[][]> {
  const read = unzipRead(buf);
  const wb = await read('xl/workbook.xml');
  if (!wb) throw new Error('xlsx');
  const rels = await read('xl/_rels/workbook.xml.rels');
  const rid = /<sheet\b[^>]*\br:id="([^"]+)"/.exec(wb);
  let path = 'xl/worksheets/sheet1.xml';
  if (rid && rels)
    for (const t of rels.match(/<Relationship\b[^>]*>/g) ?? [])
      if (t.includes(`Id="${rid[1]}"`)) {
        const m = /Target="([^"]+)"/.exec(t);
        if (m) path = m[1]!.startsWith('/') ? m[1]!.slice(1) : 'xl/' + m[1];
      }
  const ss: string[] = [];
  const sx = await read('xl/sharedStrings.xml');
  if (sx) for (const si of sx.match(/<si\b[\s\S]*?<\/si>/g) ?? []) ss.push(tText(si));
  const sheet = await read(path);
  if (!sheet) throw new Error('sheet');
  const rows: string[][] = [];
  for (const rx of sheet.match(/<row\b[^>]*?(?:\/>|>[\s\S]*?<\/row>)/g) ?? []) {
    const row: string[] = [];
    const re = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(rx))) {
      const at = m[1]!,
        body = m[2] ?? '';
      const r = /\br="([A-Z]+\d+)"/.exec(at),
        t = /\bt="(\w+)"/.exec(at),
        v = /<v>([\s\S]*?)<\/v>/.exec(body);
      let val = '';
      if (t && t[1] === 'inlineStr') val = tText(body);
      else if (v) {
        val = xmlUn(v[1]!);
        if (t && t[1] === 's') val = ss[+val] ?? '';
      }
      if (r) row[colIdx(r[1]!)] = val;
      else row.push(val);
    }
    for (let i = 0; i < row.length; i++) if (row[i] == null) row[i] = '';
    const rn = /<row\b[^>]*\br="(\d+)"/.exec(rx);
    if (rn) while (rows.length < +rn[1]! - 1) rows.push([]);
    rows.push(row);
  }
  return rows;
}

/** CSV rows; the delimiter (comma, semicolon or tab) is guessed from the first line. */
export function csvRows(text: string): string[][] {
  text = text.replace(/^﻿/, '');
  const first = text.split(/\r?\n/)[0] ?? '';
  const d = [',', ';', '\t'].sort((a, b) => first.split(b).length - first.split(a).length)[0]!;
  const rows: string[][] = [];
  let row: string[] = [],
    cur = '',
    q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text.charAt(i);
    if (q) {
      if (c === '"') {
        if (text.charAt(i + 1) === '"') {
          cur += '"';
          i++;
        } else q = false;
      } else cur += c;
    } else if (c === '"') q = true;
    else if (c === d) {
      row.push(cur);
      cur = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text.charAt(i + 1) === '\n') i++;
      row.push(cur);
      rows.push(row);
      row = [];
      cur = '';
    } else cur += c;
  }
  if (cur !== '' || row.length) {
    row.push(cur);
    rows.push(row);
  }
  return rows;
}

/** Rows from an uploaded .xlsx or .csv file. Old binary .xls files are refused. */
export async function rowsFromBuffer(buf: ArrayBuffer): Promise<string[][]> {
  const b = new Uint8Array(buf);
  if (b[0] === 0x50 && b[1] === 0x4b) return xlsxRows(buf);
  if (b[0] === 0xd0 && b[1] === 0xcf) throw new Error('xls');
  return csvRows(new TextDecoder().decode(b));
}
