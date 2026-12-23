import { hexs, latin, Reader, utf8 } from './data-bin';
import { parseJson } from './data-json';

// Reads Avro object container files: a JSON schema, then blocks of records.

const BAD = 'This Avro file is damaged.';
type Read = (r: Reader) => unknown;
export interface Field { name: string; type: string; about: string }
export interface Avro { codec: string; schema: unknown; name: string; fields: Field[] | null; meta: [string, string][]; blocks: { from: number; count: number; at: number; size: number }[]; count: number; short: boolean; decode(raw: Uint8Array, count: number): unknown[] }

function long(r: Reader): number | bigint {
  let n = 0, k = 1;
  for (let i = 0; i < 7; i++) {
    const b = r.u8();
    n += (b & 127) * k;
    if (b < 128) return n % 2 ? -(n + 1) / 2 : n / 2;
    k *= 128;
  }
  let big = BigInt(n), s = 49n;
  for (let i = 0; i < 3; i++) {
    const b = r.u8();
    big |= BigInt(b & 127) << s;
    s += 7n;
    if (b < 128) { const v = BigInt.asIntN(64, (big >> 1n) ^ -(big & 1n)); return v >= -9007199254740991n && v <= 9007199254740991n ? Number(v) : v; }
  }
  throw new Error(BAD);
}
const int = (r: Reader): number => { const n = long(r); if (typeof n !== 'number') throw new Error(BAD); return n; };
const len = (r: Reader): number => { const n = int(r); if (n < 0 || n > r.left) throw new Error(BAD); return n; };

type S = string | S[] | Map<string, unknown>;
const get = (s: Map<string, unknown>, k: string) => s.get(k);
const text = (v: unknown) => (typeof v === 'string' ? v : '');

const decimal = (b: Uint8Array, scale: number): string => {
  let n = 0n;
  for (const v of b.subarray(0, 64)) n = (n << 8n) | BigInt(v);
  if (b.length) n = BigInt.asIntN(b.length * 8, n);
  const s = (n < 0n ? -n : n).toString().padStart(scale + 1, '0');
  return `${n < 0n ? '-' : ''}${scale ? `${s.slice(0, -scale)}.${s.slice(-scale)}` : s}`;
};
const time = (ms: number, more = '') => {
  if (!(Math.abs(ms) < 864e11)) return String(ms);
  const s = new Date(ms).toISOString().slice(11, 23);
  return more ? `${s}${more}` : s.replace(/\.000$/, '');
};
const stamp = (v: unknown, per: number) => { const d = new Date(Number(v) / per); return Number.isNaN(+d) ? v : d; };

/** Names every type in the schema and builds one reader per type. */
function compile(root: S) {
  const named = new Map<string, { read: Read; label: string }>();
  let depth = 0;
  const full = (n: string, ns: string) => (n.includes('.') || !ns ? n : `${ns}.${n}`);
  const build = (s: S, ns: string): { read: Read; label: string } => {
    if (Array.isArray(s)) {
      const all = s.map((x) => build(x as S, ns));
      return { label: all.map((x) => x.label).filter((x) => x !== 'null').join(' or ') + (all.some((x) => x.label === 'null') ? ', may be empty' : ''), read: (r) => { const t = all[int(r)]; if (!t) throw new Error(BAD); return t.read(r); } };
    }
    if (typeof s === 'string') {
      switch (s) {
        case 'null': return { label: s, read: () => null };
        case 'boolean': return { label: 'true or false', read: (r) => r.u8() !== 0 };
        case 'int': return { label: s, read: int };
        case 'long': return { label: s, read: long };
        case 'float': return { label: s, read: (r) => Number(r.f32().toPrecision(8)) };
        case 'double': return { label: s, read: (r) => r.f64() };
        case 'bytes': return { label: s, read: (r) => r.bytes(len(r)) };
        case 'string': return { label: s, read: (r) => r.utf8(len(r)) };
      }
      const n = named.get(full(s, ns)) ?? named.get(s);
      if (!n) throw new Error(`The schema uses a type it never describes: ${s.slice(0, 80)}.`);
      return n;
    }
    if (!(s instanceof Map)) throw new Error('The schema of this Avro file is damaged.');
    const t = get(s, 'type') as S;
    const logic = text(get(s, 'logicalType'));
    if (typeof t !== 'string') return build(t, ns);
    const space = text(get(s, 'namespace')) || ns;
    const slot = () => { const n = text(get(s, 'name')); const me = { label: n || t, read: (() => { throw new Error(BAD); }) as Read }; if (n) named.set(full(n, space), me); return me; };
    switch (t) {
      case 'record': case 'error': {
        const me = slot(), fields = ((get(s, 'fields') as Map<string, unknown>[]) ?? []).map((f) => ({ name: text(f.get('name')), t: build(f.get('type') as S, space) }));
        me.read = (r) => {
          if (++depth > 400) throw new Error('These records are nested too deeply to show.');
          const o = new Map<string, unknown>();
          for (const f of fields) o.set(f.name, f.t.read(r));
          depth--;
          return o;
        };
        return me;
      }
      case 'enum': { const me = slot(), names = (get(s, 'symbols') as string[]) ?? []; me.label = `one of ${names.length} words`; me.read = (r) => names[int(r)] ?? null; return me; }
      case 'fixed': {
        const me = slot(), n = Number(get(s, 'size')), scale = Number(get(s, 'scale') ?? 0);
        me.read = logic === 'decimal' ? (r) => decimal(r.bytes(n), scale) : logic === 'uuid' ? (r) => hexs(r.bytes(n)).replace(/^(.{8})(.{4})(.{4})(.{4})/, '$1-$2-$3-$4-') : (r) => r.bytes(n);
        me.label = logic === 'duration' ? 'duration' : logic || `${n} bytes`;
        if (logic === 'duration' && n === 12) me.read = (r) => `${r.u32()} months, ${r.u32()} days, ${r.u32()} ms`;
        return me;
      }
      case 'array': case 'map': {
        const x = build((get(s, t === 'array' ? 'items' : 'values') ?? 'null') as S, ns);
        const blocks = (r: Reader, each: () => void) => {
          let total = 0;
          for (let n = int(r); n !== 0; n = int(r)) {
            if (n < 0) { n = -n; long(r); }
            if ((total += n) > 5_000_000) throw new Error(BAD);
            while (n--) each();
          }
        };
        return t === 'array' ? { label: `list of ${x.label}`, read: (r) => { const out: unknown[] = []; blocks(r, () => out.push(x.read(r))); return out; } }
          : { label: `map to ${x.label}`, read: (r) => { const out = new Map<string, unknown>(); blocks(r, () => { const k = r.utf8(len(r)); out.set(k, x.read(r)); }); return out; } };
      }
    }
    const base = build(t, ns), scale = Number(get(s, 'scale') ?? 0);
    const as = (label: string, f: (v: unknown) => unknown) => ({ label, read: (r: Reader) => f(base.read(r)) });
    switch (logic) {
      case 'decimal': return as(`decimal(${String(get(s, 'precision') ?? '')}, ${scale})`, (v) => (v instanceof Uint8Array ? decimal(v, scale) : v));
      case 'date': return as('date', (v) => { const d = new Date(Number(v) * 86400000); return Number.isNaN(+d) ? v : d.toISOString().slice(0, 10); });
      case 'time-millis': return as('time', (v) => time(Number(v)));
      case 'time-micros': return as('time', (v) => time(Number(v) / 1000, String(Number(v) % 1000).padStart(3, '0')));
      case 'timestamp-millis': case 'local-timestamp-millis': return as('timestamp', (v) => stamp(v, 1));
      case 'timestamp-micros': case 'local-timestamp-micros': return as('timestamp', (v) => stamp(v, 1000));
      case 'timestamp-nanos': case 'local-timestamp-nanos': return as('timestamp', (v) => stamp(v, 1e6));
      case 'uuid': return as('uuid', (v) => v);
    }
    return base;
  };
  return { type: build(root, ''), build };
}

