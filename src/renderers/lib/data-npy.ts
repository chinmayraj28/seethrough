import { MB } from '../../core/bytes';
import { hexs, latin, Reader, SHORT, utf8 } from './data-bin';
import { parseLoose } from './data-json';
import { cut, type Nd } from './data-nd';

type Descr = string | [string, Descr, number[]?][];
export interface NpyHead { descr: Descr; fortran: boolean; shape: number[]; at: number }

/** The header is a Python literal. It is read as text, never evaluated. */
export function npyHead(b: Uint8Array): NpyHead {
  if (b[0] !== 0x93 || latin(b.subarray(1, 6)) !== 'NUMPY') throw new Error('This is not a NumPy array.');
  const r = new Reader(b).skip(6);
  const major = r.u8();
  r.u8();
  const n = major >= 2 ? r.u32() : r.u16();
  if (n > 16 * MB) throw new Error('The header of this array is damaged.');
  const text = r.utf8(n);
  let v: Map<string, unknown>;
  try {
    const json = text.replace(/'(?:[^'\\]|\\.)*'|\(|\)|\bTrue\b|\bFalse\b|\bNone\b|(\d)L\b/g, (m, d: string) => ({ '(': '[', ')': ']', True: 'true', False: 'false', None: 'null' }[m] ?? (d ?? m)));
    v = parseLoose(json).value as Map<string, unknown>;
  } catch { throw new Error('The header of this array is damaged.'); }
  const shape = v.get?.('shape');
  if (!Array.isArray(shape) || shape.some((x) => typeof x !== 'number' || !(x >= 0)) || shape.length > 64) throw new Error('The header of this array is damaged.');
  return { descr: v.get('descr') as Descr, fortran: v.get('fortran_order') === true, shape: shape as number[], at: r.p };
}

const UNITS: Record<string, number> = { Y: 0, M: 0, W: 604800000, D: 86400000, h: 3600000, m: 60000, s: 1000, ms: 1, us: 1e-3, ns: 1e-6 };
const f16 = (n: number) => { const s = n >> 15 ? -1 : 1, e = (n >> 10) & 31, f = n & 1023; return e === 31 ? (f ? NaN : s * Infinity) : s * (e ? 2 ** (e - 15) * (1 + f / 1024) : 2 ** -24 * f); };
const cx = (re: number, im: number) => `${re}${im < 0 || Object.is(im, -0) ? '-' : '+'}${Math.abs(im)}j`;

export interface Kind { size: number; name: string; numeric: boolean; fields?: string[]; get(r: Reader): unknown }

export function kindOf(d: Descr, deep = 0): Kind {
  if (deep > 20) throw new Error('This array has records nested too deeply.');
  if (Array.isArray(d)) {
    const parts = d.map((f) => {
      const k = kindOf(f[1], deep + 1), n = (f[2] ?? []).reduce((a, b) => a * b, 1);
      return { name: Array.isArray(f[0]) ? String(f[0][0]) : String(f[0]), size: k.size * n, get: f[2] ? (r: Reader) => Array.from({ length: n }, () => k.get(r)) : k.get };
    });
    return { size: parts.reduce((n, p) => n + p.size, 0), name: 'record', numeric: false, fields: parts.map((p) => p.name || 'padding'), get: (r) => parts.map((p) => p.get(r)) };
  }
  const m = /^([<>|=]?)([a-zA-Z?])(\d*)(?:\[(\d*)(\w+)\])?$/.exec(String(d));
  if (!m) throw new Error(`This array stores a type that is not known here: ${String(d).slice(0, 60)}.`);
  const le = m[1] !== '>', t = m[2]!, n = +(m[3] || 1);
  const with_ = (f: (r: Reader) => unknown) => (r: Reader) => { r.le = le; return f(r); };
  const of = (size: number, name: string, f: (r: Reader) => unknown, numeric = true): Kind => ({ size, name: `${name}${!le && size > 1 ? ', big-endian' : ''}`, numeric, get: with_(f) });
  switch (t + n) {
    case 'b1': case '?1': return of(1, 'true or false', (r) => r.u8() !== 0, true);
    case 'i1': return of(1, 'int8', (r) => r.i8()); case 'u1': return of(1, 'uint8', (r) => r.u8());
    case 'i2': return of(2, 'int16', (r) => r.i16()); case 'u2': return of(2, 'uint16', (r) => r.u16());
    case 'i4': return of(4, 'int32', (r) => r.i32()); case 'u4': return of(4, 'uint32', (r) => r.u32());
    case 'i8': return of(8, 'int64', (r) => r.i64()); case 'u8': return of(8, 'uint64', (r) => r.u64());
    case 'f2': return of(2, 'float16', (r) => f16(r.u16())); case 'f4': return of(4, 'float32', (r) => Number(r.f32().toPrecision(8))); case 'f8': return of(8, 'float64', (r) => r.f64());
    case 'c8': return of(8, 'complex64', (r) => cx(Number(r.f32().toPrecision(8)), Number(r.f32().toPrecision(8))), false); case 'c16': return of(16, 'complex128', (r) => cx(r.f64(), r.f64()), false);
  }
  if (t === 'S' || t === 'a') return of(n, `text of ${n} bytes`, (r) => utf8(r.bytes(n)).replace(/\0+$/, ''), false);
  if (t === 'U') return of(n * 4, `text of ${n} characters`, (r) => { let s = ''; for (let i = 0; i < n; i++) { const c = r.u32(); if (c && c < 0x110000) s += String.fromCodePoint(c); } return s; }, false);
  if (t === 'V') return of(n, `${n} raw bytes`, (r) => `0x${hexs(r.bytes(n).subarray(0, 64))}`, false);
  if ((t === 'M' || t === 'm') && n === 8) {
    const unit = m[5] ?? 'generic', k = +(m[4] || 1);
    return of(8, `${t === 'M' ? 'date' : 'duration'}${m[5] ? ` (${m[4] ?? ''}${unit})` : ''}`, (r) => {
      const v = r.i64();
      if (v === -(2n ** 63n)) return 'not a time';
      if (t === 'm') return `${v * BigInt(k)} ${unit}`;
      const x = Number(v) * k;
      const d = unit === 'Y' ? new Date(Date.UTC(1970, 0) ) : new Date(x * (UNITS[unit] ?? 1));
      if (unit === 'Y') d.setUTCFullYear(1970 + x);
      if (unit === 'M') { d.setTime(Date.UTC(1970, 0)); d.setUTCMonth(x); }
      if (Number.isNaN(+d)) return String(v);
      return unit === 'Y' ? d.toISOString().slice(0, 4) : unit === 'M' ? d.toISOString().slice(0, 7) : unit === 'D' || unit === 'W' ? d.toISOString().slice(0, 10) : d.toISOString().replace('T', ' ').replace('Z', '');
    }, false);
  }
  if (t === 'O') throw new Error('This array holds Python objects, which are stored as a pickle.');
  throw new Error(`This array stores a type that is not known here: ${String(d).slice(0, 60)}.`);
}

