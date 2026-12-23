import { MB } from '../../core/bytes';
import { latin, Reader, utf8 } from './data-bin';
import { Made } from './data-values';
import { inflate } from './unpack';

// Reads MATLAB v5 to v7 .mat files. v7.3 files are HDF5.

type Nums = ArrayLike<number | bigint>;
/** A numeric matrix. Items are column by column. */
export class Matrix { constructor(readonly shape: number[], readonly type: string, readonly data: ArrayLike<unknown>, readonly numeric = true) {} }
export interface MatVar { name: string; type: string; shape: number[]; value: unknown }

const TYPES: Record<number, [string, number]> = { 1: ['i8', 1], 2: ['u8', 1], 3: ['i16', 2], 4: ['u16', 2], 5: ['i32', 4], 6: ['u32', 4], 7: ['f32', 4], 9: ['f64', 8], 12: ['i64', 8], 13: ['u64', 8] };
const CLASS: Record<number, string> = { 1: 'cell', 2: 'struct', 3: 'object', 4: 'text', 5: 'sparse', 6: 'double', 7: 'single', 8: 'int8', 9: 'uint8', 10: 'int16', 11: 'uint16', 12: 'int32', 13: 'uint32', 14: 'int64', 15: 'uint64', 16: 'function', 17: 'opaque object' };

interface El { type: number; data: Uint8Array }
function element(r: Reader): El {
  const t = r.u32();
  if (t >>> 16) { const at = r.need(4); return { type: t & 0xffff, data: r.b.subarray(at, at + Math.min(4, t >>> 16)) }; }
  const n = r.u32(), data = r.bytes(n);
  if (t !== 15 && n % 8) r.p = Math.min(r.b.length, r.p + 8 - (n % 8));
  return { type: t, data };
}
function numbers(e: El, le: boolean): Nums {
  const t = TYPES[e.type];
  if (!t) return [];
  const r = new Reader(e.data, le), n = Math.floor(e.data.length / t[1]);
  const out: (number | bigint)[] = new Array(n);
  const f = r[t[0] as 'i8'].bind(r);
  for (let i = 0; i < n; i++) out[i] = f();
  return out;
}

function text(e: El, le: boolean): string {
  if (e.type === 16) return utf8(e.data);
  if (e.type === 17 || e.type === 4) return new TextDecoder(le ? 'utf-16le' : 'utf-16be').decode(e.data);
  return latin(e.data);
}

/** One matrix, which may hold others. */
function matrix(b: Uint8Array, le: boolean, deep: number): MatVar {
  if (deep > 60) throw new Error('This file is nested too deeply to show.');
  if (!b.length) return { name: '', type: 'empty', shape: [0, 0], value: new Matrix([0, 0], 'double', []) };
  const r = new Reader(b, le);
  const fl = numbers(element(r), le), flags = Number(fl[0] ?? 0), cls = flags & 255, type = CLASS[cls] ?? 'unknown';
  if (cls === 17) return { name: utf8(element(r).data), type, shape: [], value: new Made('MATLAB object, stored in a private format') };
  const shape = Array.from(numbers(element(r), le), Number), name = latin(element(r).data);
  const total = shape.reduce((n, x) => n * x, 1);
  if (shape.some((x) => x < 0) || total > 2 ** 31) throw new Error('This file is damaged.');
  const inner = () => { const e = element(r); if (e.type !== 14) throw new Error('This file is damaged.'); return matrix(e.data, le, deep + 1).value; };
  const pack = (items: unknown[]) => (total === 1 ? items[0] : new Matrix(shape, type, items, false));
  let value: unknown;
  if (cls === 1) value = new Matrix(shape, 'cell', Array.from({ length: Math.min(total, 1_000_000) }, inner), false);
  else if (cls === 2 || cls === 3) {
    const made = cls === 3 ? latin(element(r).data) : '';
    const w = Number(numbers(element(r), le)[0] ?? 32), names = element(r).data, keys: string[] = [];
    for (let i = 0; i + w <= names.length && w > 0; i += w) keys.push(latin(names.subarray(i, i + w)).replace(/\0[\s\S]*$/, ''));
    if (total * keys.length > 2_000_000) throw new Error('This file is damaged.');
    value = pack(Array.from({ length: total }, () => { const m = new Map<string, unknown>(keys.map((k) => [k, inner()])); return made ? new Made(made, [...m]) : m; }));
  } else if (cls === 4) {
    const s = text(element(r), le), rows = shape[0] ?? 0, c = rows ? total / rows : 0;
    value = rows <= 1 ? s : Array.from({ length: Math.min(rows, 100000) }, (_, i) => Array.from({ length: c }, (_, j) => s[i + j * rows] ?? '').join('').trimEnd());
  } else if (cls === 5) {
    const ir = numbers(element(r), le), jc = numbers(element(r), le), v = numbers(element(r), le), list: number[][] = [];
    for (let c = 0; c + 1 < jc.length; c++) for (let k = Number(jc[c]); k < Number(jc[c + 1]) && k < v.length; k++) list.push([Number(ir[k]) + 1, c + 1, Number(v[k])]);
    value = new Made(`sparse ${shape.join(' × ')}, ${list.length} stored`, list.slice(0, 200_000).map((x) => [`(${x[0]}, ${x[1]})`, x[2]]));
  } else if (cls === 16) value = new Made('function', [['definition', inner()]]);
  else {
    let d: ArrayLike<unknown> = numbers(element(r), le);
    const bool = !!(flags & 0x200);
    if (d.length < total) throw new Error('This file is damaged.');
    if (flags & 0x800) { const im = numbers(element(r), le), re = d; d = Array.from({ length: total }, (_, i) => { const x = Number(im[i] ?? 0); return `${String(re[i])}${x < 0 ? '-' : '+'}${Math.abs(x)}i`; }); }
    if (bool) d = Array.from(d, (x) => Number(x) !== 0);
    value = new Matrix(shape, bool ? 'logical' : `${flags & 0x800 ? 'complex ' : ''}${type}`, d, !(flags & 0x800));
  }
  return { name, type: value instanceof Matrix ? value.type : type, shape, value };
}

export async function readMat(b: Uint8Array): Promise<{ about: string; vars: MatVar[]; short: boolean }> {
  if (b.length < 128) throw new Error('The file ends in the middle of its header. It is incomplete or damaged.');
  const le = latin(b.subarray(126, 128)) === 'IM';
  const r = new Reader(b, le).seek(128), vars: MatVar[] = [];
  let short = false;
  while (r.left >= 8) {
    try {
      const e = element(r);
      let x = e;
      if (e.type === 15) x = element(new Reader(await inflate(e.data, 'deflate', 1024 * MB), le));
      if (x.type === 14) { const v = matrix(x.data, le, 0); if (v.name || v.type !== 'uint8') vars.push(v); }
    } catch (err) { if (!vars.length) throw err; short = true; break; }
  }
  return { about: latin(b.subarray(0, 116)).trim(), vars, short };
}
