/**
 * PDF writer ported from the prototype: standard Helvetica with its own width table, the business
 * name, KRA PIN, address and logo (JPEG) at the top, a branded table, page numbers. No dependency.
 */
import type { Col, Row } from '@duka/ledger';

export interface PdfDoc {
  title: string;
  sub?: string;
  extra?: string;
  cols: Col[];
  rows: Row[];
}

export interface Brand {
  shop: string;
  pin?: string;
  phone?: string;
  address?: string;
  /** JPEG data URL with its pixel size */
  logo?: { d: string; w: number; h: number } | null;
}

const HW: Record<string, number> = (() => {
  const w: Record<string, number> = {
    ' ': 278,
    '!': 278,
    '"': 355,
    '#': 556,
    $: 556,
    '%': 889,
    '&': 667,
    "'": 191,
    '(': 333,
    ')': 333,
    '*': 389,
    '+': 584,
    ',': 278,
    '-': 333,
    '.': 278,
    '/': 278,
    ':': 278,
    ';': 278,
    '<': 584,
    '=': 584,
    '>': 584,
    '?': 556,
    '@': 1015,
    '[': 278,
    '\\': 278,
    ']': 278,
    '^': 469,
    _: 556,
    '`': 333,
    '{': 334,
    '|': 260,
    '}': 334,
    '~': 584,
  };
  const up = [
    667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667,
    611, 722, 667, 944, 667, 667, 611,
  ];
  const lo = [
    556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500,
    278, 556, 500, 722, 500, 500, 500,
  ];
  for (let i = 0; i < 26; i++) {
    w[String.fromCharCode(65 + i)] = up[i]!;
    w[String.fromCharCode(97 + i)] = lo[i]!;
  }
  for (let d = 0; d < 10; d++) w[String(d)] = 556;
  return w;
})();

const WIN: Record<string, string> = {
  '’': '\x92',
  '‘': '\x91',
  '–': '\x96',
  '—': '\x97',
  '·': '\xb7',
  '×': '\xd7',
};

export function pdfText(s: unknown): string {
  return String(s)
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^\x00-\xff]/g, (c) => WIN[c] ?? '?')
    .replace(/[\x00-\x1f]/g, ' ');
}
const tw = (s: unknown, size: number, bold: boolean) => {
  let t = 0;
  for (const c of pdfText(s)) t += HW[c] ?? 556;
  return ((t * size) / 1000) * (bold ? 1.06 : 1);
};
const esc = (s: unknown) => pdfText(s).replace(/[\\()]/g, (c) => '\\' + c);
function fit(s: unknown, w: number, size: number, bold: boolean): string {
  let x = String(s);
  if (tw(x, size, bold) <= w) return x;
  while (x.length > 1 && tw(x + '...', size, bold) > w) x = x.slice(0, -1);
  return x + '...';
}

type Op =
  | ['text', number, number, string, number, boolean, number[]]
  | ['rect', number, number, number, number, number[]]
  | ['line', number, number, number, number, number, number[]]
  | ['img', number, number, number, number];

