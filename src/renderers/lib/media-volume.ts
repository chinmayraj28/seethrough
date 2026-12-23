import { ascii, startsWith } from '../../core/bytes';
import { Plain } from './media-plain';
import { Reader } from './media-read';

export type Num = Int8Array | Uint8Array | Int16Array | Uint16Array | Int32Array | Uint32Array | Float32Array | Float64Array;

/** Copies numbers out of a file in either byte order. Only `count` values starting at `at` are read. */
export function numbers(b: Uint8Array, at: number, count: number, kind: 'u8' | 'i8' | 'i16' | 'u16' | 'i32' | 'u32' | 'i64' | 'u64' | 'f32' | 'f64', le: boolean): Num {
  const w = { u8: 1, i8: 1, i16: 2, u16: 2, i32: 4, u32: 4, i64: 8, u64: 8, f32: 4, f64: 8 }[kind];
  const have = Math.max(0, Math.min(count, Math.floor((b.length - at) / w)));
  if (kind === 'u8') { const o = new Uint8Array(count); o.set(b.subarray(at, at + have)); return o; }
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const go = <T extends Num>(o: T, f: (p: number) => number): T => { for (let i = 0; i < have; i++) o[i] = f(at + i * w); return o; };
  switch (kind) {
    case 'i8': return go(new Int8Array(count), (p) => v.getInt8(p));
    case 'i16': return go(new Int16Array(count), (p) => v.getInt16(p, le));
    case 'u16': return go(new Uint16Array(count), (p) => v.getUint16(p, le));
    case 'i32': return go(new Int32Array(count), (p) => v.getInt32(p, le));
    case 'u32': return go(new Uint32Array(count), (p) => v.getUint32(p, le));
    case 'i64': return go(new Float64Array(count), (p) => Number(v.getBigInt64(p, le)));
    case 'u64': return go(new Float64Array(count), (p) => Number(v.getBigUint64(p, le)));
    case 'f32': return go(new Float32Array(count), (p) => v.getFloat32(p, le));
    case 'f64': return go(new Float64Array(count), (p) => v.getFloat64(p, le));
  }
}

export interface Nifti {
  version: 1 | 2;
  /** Size along x, y, z and the number of volumes. */
  dim: [number, number, number];
  volumes: number;
  mm: [number, number, number];
  /** Seconds between volumes, if it says. */
  every: number;
  type: string;
  colour: 0 | 3 | 4;
  kind: Parameters<typeof numbers>[3];
  le: boolean;
  at: number;
  slope: number;
  shift: number;
  range: [number, number];
  about: string;
  intent: string;
  /** For screen axes right, front and top: which stored axis runs that way, and whether it is reversed. */
  axes: { axis: 0 | 1 | 2; flip: boolean }[];
  /** False when the file never says which way is up. */
  placed: boolean;
}

const TYPES: Record<number, [string, Nifti['kind'], number, Nifti['colour']]> = {
  2: ['8-bit whole numbers', 'u8', 1, 0], 4: ['16-bit whole numbers', 'i16', 2, 0], 8: ['32-bit whole numbers', 'i32', 4, 0], 16: ['32-bit decimals', 'f32', 4, 0], 64: ['64-bit decimals', 'f64', 8, 0],
  128: ['Colour', 'u8', 3, 3], 256: ['8-bit signed numbers', 'i8', 1, 0], 512: ['16-bit unsigned numbers', 'u16', 2, 0], 768: ['32-bit unsigned numbers', 'u32', 4, 0], 1024: ['64-bit whole numbers', 'i64', 8, 0], 1280: ['64-bit unsigned numbers', 'u64', 8, 0], 2304: ['Colour with transparency', 'u8', 4, 4],
};

