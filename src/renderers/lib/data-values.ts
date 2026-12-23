import { hexs, num, utf8 } from './data-bin';

/** A value kept as the text that was in the file, e.g. a number too long for JavaScript. */
export class Raw {
  constructor(readonly text: string, readonly cls: 'num' | 'lit' | 'str' | 'bad' | 'dim' = 'num', readonly type = '') {}
}
/** A value with a type label, e.g. a CBOR tag or a Minecraft number type. */
export class Typed {
  constructor(readonly type: string, readonly value: unknown) {}
}
/** A named thing with parts, shown like a constructor call. Nothing is ever called. */
export class Made {
  constructor(public name: string, readonly parts: [string, unknown][] = []) {}
}
/** A list whose items are produced when they are looked at. */
export class Lazy {
  private seen = new Map<number, unknown>();
  constructor(readonly length: number, private readonly make: (i: number) => unknown, readonly word = 'records') {}
  get(i: number): unknown {
    if (this.seen.has(i)) return this.seen.get(i);
    const v = this.make(i);
    if (this.seen.size > 20000) this.seen.clear();
    this.seen.set(i, v);
    return v;
  }
}

export interface Desc { text: string; cls: string; type?: string; full?: string; bytes?: Uint8Array }
export interface Kid { key: string | null; value: unknown; seg: string }
export interface Kids { n: number; at(i: number): Kid }
export interface Model {
  describe(v: unknown): Desc;
  kids(v: unknown): Kids | null;
  /** The text a search looks at. Empty for branches. */
  words(v: unknown): string;
}

type Typd = ArrayLike<number | bigint> & ArrayBufferView;
const isTyped = (v: unknown): v is Typd => ArrayBuffer.isView(v) && !(v instanceof DataView) && !(v instanceof Uint8Array);
const plain = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;

const quote = (s: string, max = 300) => (s.length > max ? `${JSON.stringify(s.slice(0, max)).slice(0, -1)}…` : JSON.stringify(s));
const names = new WeakMap<object, unknown[]>();
const keysOf = (v: object): string[] => {
  let k = names.get(v) as string[] | undefined;
  if (!k) names.set(v, (k = Object.keys(v)));
  return k;
};
const entriesOf = (v: Map<unknown, unknown>): [unknown, unknown][] => {
  let k = names.get(v) as [unknown, unknown][] | undefined;
  if (!k) names.set(v, (k = [...v]));
  return k;
};
export const seg = (k: string) => (/^[A-Za-z_$][\w$]*$/.test(k) ? `.${k}` : `[${JSON.stringify(k)}]`);
const keyText = (k: unknown): string => (typeof k === 'string' ? k : k instanceof Uint8Array ? readable(k) : model.describe(k).text);

/** Bytes as text when they are text, otherwise as hex. */
export function readable(b: Uint8Array): string {
  if (b.length <= 256 && b.every((v) => v >= 32 && v !== 127)) {
    const s = utf8(b);
    if (!s.includes('\ufffd')) return s;
  }
  return `0x${hexs(b.subarray(0, 40))}${b.length > 40 ? '…' : ''}`;
}

function preview(v: unknown): string {
  const k = model.kids(v);
  if (!k || !k.n) return '';
  let s = '';
  for (let i = 0; i < Math.min(k.n, 12) && s.length < 90; i++) {
    const c = k.at(i);
    const d = c.value === v ? null : light(c.value);
    if (!d) continue;
    s += `${s ? ', ' : ''}${c.key !== null && !/^\d+$/.test(c.key) ? `${c.key}: ` : ''}${d.length > 40 ? `${d.slice(0, 40)}…` : d}`;
  }
  return s;
}
/** Short text for simple values only, so a preview never walks down a deep file. */
const light = (v: unknown): string | null => (typeof v === 'string' ? quote(v, 40) : v === null || typeof v !== 'object' ? String(v) : v instanceof Raw ? v.text : null);

const count = (n: number, one: string, many = `${one}s`) => `${num(n)} ${n === 1 ? one : many}`;

