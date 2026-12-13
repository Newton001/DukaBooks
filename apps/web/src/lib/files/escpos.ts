/**
 * Thermal receipts: plain-text layout for 58 mm (32 columns) and 80 mm (48 columns) paper, as ESC/POS
 * bytes for Bluetooth printers (Web Bluetooth, where the browser supports it).
 */
export interface ReceiptData {
  shop: string;
  pin?: string;
  phone?: string;
  address?: string;
  title: string;
  no: string;
  when: string;
  customer?: string;
  lines: { name: string; qty: string; price: string; amount: string }[];
  totals: [string, string][];
  /** extra lines after the totals: paid by, change, CU number, VAT note */
  notes: string[];
  footer: string;
}

export type PaperWidth = 58 | 80;
export const COLS: Record<PaperWidth, number> = { 58: 32, 80: 48 };

/** ASCII only: thermal printers' default code page has no accents or curly quotes. */
export function ascii(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[’‘]/g, "'")
    .replace(/[–—]/g, '-')
    .replace(/[·×]/g, (c) => (c === '·' ? '.' : 'x'))
    .replace(/[^\x20-\x7e]/g, '?');
}

const pad = (l: string, r: string, w: number) => {
  const L = ascii(l),
    R = ascii(r);
  if (L.length + R.length + 1 > w) return [L.slice(0, w), R.padStart(w)];
  return [L + ' '.repeat(w - L.length - R.length) + R];
};
const center = (s: string, w: number) => {
  const x = ascii(s).slice(0, w);
  return ' '.repeat(Math.floor((w - x.length) / 2)) + x;
};
const wrap = (s: string, w: number) => {
  const out: string[] = [];
  let ln = '';
  for (const word of ascii(s).split(/\s+/)) {
    if ((ln + ' ' + word).trim().length > w && ln) {
      out.push(ln);
      ln = word;
    } else ln = (ln + ' ' + word).trim();
  }
  if (ln) out.push(ln);
  return out;
};

/** The receipt as lines of text for a given paper width. */
export function receiptText(r: ReceiptData, width: PaperWidth): string[] {
  const w = COLS[width];
  const rule = '-'.repeat(w);
  const out: string[] = [center(r.shop, w)];
  if (r.pin) out.push(center('KRA PIN ' + r.pin, w));
  for (const x of [r.address, r.phone ? 'Tel ' + r.phone : ''].filter(Boolean))
    out.push(...wrap(x!, w).map((l) => center(l, w)));
  out.push(rule, ...pad(r.title, r.no, w), ascii(r.when));
  if (r.customer) out.push(...wrap(r.customer, w));
  out.push(rule);
  for (const l of r.lines) {
    out.push(...wrap(l.name, w));
    out.push(...pad(`  ${l.qty} x ${l.price}`, l.amount, w));
  }
  out.push(rule);
  for (const [k, v] of r.totals) out.push(...pad(k, v, w));
  if (r.notes.length) out.push(rule);
  for (const n of r.notes) out.push(...wrap(n, w));
  out.push('', ...wrap(r.footer, w).map((l) => center(l, w)), '', '');
  return out;
}

/** ESC/POS bytes: initialise, bold centred name, the text, feed and cut. */
export function escposBytes(r: ReceiptData, width: PaperWidth): Uint8Array {
  const lines = receiptText(r, width);
  const b: number[] = [0x1b, 0x40]; // ESC @ initialise
  const text = (s: string) => {
    for (const ch of s) b.push(ch.charCodeAt(0) & 0x7f);
    b.push(0x0a);
  };
  b.push(0x1b, 0x61, 0x01, 0x1b, 0x45, 0x01, 0x1d, 0x21, 0x11); // centre, bold, double size
  text(ascii(r.shop).slice(0, Math.floor(COLS[width] / 2)));
  b.push(0x1d, 0x21, 0x00, 0x1b, 0x45, 0x00, 0x1b, 0x61, 0x00); // normal, left
  for (const l of lines.slice(1)) text(l);
  b.push(0x1b, 0x64, 0x03, 0x1d, 0x56, 0x42, 0x00); // feed 3, partial cut
  return Uint8Array.from(b);
}

// Common BLE services of thermal printers (generic serial-over-BLE profiles).
const SERVICES = [
  '000018f0-0000-1000-8000-00805f9b34fb',
  'e7810a71-73ae-499d-8c15-faa9aef0c3f2',
  '49535343-fe7d-4ae5-8fa9-9fafd205e455',
  '0000ff00-0000-1000-8000-00805f9b34fb',
];

interface BleChar {
  properties: { write: boolean; writeWithoutResponse: boolean };
  writeValue(v: BufferSource): Promise<void>;
  writeValueWithoutResponse?(v: BufferSource): Promise<void>;
}
interface BleDevice {
  gatt?: {
    connected: boolean;
    connect(): Promise<{
      getPrimaryService(s: string): Promise<{ getCharacteristics(): Promise<BleChar[]> }>;
    }>;
  };
}

let printer: BleDevice | null = null;

export function bluetoothSupported(): boolean {
  return typeof navigator !== 'undefined' && 'bluetooth' in navigator;
}

/** Sends bytes to a Bluetooth thermal printer, asking the person to pick it the first time. */
export async function printBluetooth(bytes: Uint8Array): Promise<void> {
  const bt = (
    navigator as unknown as { bluetooth?: { requestDevice(o: object): Promise<BleDevice> } }
  ).bluetooth;
  if (!bt) throw new Error('unsupported');
  printer ??= await bt.requestDevice({ acceptAllDevices: true, optionalServices: SERVICES });
  const server = await printer.gatt!.connect();
  let ch: BleChar | undefined;
  for (const s of SERVICES) {
    try {
      const svc = await server.getPrimaryService(s);
      ch = (await svc.getCharacteristics()).find(
        (c) => c.properties.write || c.properties.writeWithoutResponse,
      );
      if (ch) break;
    } catch {
      // not this service
    }
  }
  if (!ch) {
    printer = null;
    throw new Error('no-characteristic');
  }
  for (let i = 0; i < bytes.length; i += 180) {
    const part = bytes.slice(i, i + 180);
    if (!ch.properties.write && ch.writeValueWithoutResponse)
      await ch.writeValueWithoutResponse(part);
    else await ch.writeValue(part);
  }
}