export function readNifti(b: Uint8Array): Nifti {
  const r = new Reader(b);
  let hs = r.u32();
  if (hs !== 348 && hs !== 540) { r.le = false; r.at = 0; hs = r.u32(); }
  if (hs !== 348 && hs !== 540) throw new Plain('This is not a readable NIfTI scan. Its header is damaged.');
  const two = hs === 540;
  r.need(hs - 4);
  const at = <T>(p: number, f: () => T) => { r.at = p; return f(); };
  const list = (p: number, n: number, f: () => number) => at(p, () => Array.from({ length: n }, f));
  const big = () => r.i64(), short = () => r.i16(), f32 = () => r.f32(), f64 = () => r.f64();
  const dim = two ? list(16, 8, big) : list(40, 8, short);
  const code = at(two ? 12 : 70, short);
  const pix = two ? list(104, 8, f64) : list(76, 8, f32);
  const where = two ? at(168, big) : at(108, f32);
  const slope = at(two ? 176 : 112, two ? f64 : f32), shift = at(two ? 184 : 116, two ? f64 : f32);
  const range: [number, number] = two ? [at(200, f64), at(192, f64)] : [at(128, f32), at(124, f32)];
  const units = two ? at(500, () => r.i32()) : at(123, () => r.u8());
  const text = (p: number, n: number) => ascii(b, p, p + n).replace(/\0[\s\S]*$/, '').trim();
  const q = at(two ? 344 : 252, two ? () => r.i32() : short), s = at(two ? 348 : 254, two ? () => r.i32() : short);
  const t = TYPES[code];
  if (!t) throw new Plain(`This scan stores numbers of type ${code}, which cannot be drawn here.`);
  const size = dim.slice(1, 4).map((v, i) => (i < dim[0]! ? v : 1)) as [number, number, number];
  if (dim[0]! < 1 || dim[0]! > 7 || size.some((v) => !(v >= 1 && v <= 32767))) throw new Plain('The size stored in this scan makes no sense. Its header is damaged.');
  const volumes = Math.max(1, dim.slice(4, dim[0]! + 1).reduce((a, v) => a * Math.max(1, v), 1));
  const scale = [1, 1000, 1, 0.001][units & 7] ?? 1;
  const mm = [1, 2, 3].map((i) => Math.abs(pix[i]!) * scale || 1) as [number, number, number];
  // Columns of m say how far right, forward and up one step along each stored axis goes.
  let m: number[][] = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  if (s > 0) { const p = two ? 400 : 280, f = two ? f64 : f32, w = two ? 8 : 4; m = [0, 1, 2].map((i) => list(p + i * 4 * w, 3, f)); }
  else if (q > 0) {
    const [B, C, D] = (two ? list(352, 3, f64) : list(256, 3, f32)) as [number, number, number];
    const A = Math.sqrt(Math.max(0, 1 - B * B - C * C - D * D)), side = pix[0]! < 0 ? -1 : 1;
    m = [[A * A + B * B - C * C - D * D, 2 * (B * C - A * D), 2 * (B * D + A * C) * side], [2 * (B * C + A * D), A * A + C * C - B * B - D * D, 2 * (C * D - A * B) * side], [2 * (B * D - A * C), 2 * (C * D + A * B), (A * A + D * D - B * B - C * C) * side]];
  }
  const axes: Nifti['axes'] = [];
  const left = new Set([0, 1, 2]);
  for (const row of m) {
    let best = -1;
    for (const c of left) if (best < 0 || Math.abs(row[c]!) / mm[c]! > Math.abs(row[best]!) / mm[best]!) best = c;
    left.delete(best);
    axes.push({ axis: best as 0 | 1 | 2, flip: row[best]! < 0 });
  }
  const start = where >= hs ? where : hs + 4;
  const n = size[0] * size[1] * size[2];
  if (n > 600_000_000) throw new Plain('This scan is larger than this view can hold.');
  if (start + t[2] > b.length) throw new Plain('This scan has a header but no picture data. It is cut off.');
  return { version: two ? 2 : 1, dim: size, volumes, mm, every: dim[0]! >= 4 ? Math.abs(pix[4]!) * ({ 16: 0.001, 24: 1e-6 }[units & 56] ?? 1) : 0, type: t[0], kind: t[1], colour: t[3], le: r.le, at: start,
    slope: slope && Number.isFinite(slope) ? slope : 1, shift: slope && Number.isFinite(shift) ? shift : 0, range, about: text(two ? 240 : 148, 80), intent: text(two ? 508 : 328, 16), axes, placed: s > 0 || q > 0 };
}

/** One volume of a scan, as stored. */
export function volume(b: Uint8Array, n: Nifti, i: number): Num {
  const count = n.dim[0] * n.dim[1] * n.dim[2] * (n.colour || 1);
  const w = { u8: 1, i8: 1, i16: 2, u16: 2, i32: 4, u32: 4, i64: 8, u64: 8, f32: 4, f64: 8 }[n.kind];
  return numbers(b, n.at + i * count * w, count, n.kind, n.le);
}

export interface Card { key: string; value: string; comment: string }
export interface Hdu {
  kind: string;
  name: string;
  cards: Card[];
  bitpix: number;
  naxis: number[];
  at: number;
  size: number;
  /** True when it holds pixels this view can draw. */
  picture: boolean;
}

export const card = (h: Hdu, k: string) => h.cards.find((c) => c.key === k)?.value;

