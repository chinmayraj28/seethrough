import { Plain } from './media-plain';

/** Reads numbers with every access checked, so a broken offset is a sentence and not a crash. */
export class Reader {
  readonly v: DataView;
  constructor(readonly b: Uint8Array, public at = 0, public le = true) {
    this.v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  }
  get left() { return this.b.length - this.at; }
  need(n: number) {
    if (!(n >= 0) || this.at < 0 || this.at + n > this.b.length) throw new Plain('The file ends before its contents do. It is cut off or damaged.');
  }
  skip(n: number) { this.need(n); this.at += n; return this; }
  u8() { this.need(1); return this.b[this.at++]!; }
  u16() { this.need(2); const x = this.v.getUint16(this.at, this.le); this.at += 2; return x; }
  i16() { this.need(2); const x = this.v.getInt16(this.at, this.le); this.at += 2; return x; }
  u24() { const [a, b, c] = this.bytes(3) as unknown as [number, number, number]; return this.le ? a | (b << 8) | (c << 16) : (a << 16) | (b << 8) | c; }
  u32() { this.need(4); const x = this.v.getUint32(this.at, this.le); this.at += 4; return x; }
  i32() { this.need(4); const x = this.v.getInt32(this.at, this.le); this.at += 4; return x; }
  u64() { this.need(8); const x = Number(this.v.getBigUint64(this.at, this.le)); this.at += 8; return x; }
  i64() { this.need(8); const x = Number(this.v.getBigInt64(this.at, this.le)); this.at += 8; return x; }
  f32() { this.need(4); const x = this.v.getFloat32(this.at, this.le); this.at += 4; return x; }
  f64() { this.need(8); const x = this.v.getFloat64(this.at, this.le); this.at += 8; return x; }
  bytes(n: number) { this.need(n); const x = this.b.subarray(this.at, this.at + n); this.at += n; return x; }
  str(n: number) { let s = ''; for (const c of this.bytes(n)) s += String.fromCharCode(c); return s; }
}

export const utf8 = (b: Uint8Array) => new TextDecoder().decode(b);
export const latin = (b: Uint8Array) => new TextDecoder('windows-1252').decode(b);
export const be32 = (b: Uint8Array, p: number) => (((b[p] ?? 0) << 24) | ((b[p + 1] ?? 0) << 16) | ((b[p + 2] ?? 0) << 8) | (b[p + 3] ?? 0)) >>> 0;
export const le32 = (b: Uint8Array, p: number) => (((b[p + 3] ?? 0) << 24) | ((b[p + 2] ?? 0) << 16) | ((b[p + 1] ?? 0) << 8) | (b[p] ?? 0)) >>> 0;
export const be16 = (b: Uint8Array, p: number) => ((b[p] ?? 0) << 8) | (b[p + 1] ?? 0);
export const le16 = (b: Uint8Array, p: number) => ((b[p + 1] ?? 0) << 8) | (b[p] ?? 0);
