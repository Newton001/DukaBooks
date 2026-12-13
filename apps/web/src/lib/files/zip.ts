/**
 * Minimal ZIP writer (stored, no compression) and reader, as in the prototype. Enough for .xlsx files:
 * no dependency, works offline in the browser.
 */
let CRCT: number[] | null = null;

export function crc32(b: Uint8Array): number {
  if (!CRCT) {
    CRCT = [];
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      CRCT[n] = c >>> 0;
    }
  }
  let c = 0xffffffff;
  for (let i = 0; i < b.length; i++) c = CRCT[(c ^ b[i]!) & 255]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

export function concatBytes(arr: Uint8Array[]): Uint8Array {
  const n = arr.reduce((a, x) => a + x.length, 0);
  const o = new Uint8Array(n);
  let p = 0;
  for (const a of arr) {
    o.set(a, p);
    p += a.length;
  }
  return o;
}

const w16 = (n: number) => [n & 255, (n >>> 8) & 255];
const w32 = (n: number) => [n & 255, (n >>> 8) & 255, (n >>> 16) & 255, (n >>> 24) & 255];

export function zipStore(files: { name: string; data: Uint8Array }[]): Uint8Array {
  const enc = new TextEncoder();
  const parts: Uint8Array[] = [];
  const cd: { nm: Uint8Array; crc: number; sz: number; off: number }[] = [];
  let off = 0;
  for (const f of files) {
    const nm = enc.encode(f.name);
    const crc = crc32(f.data);
    const sz = f.data.length;
    const lh = [
      ...w32(0x04034b50),
      ...w16(20),
      ...w16(0x0800),
      ...w16(0),
      ...w16(0),
      ...w16(0x21),
      ...w32(crc),
      ...w32(sz),
      ...w32(sz),
      ...w16(nm.length),
      ...w16(0),
    ];
    parts.push(Uint8Array.from(lh), nm, f.data);
    cd.push({ nm, crc, sz, off });
    off += lh.length + nm.length + sz;
  }
  const cdStart = off;
  const cdParts: Uint8Array[] = [];
  for (const e of cd) {
    const h = [
      ...w32(0x02014b50),
      ...w16(20),
      ...w16(20),
      ...w16(0x0800),
      ...w16(0),
      ...w16(0),
      ...w16(0x21),
      ...w32(e.crc),
      ...w32(e.sz),
      ...w32(e.sz),
      ...w16(e.nm.length),
      ...w16(0),
      ...w16(0),
      ...w16(0),
      ...w16(0),
      ...w32(0),
      ...w32(e.off),
    ];
    cdParts.push(Uint8Array.from(h), e.nm);
    off += h.length + e.nm.length;
  }
  const end = Uint8Array.from([
    ...w32(0x06054b50),
    ...w16(0),
    ...w16(0),
    ...w16(cd.length),
    ...w16(cd.length),
    ...w32(off - cdStart),
    ...w32(cdStart),
    ...w16(0),
  ]);
  return concatBytes([...parts, ...cdParts, end]);
}

const r16 = (b: Uint8Array, o: number) => b[o]! | (b[o + 1]! << 8);
const r32 = (b: Uint8Array, o: number) =>
  (b[o]! | (b[o + 1]! << 8) | (b[o + 2]! << 16) | (b[o + 3]! << 24)) >>> 0;

async function inflateRaw(bytes: Uint8Array): Promise<Uint8Array> {
  const ds = new DecompressionStream('deflate-raw');
  const w = ds.writable.getWriter();
  void w.write(bytes as unknown as BufferSource);
  void w.close();
  return new Uint8Array(await new Response(ds.readable).arrayBuffer());
}

/** Returns a reader for the files in a ZIP archive (stored or deflated entries). */
export function unzipRead(buf: ArrayBuffer | Uint8Array): (name: string) => Promise<string | null> {
  const b = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  const dec = new TextDecoder();
  const files: Record<string, { m: number; c: number; lo: number }> = {};
  let e = b.length - 22;
  while (e >= 0 && r32(b, e) !== 0x06054b50) e--;
  if (e < 0) throw new Error('zip');
  const n = r16(b, e + 10);
  let o = r32(b, e + 16);
  for (let i = 0; i < n; i++) {
    if (r32(b, o) !== 0x02014b50) break;
    const nl = r16(b, o + 28),
      el = r16(b, o + 30),
      cl = r16(b, o + 32);
    files[dec.decode(b.subarray(o + 46, o + 46 + nl))] = {
      m: r16(b, o + 10),
      c: r32(b, o + 20),
      lo: r32(b, o + 42),
    };
    o += 46 + nl + el + cl;
  }
  return async (name) => {
    const f = files[name];
    if (!f) return null;
    const ds = f.lo + 30 + r16(b, f.lo + 26) + r16(b, f.lo + 28);
    const data = b.subarray(ds, ds + f.c);
    return f.m === 0 ? dec.decode(data) : dec.decode(await inflateRaw(data));
  };
}