export function makePdf(
  rep: PdfDoc,
  meta: Brand,
  generated = new Date().toISOString().slice(0, 10),
): Uint8Array {
  const cols = rep.cols,
    rows = rep.rows,
    wide = cols.length > 4;
  const PW = wide ? 842 : 595,
    PH = wide ? 595 : 842,
    M = 36,
    avail = PW - 2 * M;
  let fs = 9;
  const natural = (size: number) => {
    const w = cols.map((c) => tw(c.t, size, true));
    for (const r of rows) {
      if (r.k === 'h' || r.k === 'n') continue;
      const b = r.k === 't' || r.k === 'b';
      r.c.forEach((x, i) => {
        const t = tw(x, size, b);
        if (t > (w[i] ?? 0)) w[i] = t;
      });
    }
    return w.map((x) => x + 12);
  };
  const sum = (a: number[]) => a.reduce((p, q) => p + q, 0);
  let w = natural(fs);
  if (sum(w) > avail) {
    fs = Math.max(6.5, Math.floor(((fs * avail) / sum(w)) * 10) / 10);
    w = natural(fs);
  }
  if (sum(w) > avail) {
    let li = 0;
    cols.forEach((c, i) => {
      if (c.a === 'l' && w[i]! > w[li]!) li = i;
    });
    w[li] = Math.max(50, w[li]! - (sum(w) - avail));
  }
  const minW = Math.min(avail, cols.length <= 3 ? avail : 0);
  if (sum(w) < minW) w[0]! += minW - sum(w);
  const tabW = Math.min(avail, sum(w)),
    lh = fs + 6.5;
  const pages: Op[][] = [];
  let ops: Op[] = [],
    t = 0;
  const fitc = (s: unknown, wd: number, b: boolean) => fit(s, wd - 10, fs, b);
  const newPage = (first: boolean) => {
    ops = [];
    pages.push(ops);
    t = M;
    if (first) {
      const lg = meta.logo;
      let lh2 = 0,
        lw2 = 0,
        x0 = M;
      if (lg) {
        const sc = Math.min(44 / lg.h, 110 / lg.w);
        lw2 = lg.w * sc;
        lh2 = lg.h * sc;
        ops.push(['img', M, t, lw2, lh2]);
        x0 = M + lw2 + 12;
      }
      let ty = t;
      ops.push(['text', x0, ty + 15, meta.shop, 16, true, [0.07, 0.2, 0.15]]);
      ty += 21;
      if (meta.pin) {
        ops.push(['text', x0, ty + 9, 'KRA PIN: ' + meta.pin, 9, true, [0.25, 0.25, 0.25]]);
        ty += 12;
      }
      const ad = [meta.address, meta.phone ? 'Tel ' + meta.phone : '']
        .filter(Boolean)
        .join('   |   ');
      if (ad) {
        ops.push(['text', x0, ty + 8, ad, 8.5, false, [0.38, 0.38, 0.38]]);
        ty += 11;
      }
      t = Math.max(ty, t + lh2) + 6;
      ops.push(['rect', M, t, avail, 2, [0.122, 0.435, 0.31]]);
      t += 14;
      ops.push(['text', M, t + 12, rep.title, 13, true, [0, 0, 0]]);
      t += 18;
      if (rep.sub) {
        ops.push(['text', M, t + 9, rep.sub, 9, false, [0.35, 0.35, 0.35]]);
        t += 13;
      }
      if (rep.extra && !(meta.pin || meta.address || meta.phone)) {
        ops.push(['text', M, t + 9, rep.extra, 8, false, [0.35, 0.35, 0.35]]);
        t += 12;
      }
      t += 8;
    }
    ops.push(['rect', M, t, tabW, lh + 2, [0.122, 0.435, 0.31]]);
    let x = M;
    cols.forEach((c, i) => {
      const tx = fitc(c.t, w[i]!, true);
      ops.push([
        'text',
        c.a === 'l' ? x + 5 : x + w[i]! - 5 - tw(tx, fs, true),
        t + lh - 3,
        tx,
        fs,
        true,
        [1, 1, 1],
      ]);
      x += w[i]!;
    });
    t += lh + 2;
  };
  newPage(true);
  for (const r of rows) {
    if (t + lh > PH - M - 22) newPage(false);
    if (r.k === 'n') {
      const words = String(r.c[0]).split(' ');
      let ln = '';
      const lns: string[] = [];
      for (const wd of words) {
        const tt = ln ? ln + ' ' + wd : wd;
        if (tw(tt, fs - 0.5, false) > avail - 10 && ln) {
          lns.push(ln);
          ln = wd;
        } else ln = tt;
      }
      if (ln) lns.push(ln);
      lns.forEach((l2, li) => {
        if (li > 0 && t + lh > PH - M - 22) newPage(false);
        ops.push(['text', M + 5, t + lh - 3.5, l2, fs - 0.5, false, [0.38, 0.38, 0.38]]);
        t += lh - 2;
      });
      t += 3;
      continue;
    }
    const bold = r.k === 't' || r.k === 'b' || r.k === 'h';
    if (r.k === 'h') ops.push(['rect', M, t, tabW, lh, [0.9, 0.945, 0.925]]);
    if (r.k === 't') ops.push(['line', M, t, M + tabW, t, 0.8, [0.3, 0.3, 0.3]]);
    let x = M;
    (r.k === 'h' ? [r.c[0]] : r.c).forEach((v, i) => {
      const tx = r.k === 'h' ? fit(v, tabW - 10, fs, true) : fitc(v ?? '', w[i] ?? 40, bold);
      if (tx !== '')
        ops.push([
          'text',
          cols[i]?.a === 'l' || r.k === 'h' ? x + 5 : x + (w[i] ?? 0) - 5 - tw(tx, fs, bold),
          t + lh - 3.5,
          tx,
          fs,
          bold,
          [0, 0, 0],
        ]);
      x += w[i] ?? 0;
    });
    ops.push(['line', M, t + lh, M + tabW, t + lh, 0.3, [0.85, 0.88, 0.87]]);
    t += lh;
  }
  const n = pages.length;
  pages.forEach((p, i) => {
    p.push([
      'text',
      M,
      PH - 14,
      `Duka Books  |  ${meta.shop}  |  generated ${generated}`,
      8,
      false,
      [0.45, 0.45, 0.45],
    ]);
    const pg = `Page ${i + 1} of ${n}`;
    p.push(['text', PW - M - tw(pg, 8, false), PH - 14, pg, 8, false, [0.45, 0.45, 0.45]]);
  });
  const f = (x: number) => (Math.round(x * 100) / 100).toString();
  const objs: string[] = [];
  const add = (s: string) => {
    objs.push(s);
    return objs.length;
  };
  add('<< /Type /Catalog /Pages 2 0 R >>');
  add('');
  add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
  add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
  let imId = 0;
  if (meta.logo) {
    const bin = atob(meta.logo.d.split(',')[1] ?? '');
    imId = add(
      `<< /Type /XObject /Subtype /Image /Width ${meta.logo.w} /Height ${meta.logo.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${bin.length} >>\nstream\n${bin}\nendstream`,
    );
  }
  const kids: string[] = [];
  for (const p of pages) {
    let s = '';
    for (const o of p) {
      if (o[0] === 'rect')
        s += `${o[5].map(f).join(' ')} rg ${f(o[1])} ${f(PH - o[2] - o[4])} ${f(o[3])} ${f(o[4])} re f\n`;
      else if (o[0] === 'img')
        s += `q ${f(o[3])} 0 0 ${f(o[4])} ${f(o[1])} ${f(PH - o[2] - o[4])} cm /Im1 Do Q\n`;
      else if (o[0] === 'line')
        s += `${o[6].map(f).join(' ')} RG ${f(o[5])} w ${f(o[1])} ${f(PH - o[2])} m ${f(o[3])} ${f(PH - o[4])} l S\n`;
      else if (o[3] !== '')
        s += `BT /${o[5] ? 'F2' : 'F1'} ${f(o[4])} Tf ${o[6].map(f).join(' ')} rg ${f(o[1])} ${f(PH - o[2])} Td (${esc(o[3])}) Tj ET\n`;
    }
    const cid = add(`<< /Length ${s.length} >>\nstream\n${s}endstream`);
    kids.push(
      add(
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PW} ${PH}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >>${imId ? ` /XObject << /Im1 ${imId} 0 R >>` : ''} >> /Contents ${cid} 0 R >>`,
      ) + ' 0 R',
    );
  }
  objs[1] = `<< /Type /Pages /Kids [${kids.join(' ')}] /Count ${n} >>`;
  let out = '%PDF-1.4\n%\xE2\xE3\xCF\xD3\n';
  const offs: number[] = [];
  objs.forEach((o, i) => {
    offs.push(out.length);
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xr = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
  for (const o of offs) out += ('0000000000' + o).slice(-10) + ' 00000 n \n';
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xr}\n%%EOF\n`;
  const b = new Uint8Array(out.length);
  for (let i = 0; i < out.length; i++) b[i] = out.charCodeAt(i) & 255;
  return b;
}

/** Saves bytes as a file download in the browser. */
export function download(name: string, bytes: Uint8Array, type: string): void {
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
