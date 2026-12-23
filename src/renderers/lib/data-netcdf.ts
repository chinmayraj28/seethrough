import { latin, Reader, SHORT, utf8 } from './data-bin';

// Reads the classic NetCDF formats (CDF 1, 2 and 5). NetCDF 4 files are HDF5.

const T: Record<number, [string, number, 'i8' | 'u8' | 'i16' | 'u16' | 'i32' | 'u32' | 'f32' | 'f64' | 'i64' | 'u64']> = { 1: ['int8', 1, 'i8'], 2: ['text', 1, 'u8'], 3: ['int16', 2, 'i16'], 4: ['int32', 4, 'i32'], 5: ['float32', 4, 'f32'], 6: ['float64', 8, 'f64'], 7: ['uint8', 1, 'u8'], 8: ['uint16', 2, 'u16'], 9: ['uint32', 4, 'u32'], 10: ['int64', 8, 'i64'], 11: ['uint64', 8, 'u64'] };
export type Attrs = [string, unknown][];
export interface NcVar { name: string; dims: string[]; shape: number[]; type: string; attrs: Attrs; text: boolean; read(lo: number[], hi: number[]): unknown[] }
export interface Netcdf { version: number; dims: { name: string; size: number; grows: boolean }[]; attrs: Attrs; vars: NcVar[]; short: boolean }

export function readNetcdf(b: Uint8Array): Netcdf {
  const r = new Reader(b, false).skip(3), version = r.u8();
  const n = () => (version === 5 ? r.n64() : r.u32());
  const many = () => { const x = n(); if (x > r.left) throw new Error(SHORT); return x; };
  const pad = () => { r.p = Math.min(b.length, Math.ceil(r.p / 4) * 4); };
  const name = () => { const s = r.utf8(n()); pad(); return s; };
  const list = <V>(tag: number, f: () => V): V[] => { const t = r.u32(), k = many(); if (t !== tag && (t || k)) throw new Error('The header of this file is damaged.'); return Array.from({ length: k }, f); };
  const attrs = (): Attrs => list(12, () => {
    const k = name(), t = T[r.u32()], c = many();
    if (!t) throw new Error('The header of this file is damaged.');
    const v: unknown = t[0] === 'text' ? utf8(r.bytes(c)).replace(/\0+$/, '') : Array.from({ length: c }, () => tidy(r[t[2]](), t[2]));
    pad();
    return [k, Array.isArray(v) && v.length === 1 ? v[0] : v] as [string, unknown];
  });
  let records = n();
  const dims = list(10, () => { const k = name(), s = n(); return { name: k, size: s, grows: s === 0 }; });
  const all = attrs();
  const raw = list(11, () => {
    const k = name(), d = Array.from({ length: many() }, n), a = attrs(), t = T[r.u32()];
    if (!t || d.some((x) => !dims[x])) throw new Error('The header of this file is damaged.');
    n();
    const begin = version === 1 ? r.u32() : r.n64();
    return { name: k, d, a, t, begin, grows: d.length > 0 && dims[d[0]!]!.grows, item: (d.length && dims[d[0]!]!.grows ? d.slice(1) : d).reduce((x, i) => x * dims[i]!.size, 1) * t[1] };
  });
  const rec = raw.filter((v) => v.grows), stride = rec.length === 1 ? rec[0]!.item : rec.reduce((x, v) => x + Math.ceil(v.item / 4) * 4, 0);
  const claimed = records;
  if (records >= 0xffffffff || (stride && rec.length && Math.min(...rec.map((v) => v.begin)) + records * stride > b.length + stride)) records = stride && rec.length ? Math.max(0, Math.floor((b.length - Math.min(...rec.map((v) => v.begin))) / stride)) : 0;
  for (const d of dims) if (d.grows) d.size = records;
  let short = claimed < 0xffffffff && records < claimed;
  const vars = raw.map((v): NcVar => {
    const shape = v.d.map((i) => dims[i]!.size), size = v.t[1];
    const inner = shape.slice(v.grows ? 1 : 0);
    if (v.begin + v.item > b.length && (!v.grows || records)) short = true;
    return {
      name: v.name, dims: v.d.map((i) => dims[i]!.name), shape, type: v.t[0], attrs: v.a, text: v.t[0] === 'text',
      read(lo, hi) {
        const out: unknown[] = [], q = new Reader(b, false), at = [...lo], d = shape.length;
        const one = () => (v.t[0] === 'text' ? String.fromCharCode(q.u8()) : tidy(q[v.t[2]](), v.t[2]));
        if (!d) { q.seek(v.begin); return [one()]; }
        if (lo.some((x, i) => x >= hi[i]!)) return out;
        for (;;) {
          let p = 0;
          for (let i = 0; i < inner.length; i++) p = p * inner[i]! + at[v.grows ? i + 1 : i]!;
          const last = d - 1;
          if (v.grows && d === 1) for (let j = lo[0]!; j < hi[0]!; j++) { q.seek(v.begin + j * stride); out.push(one()); }
          else { q.seek(v.begin + (v.grows ? at[0]! * stride : 0) + p * size); for (let j = lo[last]!; j < hi[last]!; j++) out.push(one()); }
          let i = d - 2;
          while (i >= 0 && ++at[i]! >= hi[i]!) { at[i] = lo[i]!; i--; }
          if (i < 0) return out;
        }
      },
    };
  });
  return { version, dims, attrs: all, vars, short };
}
const tidy = (v: number | bigint, t: string) => (t === 'f32' ? Number(Number(v).toPrecision(8)) : v);
export const ncText = (v: NcVar) => latin(Uint8Array.from(v.read(v.shape.map(() => 0), v.shape) as string[], (c) => c.charCodeAt(0)));