export const model: Model = {
  describe(v) {
    if (v === null) return { text: 'null', cls: 'lit' };
    if (v === undefined) return { text: 'undefined', cls: 'lit' };
    if (typeof v === 'string') return { text: quote(v), cls: 'str', full: v };
    if (typeof v === 'number' || typeof v === 'bigint') return { text: Object.is(v, -0) ? '-0' : String(v), cls: 'num' };
    if (typeof v === 'boolean') return { text: String(v), cls: 'lit' };
    if (v instanceof Date) return { text: Number.isNaN(+v) ? 'invalid date' : v.toISOString(), cls: 'lit' };
    if (v instanceof Raw) return { text: v.text.length > 300 ? `${v.text.slice(0, 300)}…` : v.text, cls: v.cls, type: v.type, full: v.text };
    if (v instanceof Typed) { const d = model.describe(v.value); return { ...d, type: v.type }; }
    if (v instanceof Uint8Array) return { text: v.length <= 24 && v.length ? readable(v) : count(v.length, 'byte'), cls: 'dim', type: v.length <= 24 ? count(v.length, 'byte') : '', bytes: v };
    if (isTyped(v)) return { text: `[${count(v.length, 'number')}]`, cls: 'dim' };
    if (v instanceof Lazy) return { text: `[${num(v.length)} ${v.word}]`, cls: 'dim' };
    if (v instanceof Made) return { text: v.name, cls: 'k' };
    if (Array.isArray(v)) return { text: v.length ? `[${count(v.length, 'item')}]` : '[]', cls: 'dim', type: preview(v) };
    if (v instanceof Map) return { text: v.size ? `{${count(v.size, 'key')}}` : '{}', cls: 'dim', type: preview(v) };
    if (plain(v)) { const n = keysOf(v).length; return { text: n ? `{${count(n, 'key')}}` : '{}', cls: 'dim', type: preview(v) }; }
    return { text: String(v), cls: 'dim' };
  },
  words(v) {
    if (typeof v === 'string') return v;
    if (typeof v !== 'object' || v === null) return String(v);
    if (v instanceof Typed) return model.words(v.value);
    if (v instanceof Raw) return v.text;
    if (v instanceof Made) return v.name;
    if (v instanceof Uint8Array) return v.length <= 256 ? readable(v) : '';
    return v instanceof Date ? model.describe(v).text : '';
  },
  kids(v) {
    if (typeof v !== 'object' || v === null || v instanceof Date || v instanceof Raw || v instanceof Uint8Array) return null;
    if (v instanceof Typed) return model.kids(v.value);
    if (v instanceof Lazy) return v.length ? { n: v.length, at: (i) => ({ key: String(i), value: v.get(i), seg: `[${i}]` }) } : null;
    if (v instanceof Made) return v.parts.length ? { n: v.parts.length, at: (i) => ({ key: v.parts[i]![0], value: v.parts[i]![1], seg: seg(v.parts[i]![0]) }) } : null;
    if (Array.isArray(v) || isTyped(v)) return v.length ? { n: v.length, at: (i) => ({ key: String(i), value: v[i], seg: `[${i}]` }) } : null;
    if (v instanceof Map) {
      if (!v.size) return null;
      const e = entriesOf(v);
      return { n: e.length, at: (i) => { const k = keyText(e[i]![0]); return { key: k, value: e[i]![1], seg: typeof e[i]![0] === 'string' ? seg(k) : `[${k}]` }; } };
    }
    const k = keysOf(v);
    return k.length ? { n: k.length, at: (i) => ({ key: k[i]!, value: (v as Record<string, unknown>)[k[i]!], seg: seg(k[i]!) }) } : null;
  },
};

/** JSON text of a value, or null when it is too large or too deep to copy. */
export function toText(v: unknown, m: Model = model): string | null {
  let left = 4_000_000;
  const go = (x: unknown, pad: string): string => {
    if (left < 0 || pad.length > 200) throw new Error('big');
    const ks = m.kids(x);
    if (!ks) {
      const d = m.describe(x);
      const s = d.bytes ? JSON.stringify(readable(d.bytes)) : typeof x === 'string' || x instanceof Date ? JSON.stringify(x) : (d.full ?? d.text);
      left -= s.length;
      return s;
    }
    const inner = x instanceof Typed ? x.value : x;
    const list = Array.isArray(inner) || inner instanceof Lazy || isTyped(inner);
    const out: string[] = [];
    for (let i = 0; i < ks.n; i++) {
      const c = ks.at(i);
      left -= 4;
      out.push(`${pad}  ${list ? '' : `${JSON.stringify(c.key)}: `}${go(c.value, `${pad}  `)}`);
    }
    return `${list ? '[' : '{'}\n${out.join(',\n')}\n${pad}${list ? ']' : '}'}`;
  };
  try { return go(v, ''); } catch { return null; }
}
