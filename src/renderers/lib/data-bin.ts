// Byte reading shared by the data and program viewers. Every read is checked.

export const SHORT = 'The file ends in the middle of its data. It is incomplete or damaged.';

export class Reader {
  p = 0;
  readonly v: DataView;
  constructor(readonly b: Uint8Array, public le = true) {
    this.v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  }
  get left() { return this.b.length - this.p; }
  need(n: number) {
    if (!(n >= 0) || this.p + n > this.b.length) throw new Error(SHORT);
    const at = this.p;
    this.p += n;
    return at;
  }
  seek(p: number) {
    if (!(p >= 0) || p > this.b.length) throw new Error(SHORT);
    this.p = p;
    return this;
  }
  skip(n: number) { this.need(n); return this; }
  u8() { return this.b[this.need(1)]!; }
  i8() { return this.v.getInt8(this.need(1)); }
  u16() { return this.v.getUint16(this.need(2), this.le); }
  i16() { return this.v.getInt16(this.need(2), this.le); }
  u24() { const a = this.u8(), b = this.u8(), c = this.u8(); return this.le ? a | (b << 8) | (c << 16) : (a << 16) | (b << 8) | c; }
  u32() { return this.v.getUint32(this.need(4), this.le); }
  i32() { return this.v.getInt32(this.need(4), this.le); }
  u64() { return this.v.getBigUint64(this.need(8), this.le); }
  i64() { return this.v.getBigInt64(this.need(8), this.le); }
  /** A 64-bit size or offset. Refuses ones no real file could have. */
  n64() {
    const n = this.u64();
    if (n > 0x1fffffffffffffn) throw new Error(SHORT);
    return Number(n);
  }
  f32() { return this.v.getFloat32(this.need(4), this.le); }
  f64() { return this.v.getFloat64(this.need(8), this.le); }
  bytes(n: number) { const at = this.need(n); return this.b.subarray(at, at + n); }
  ascii(n: number) { return latin(this.bytes(n)); }
  utf8(n: number) { return utf8(this.bytes(n)); }
  cstr(max = 4096) {
    const end = this.b.indexOf(0, this.p);
    const to = end < 0 ? this.b.length : end;
    const s = utf8(this.b.subarray(this.p, Math.min(to, this.p + max)));
    this.p = Math.min(this.b.length, to + 1);
    return s;
  }
}

const dec = new TextDecoder();
export const utf8 = (b: Uint8Array) => dec.decode(b);

export function latin(b: Uint8Array): string {
  let s = '';
  for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192));
  return s;
}

/** Text up to the first zero byte. */
export function zstr(b: Uint8Array): string {
  const e = b.indexOf(0);
  return utf8(e < 0 ? b : b.subarray(0, e));
}

export function utf16(b: Uint8Array): string {
  return new TextDecoder('utf-16le').decode(b).replace(/\0[\s\S]*$/, '');
}

export function cstrAt(b: Uint8Array, at: number, max = 2048): string {
  if (!(at >= 0) || at >= b.length) return '';
  return zstr(b.subarray(at, at + max));
}

/** Shannon entropy in bits per byte. 8 is random. */
export function entropy(b: Uint8Array): number {
  if (!b.length) return 0;
  const seen = new Uint32Array(256);
  for (let i = 0; i < b.length; i++) seen[b[i]!]!++;
  let e = 0;
  for (const c of seen) if (c) e -= (c / b.length) * Math.log2(c / b.length);
  return e;
}

export const hexs = (b: Uint8Array, sep = '') => {
  const out: string[] = [];
  for (const v of b) out.push(v.toString(16).padStart(2, '0'));
  return out.join(sep);
};

export function hexdump(b: Uint8Array, base = 0, max = 65536): string {
  const lines: string[] = [];
  const n = Math.min(b.length, max);
  for (let i = 0; i < n; i += 16) {
    const part = b.subarray(i, Math.min(n, i + 16));
    let t = '';
    for (const v of part) t += v >= 32 && v < 127 ? String.fromCharCode(v) : '·';
    const h = hexs(part, ' ');
    lines.push(`${(base + i).toString(16).padStart(6, '0')}  ${(h.length > 23 ? `${h.slice(0, 23)} ${h.slice(23)}` : h).padEnd(49)} ${t}`);
  }
  if (n < b.length) lines.push(`${(b.length - n).toLocaleString('en')} more bytes`);
  return lines.join('\n');
}

export const num = (n: number | bigint) => n.toLocaleString('en');

export const pause = () => new Promise<void>((r) => setTimeout(r));

/** A date as "2024-05-01 13:20:05 UTC", or '' when it makes no sense. */
export function when(ms: number): string {
  const d = new Date(ms);
  return Number.isNaN(+d) || ms === 0 ? '' : d.toISOString().replace('T', ' ').replace(/(\.000)?Z$/, ' UTC');
}

/** Printable runs in a block of bytes, ASCII and UTF-16. */
export function strings(b: Uint8Array, min = 6, cap = 20000): { at: number; text: string }[] {
  const out: { at: number; text: string }[] = [];
  let from = -1;
  for (let i = 0; i <= b.length && out.length < cap; i++) {
    const v = i < b.length ? b[i]! : 0;
    if (v >= 32 && v < 127) { if (from < 0) from = i; continue; }
    if (from >= 0) {
      // A one-letter run between zero bytes is UTF-16.
      if (i - from === 1 && v === 0) {
        let j = from;
        while (j + 1 < b.length && b[j]! >= 32 && b[j]! < 127 && b[j + 1] === 0) j += 2;
        if ((j - from) / 2 >= min) {
          let s = '';
          for (let k = from; k < Math.min(j, from + 2000); k += 2) s += String.fromCharCode(b[k]!);
          out.push({ at: from, text: s });
        }
        i = Math.max(i, j - 1);
      } else if (i - from >= min) out.push({ at: from, text: latin(b.subarray(from, Math.min(i, from + 1000))) });
      from = -1;
    }
  }
  return out;
}