/** Reads the chain of headers in a FITS file. */
export function readFits(b: Uint8Array): Hdu[] {
  if (!startsWith(b, 'SIMPLE  =')) throw new Plain('This is not a readable FITS file. Its header is damaged.');
  const out: Hdu[] = [];
  let p = 0;
  while (p + 2880 <= b.length && out.length < 1000) {
    const cards: Card[] = [];
    let q = p, done = false;
    for (; q + 80 <= b.length && cards.length < 20_000; q += 80) {
      const line = ascii(b, q, q + 80);
      const key = line.slice(0, 8).trim();
      if (key === 'END') { q += 80; done = true; break; }
      if (line.slice(8, 10) === '= ') {
        const m = /^\s*(?:'((?:[^']|'')*)'|([^/]*))\s*(?:\/\s*(.*))?$/.exec(line.slice(10));
        cards.push({ key, value: (m?.[1]?.replace(/''/g, "'") ?? m?.[2] ?? '').trim(), comment: (m?.[3] ?? '').trim() });
      } else if (key === 'CONTINUE' && cards.length) { const last = cards.at(-1)!; last.value = last.value.replace(/&$/, '') + (/'((?:[^']|'')*)'/.exec(line)?.[1] ?? '').trimEnd(); }
      else if (line.trim()) cards.push({ key, value: line.slice(8).trim(), comment: '' });
    }
    if (!done) { if (!out.length) throw new Plain('The header of this FITS file never ends. It is cut off or damaged.'); break; }
    const get = (k: string) => cards.find((c) => c.key === k)?.value;
    if (out.length && !get('XTENSION')) break;
    const n = Math.max(0, Math.min(999, Number(get('NAXIS')) || 0));
    const naxis = Array.from({ length: n }, (_, i) => Math.max(0, Number(get(`NAXIS${i + 1}`)) || 0));
    const bitpix = Number(get('BITPIX')) || 8;
    const at = Math.ceil(q / 2880) * 2880;
    const size = n ? (Math.abs(bitpix) / 8) * (Number(get('GCOUNT')) || 1) * ((Number(get('PCOUNT')) || 0) + naxis.reduce((a, v) => a * v, 1)) : 0;
    if (!Number.isSafeInteger(size)) throw new Plain('The size stored in this FITS file makes no sense. Its header is damaged.');
    const ext = get('XTENSION') ?? '';
    const kind = !out.length || ext === 'IMAGE' ? 'Image' : ext === 'BINTABLE' ? (get('ZIMAGE') === 'T' ? 'Compressed image' : 'Table') : ext === 'TABLE' ? 'Text table' : ext || 'Unknown';
    out.push({ kind: kind === 'Image' && !size ? 'Header only' : kind, name: get('EXTNAME') ?? '', cards, bitpix, naxis, at, size, picture: kind === 'Image' && n >= 1 && size > 0 && at < b.length });
    p = at + Math.ceil(size / 2880) * 2880;
  }
  if (!out.length) throw new Plain('This FITS file is cut off before its first header ends.');
  return out;
}

/** One flat plane of a FITS image as real values, bottom row first as the format keeps it. */
export function fitsPlane(b: Uint8Array, h: Hdu, plane: number): { w: number; h: number; v: Float32Array; cut: boolean } {
  const w = h.naxis[0]!, ht = h.naxis[1] ?? 1, n = w * ht, step = Math.abs(h.bitpix) / 8;
  if (n > 268_000_000) throw new Plain(`This image is ${w} × ${ht} pixels, which is more than a browser can draw.`);
  const kind = ({ 8: 'u8', 16: 'i16', 32: 'i32', 64: 'i64', [-32]: 'f32', [-64]: 'f64' } as Record<number, Nifti['kind']>)[h.bitpix];
  if (!kind) throw new Plain(`This image stores ${h.bitpix}-bit samples, which are not part of the FITS format.`);
  const at = h.at + plane * n * step, raw = numbers(b, at, n, kind, false), v = new Float32Array(n);
  const k = Number(card(h, 'BSCALE') ?? 1) || 1, z = Number(card(h, 'BZERO') ?? 0) || 0, blank = h.bitpix > 0 && card(h, 'BLANK') !== undefined ? Number(card(h, 'BLANK')) : NaN;
  const have = Math.max(0, Math.floor((b.length - at) / step));
  for (let i = 0; i < n; i++) v[i] = i >= have || raw[i] === blank ? NaN : raw[i]! * k + z;
  return { w, h: ht, v, cut: have < n };
}

export type Stretch = 'Linear' | 'Log' | 'Asinh';
/** Maps a value between lo and hi to 0..1. Log and asinh lift faint detail. */
export function stretch(kind: Stretch, lo: number, hi: number): (v: number) => number {
  const d = hi - lo || 1;
  if (kind === 'Log') { const k = Math.log(1001); return (v) => Math.log(1 + 1000 * Math.min(1, Math.max(0, (v - lo) / d))) / k; }
  if (kind === 'Asinh') { const k = Math.asinh(30); return (v) => Math.asinh(30 * Math.min(1, Math.max(0, (v - lo) / d))) / k; }
  return (v) => Math.min(1, Math.max(0, (v - lo) / d));
}
