import { num, Reader, SHORT, utf8 } from './data-bin';
import { parseJson } from './data-json';

export interface Tensor { name: string; shape: number[]; type: string; count: number; bytes: number; at: number; end: number }
export interface Weights { format: string; tensors: Tensor[]; meta: Map<string, unknown>; facts: [string, string][]; odd: string }

const BITS: Record<string, number> = { BOOL: 8, U8: 8, I8: 8, F8_E5M2: 8, F8_E4M3: 8, F8_E8M0: 8, I16: 16, U16: 16, F16: 16, BF16: 16, I32: 32, U32: 32, F32: 32, C64: 64, F64: 64, I64: 64, U64: 64, F4: 4, F6_E2M3: 6, F6_E3M2: 6 };

export function safetensors(head: Uint8Array, base: number, total: number): Weights {
  let v: unknown;
  try { v = parseJson(utf8(head)).value; } catch { throw new Error('The header of this file is damaged.'); }
  const entries = v instanceof Map ? [...v] : v && typeof v === 'object' && !Array.isArray(v) ? Object.entries(v) : null;
  if (!entries) throw new Error('The header of this file is damaged.');
  const get = (o: unknown, k: string) => (o instanceof Map ? o.get(k) : (o as Record<string, unknown> | null)?.[k]);
  const tensors: Tensor[] = [], meta = new Map<string, unknown>();
  let wrong = 0;
  for (const [name, x] of entries as [string, unknown][]) {
    if (name === '__metadata__') {
      for (const [k, s] of (x instanceof Map ? [...x] : Object.entries(x ?? {})) as [string, unknown][]) {
        let y = s;
        if (typeof s === 'string' && /^[[{]/.test(s)) try { y = parseJson(s).value; } catch { /* plain text */ }
        meta.set(k, y);
      }
      continue;
    }
    const shape = get(x, 'shape') as number[], off = get(x, 'data_offsets') as number[], type = String(get(x, 'dtype'));
    if (!Array.isArray(shape) || !Array.isArray(off) || off.length !== 2 || [...shape, ...off].some((n) => typeof n !== 'number' || n < 0)) throw new Error('The header of this file is damaged.');
    const count = shape.reduce((n, d) => n * d, 1), bytes = off[1]! - off[0]!;
    if (bytes < 0 || (BITS[type] && Math.ceil((count * BITS[type]!) / 8) !== bytes)) wrong++;
    tensors.push({ name, shape, type, count, bytes, at: base + off[0]!, end: base + off[1]! });
  }
  void total;
  return { format: 'Safetensors', tensors, meta, facts: [], odd: wrong ? `${num(wrong)} ${wrong === 1 ? 'tensor takes' : 'tensors take'} a different amount of space than the shape needs.` : '' };
}

// name, items per block, bytes per block
const GT: Record<number, [string, number, number]> = { 0: ['F32', 1, 4], 1: ['F16', 1, 2], 2: ['Q4_0', 32, 18], 3: ['Q4_1', 32, 20], 6: ['Q5_0', 32, 22], 7: ['Q5_1', 32, 24], 8: ['Q8_0', 32, 34], 9: ['Q8_1', 32, 36], 10: ['Q2_K', 256, 84], 11: ['Q3_K', 256, 110], 12: ['Q4_K', 256, 144], 13: ['Q5_K', 256, 176], 14: ['Q6_K', 256, 210], 15: ['Q8_K', 256, 292], 16: ['IQ2_XXS', 256, 66], 17: ['IQ2_XS', 256, 74], 18: ['IQ3_XXS', 256, 104], 19: ['IQ1_S', 256, 50], 20: ['IQ4_NL', 32, 18], 21: ['IQ3_S', 256, 110], 22: ['IQ2_S', 256, 82], 23: ['IQ4_XS', 256, 136], 24: ['I8', 1, 1], 25: ['I16', 1, 2], 26: ['I32', 1, 4], 27: ['I64', 1, 8], 28: ['F64', 1, 8], 29: ['IQ1_M', 256, 56], 30: ['BF16', 1, 2], 34: ['TQ1_0', 256, 54], 35: ['TQ2_0', 256, 66] };

/** Reads the header of a GGUF file. Throws a RangeError when `b` ends inside it. */
export function gguf(b: Uint8Array, total: number): Weights {
  try { return read(b, total); } catch (e) { if (e instanceof Error && e.message === SHORT) throw new RangeError(SHORT); throw e; }
}

function read(b: Uint8Array, total: number): Weights {
  const r = new Reader(b).skip(4);
  let version = r.u32();
  if (version > 0xffff) { r.le = false; r.seek(4); version = r.u32(); }
  if (version < 1 || version > 20) throw new Error('The header of this file is damaged.');
  const n = () => (version === 1 ? r.u32() : r.n64());
  const str = () => r.utf8(n());
  const tensorsN = n(), keysN = n();
  if (tensorsN > total / 8 || keysN > total / 8) throw new Error('The header of this file is damaged.');
  const small = (x: bigint) => (x >= -9007199254740991n && x <= 9007199254740991n ? Number(x) : x);
  const value = (t: number, deep = 0): unknown => {
    switch (t) {
      case 0: return r.u8(); case 1: return r.i8(); case 2: return r.u16(); case 3: return r.i16(); case 4: return r.u32(); case 5: return r.i32();
      case 6: return Number(r.f32().toPrecision(8)); case 7: return r.u8() !== 0; case 8: return str(); case 10: return small(r.u64()); case 11: return small(r.i64()); case 12: return r.f64();
      case 9: { if (deep > 8) break; const k = r.u32(), c = n(); if (c > total) break; const out: unknown[] = []; for (let i = 0; i < c; i++) out.push(value(k, deep + 1)); return out; }
    }
    throw new Error('The header of this file is damaged.');
  };
  const meta = new Map<string, unknown>();
  for (let i = 0; i < keysN; i++) { const k = str(); meta.set(k, value(r.u32())); }
  const tensors: Tensor[] = [];
  for (let i = 0; i < tensorsN; i++) {
    const name = str(), d = r.u32();
    if (d > 16) throw new Error('The header of this file is damaged.');
    const shape = Array.from({ length: d }, n), t = r.u32(), at = r.n64(), g = GT[t], count = shape.reduce((x, y) => x * y, 1);
    tensors.push({ name, shape, type: g?.[0] ?? `type ${t}`, count, bytes: g ? Math.ceil(count / g[1]) * g[2] : 0, at, end: 0 });
  }
  const align = Number(meta.get('general.alignment') ?? 32) || 32, base = Math.ceil(r.p / align) * align;
  for (const t of tensors) { t.at += base; t.end = t.at + t.bytes; }
  const s = (k: string) => { const v = meta.get(k); return v === undefined ? '' : typeof v === 'number' ? num(v) : String(v); };
  const arch = s('general.architecture');
  return { format: `GGUF version ${version}`, tensors, meta, odd: '', facts: [['Model', s('general.name')], ['Architecture', arch], ['Context length', s(`${arch}.context_length`)], ['Layers', s(`${arch}.block_count`)], ['License', s('general.license')]].filter((x) => x[1]) as [string, string][] };
}