/** A .npy file as an array whose items are read from disk when needed. */
export async function npy(file: Blob): Promise<Nd & { fortran: boolean; at: number; objects: boolean }> {
  let b = new Uint8Array(await file.slice(0, 65536).arrayBuffer());
  const need = b.length > 12 && b[6]! >= 2 ? new DataView(b.buffer).getUint32(8, true) + 12 : 0;
  if (need > b.length && need < 16 * MB) b = new Uint8Array(await file.slice(0, need).arrayBuffer());
  const { descr, fortran, shape, at } = npyHead(b);
  if (typeof descr === 'string' && /O/.test(descr)) return { shape, type: 'Python objects', numeric: false, fortran, at, objects: true, read: () => [] };
  const k = kindOf(descr);
  const total = shape.reduce((n, x) => n * x, 1);
  if (total * k.size > file.size - at) throw new Error(SHORT);
  const load = async (from: number, n: number) => {
    const r = new Reader(new Uint8Array(await file.slice(at + from * k.size, at + (from + n) * k.size).arrayBuffer()));
    return Array.from({ length: n }, () => k.get(r));
  };
  let whole: Promise<unknown[]> | undefined;
  return {
    shape, type: k.name, numeric: k.numeric, fields: k.fields, fortran, at, objects: false,
    async read(lo, hi) {
      const d = shape.length;
      if (!d) return load(0, 1);
      if (fortran && d > 1) {
        if (total > 30_000_000) throw new Error('This array is stored column by column and is too large to rearrange here.');
        whole ??= load(0, total);
        return cut(await whole, shape, lo, hi, true);
      }
      // Rows are next to each other on disk, so one slice covers the block.
      const row = shape[d - 1]!;
      let base = 0;
      for (let i = 0; i < d - 1; i++) base = base * shape[i]! + lo[i]!;
      if (d === 1) return load(lo[0]!, hi[0]! - lo[0]!);
      const span = lo.slice(0, d - 1).reduce((n, x, i) => n * (hi[i]! - x), 1);
      if (span === hi[d - 2]! - lo[d - 2]!) {
        if (lo[d - 1] === 0 && hi[d - 1] === row) return load(base * row, span * row);
        const out: unknown[] = [];
        for (let i = 0; i < span; i++) out.push(...(await load((base + i) * row + lo[d - 1]!, hi[d - 1]! - lo[d - 1]!)));
        return out;
      }
      const n = shape.slice(-3).reduce((a, x) => a * x, 1), start = (Math.floor((base * row) / n)) * n;
      return load(start, n); // a whole picture with a colour dimension
    },
  };
}