/** Reads the header and finds every block without unpacking them. */
export function openAvro(b: Uint8Array): Avro {
  if (latin(b.subarray(0, 4)) !== 'Obj\x01') throw new Error('This is not an Avro file with its schema inside.');
  const r = new Reader(b).skip(4);
  const meta = new Map<string, Uint8Array>();
  for (let n = int(r); n !== 0; n = int(r)) {
    if (n < 0) { n = -n; long(r); }
    if (n > 10000) throw new Error(BAD);
    while (n--) { const k = r.utf8(len(r)); meta.set(k, r.bytes(len(r))); }
  }
  const sync = hexs(r.bytes(16));
  let schema: unknown;
  try { schema = parseJson(utf8(meta.get('avro.schema') ?? new Uint8Array())).value; } catch { throw new Error('The schema of this Avro file is damaged.'); }
  const toMap = (v: unknown): unknown => (Array.isArray(v) ? v.map(toMap) : v instanceof Map ? new Map([...v].map(([k, x]) => [k, toMap(x)])) : v && typeof v === 'object' && Object.getPrototypeOf(v) === Object.prototype ? new Map(Object.entries(v).map(([k, x]) => [k, toMap(x)])) : v);
  const root = toMap(schema) as S;
  const { type, build } = compile(root);
  const rec = root instanceof Map && get(root, 'type') === 'record' ? root : null;
  const space = rec ? text(get(rec, 'namespace')) : '';
  const fields = rec ? ((get(rec, 'fields') as Map<string, unknown>[]) ?? []).map((f) => ({ name: text(f.get('name')), type: build(f.get('type') as S, space).label, about: text(f.get('doc')) })) : null;
  const blocks: Avro['blocks'] = [];
  let count = 0, short = false;
  while (r.left > 0) {
    try {
      const n = int(r), size = len(r), at = r.p;
      r.skip(size);
      if (n < 0 || hexs(r.bytes(16)) !== sync) { short = true; break; }
      if (n) blocks.push({ from: count, count: n, at, size });
      count += n;
    } catch { short = true; break; }
  }
  if (short && !blocks.length) throw new Error('The file ends in the middle of its first block of records. It is incomplete or damaged.');
  return {
    codec: utf8(meta.get('avro.codec') ?? new Uint8Array()) || 'null', schema, name: rec ? full(space, text(get(rec, 'name'))) : '', fields, count, blocks, short,
    meta: [...meta].filter(([k]) => !k.startsWith('avro.')).map(([k, v]) => [k, utf8(v.subarray(0, 100_000))]),
    decode(raw, n) { const q = new Reader(raw); return Array.from({ length: n }, () => type.read(q)); },
  };
}
const full = (space: string, name: string) => (space ? `${space}.${name}` : name);
