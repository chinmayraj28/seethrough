import { hexs, latin, Reader, SHORT, utf8 } from './data-bin';
import { Raw, Typed } from './data-values';

const DEEP = 'The data is nested more than 500 levels deep, which looks deliberate, so reading stopped.';
const deeper = (d: number) => { if (d > 500) throw new Error(DEEP); return d + 1; };
const big = (n: bigint): number | bigint => (n >= -9007199254740991n && n <= 9007199254740991n ? Number(n) : n);

/** Reads one value after another until the bytes run out. */
function sequence(r: Reader, one: (r: Reader) => unknown): unknown {
  const all: unknown[] = [];
  while (r.left > 0) {
    if (all.length >= 1_000_000) throw new Error('This file holds more than a million separate values.');
    all.push(one(r));
  }
  if (!all.length) throw new Error('There are no values in this file.');
  return all.length === 1 ? all[0] : all;
}

// ---- MessagePack
export const msgpack = (b: Uint8Array) => sequence(new Reader(b, false), (r) => mp(r, 0));

function mp(r: Reader, d: number): unknown {
  const c = r.u8();
  if (c < 0x80) return c;
  if (c < 0x90) return mpMap(r, c & 15, d);
  if (c < 0xa0) return mpList(r, c & 15, d);
  if (c < 0xc0) return r.utf8(c & 31);
  if (c >= 0xe0) return c - 256;
  switch (c) {
    case 0xc0: return null;
    case 0xc2: return false;
    case 0xc3: return true;
    case 0xc4: return r.bytes(r.u8());
    case 0xc5: return r.bytes(r.u16());
    case 0xc6: return r.bytes(r.u32());
    case 0xc7: { const n = r.u8(); return mpExt(r, n); }
    case 0xc8: { const n = r.u16(); return mpExt(r, n); }
    case 0xc9: { const n = r.u32(); return mpExt(r, n); }
    case 0xca: return Number(r.f32().toPrecision(8));
    case 0xcb: return r.f64();
    case 0xcc: return r.u8();
    case 0xcd: return r.u16();
    case 0xce: return r.u32();
    case 0xcf: return big(r.u64());
    case 0xd0: return r.i8();
    case 0xd1: return r.i16();
    case 0xd2: return r.i32();
    case 0xd3: return big(r.i64());
    case 0xd4: case 0xd5: case 0xd6: case 0xd7: case 0xd8: return mpExt(r, 1 << (c - 0xd4));
    case 0xd9: return r.utf8(r.u8());
    case 0xda: return r.utf8(r.u16());
    case 0xdb: return r.utf8(r.u32());
    case 0xdc: return mpList(r, r.u16(), d);
    case 0xdd: return mpList(r, r.u32(), d);
    case 0xde: return mpMap(r, r.u16(), d);
    case 0xdf: return mpMap(r, r.u32(), d);
  }
  throw new Error(`Byte ${r.p - 1} is not valid MessagePack.`);
}
function mpList(r: Reader, n: number, d: number) {
  if (n > r.left) throw new Error(SHORT);
  const e = deeper(d), out: unknown[] = [];
  for (let i = 0; i < n; i++) out.push(mp(r, e));
  return out;
}
function mpMap(r: Reader, n: number, d: number) {
  if (n * 2 > r.left) throw new Error(SHORT);
  const e = deeper(d), out = new Map<unknown, unknown>();
  for (let i = 0; i < n; i++) { const k = mp(r, e); out.set(k, mp(r, e)); }
  return out;
}
function mpExt(r: Reader, n: number) {
  const type = r.i8();
  const b = r.bytes(n);
  if (type === -1 && (n === 4 || n === 8 || n === 12)) {
    const q = new Reader(b, false);
    if (n === 4) return new Date(q.u32() * 1000);
    if (n === 12) { const ns = q.u32(); return new Date(Number(q.i64()) * 1000 + ns / 1e6); }
    const x = q.u64();
    return new Date(Number(x & 0x3ffffffffn) * 1000 + Number(x >> 34n) / 1e6);
  }
  return new Typed(`extension ${type}`, b);
}

// ---- CBOR
export const cbor = (b: Uint8Array) => sequence(new Reader(b, false), (r) => cb(r, 0));

const BREAK = Symbol('break');
const TAGS: Record<number, string> = { 0: 'date text', 1: 'time', 4: 'decimal', 5: 'bigfloat', 21: 'base64url', 22: 'base64', 23: 'base16', 24: 'encoded CBOR', 32: 'URI', 33: 'base64url text', 34: 'base64 text', 35: 'regular expression', 36: 'MIME message', 37: 'UUID', 61: 'web token', 96: 'COSE encrypt', 97: 'COSE MAC', 98: 'COSE sign', 16: 'COSE encrypt0', 17: 'COSE MAC0', 18: 'COSE sign1', 258: 'set', 55799: 'CBOR' };

function half(n: number) {
  const s = n >> 15 ? -1 : 1, e = (n >> 10) & 31, f = n & 1023;
  return e === 31 ? (f ? NaN : s * Infinity) : s * (e ? 2 ** (e - 15) * (1 + f / 1024) : 2 ** -14 * (f / 1024));
}
function cb(r: Reader, d: number): unknown {
  const c = r.u8(), major = c >> 5, low = c & 31;
  if (major === 7) {
    switch (low) {
      case 20: return false;
      case 21: return true;
      case 22: return null;
      case 23: return undefined;
      case 24: return new Raw(`simple(${r.u8()})`, 'lit');
      case 25: return half(r.u16());
      case 26: return Number(r.f32().toPrecision(8));
      case 27: return r.f64();
      case 31: return BREAK;
    }
    if (low < 20) return new Raw(`simple(${low})`, 'lit');
    throw new Error(`Byte ${r.p - 1} is not valid CBOR.`);
  }
  const open = low === 31;
  if (low > 27 && !open) throw new Error(`Byte ${r.p - 1} is not valid CBOR.`);
  const n = open ? 0n : low < 24 ? BigInt(low) : low === 24 ? BigInt(r.u8()) : low === 25 ? BigInt(r.u16()) : low === 26 ? BigInt(r.u32()) : r.u64();
  if (major === 0 && !open) return big(n);
  if (major === 1 && !open) return big(-1n - n);
  const size = () => { if (n > BigInt(r.left)) throw new Error(SHORT); return Number(n); };
  if (major === 2 || major === 3) {
    if (!open) { const b = r.bytes(size()); return major === 3 ? utf8(b) : b; }
    const parts: Uint8Array[] = [];
    let total = 0;
    for (;;) {
      const h = r.u8();
      if (h === 0xff) break;
      if (h >> 5 !== major || (h & 31) > 26) throw new Error(`Byte ${r.p - 1} is not valid CBOR.`);
      const l = h & 31, len = l < 24 ? l : l === 24 ? r.u8() : l === 25 ? r.u16() : r.u32();
      parts.push(r.bytes(len));
      total += len;
    }
    const all = new Uint8Array(total);
    let at = 0;
    for (const p of parts) { all.set(p, at); at += p.length; }
    return major === 3 ? utf8(all) : all;
  }
  const e = deeper(d);
  if (major === 4) {
    const out: unknown[] = [], max = open ? Infinity : size();
    while (out.length < max) { const v = cb(r, e); if (v === BREAK) { if (open) break; throw new Error(`Byte ${r.p - 1} is not valid CBOR.`); } out.push(v); }
    return out;
  }
  if (major === 5) {
    const out = new Map<unknown, unknown>(), max = open ? Infinity : size();
    for (let i = 0; i < max; i++) {
      const k = cb(r, e);
      if (k === BREAK) { if (open) break; throw new Error(`Byte ${r.p - 1} is not valid CBOR.`); }
      const v = cb(r, e);
      if (v === BREAK) throw new Error(`Byte ${r.p - 1} is not valid CBOR.`);
      out.set(k, v);
    }
    return out;
  }
  if (major !== 6 || open) throw new Error(`Byte ${r.p - 1} is not valid CBOR.`);
  const tag = Number(n);
  const v = cb(r, e);
  if (v === BREAK) throw new Error(`Byte ${r.p - 1} is not valid CBOR.`);
  if (tag === 55799) return v;
  if (tag === 0 && typeof v === 'string') return new Typed('date', v);
  if (tag === 1 && typeof v === 'number') return new Date(v * 1000);
  if ((tag === 2 || tag === 3) && v instanceof Uint8Array && v.length <= 1024) { const x = v.length ? BigInt(`0x${hexs(v)}`) : 0n; return tag === 2 ? x : -1n - x; }
  if (tag === 37 && v instanceof Uint8Array && v.length === 16) return new Typed('UUID', hexs(v).replace(/^(.{8})(.{4})(.{4})(.{4})/, '$1-$2-$3-$4-'));
  return new Typed(TAGS[tag] ? `tag ${tag}, ${TAGS[tag]}` : `tag ${tag}`, v);
}

// ---- Bencode (torrents)
export interface Bencoded { value: unknown; /** The exact bytes of the "info" part, which the info-hash is made from. */ info?: Uint8Array }

export function bencode(b: Uint8Array): Bencoded {
  let p = 0;
  let info: Uint8Array | undefined;
  const digits = (end: number) => {
    const e = b.indexOf(end, p);
    if (e < 0 || e - p > 40) throw new Error(SHORT);
    const t = latin(b.subarray(p, e));
    p = e + 1;
    return t;
  };
  const raw = () => {
    const t = digits(58);
    if (!/^\d+$/.test(t)) throw new Error(`Byte ${p - t.length - 1} is not valid torrent data.`);
    const n = Number(t);
    if (p + n > b.length) throw new Error(SHORT);
    p += n;
    return b.subarray(p - n, p);
  };
  const text = (x: Uint8Array): string | Uint8Array => {
    if (x.length > 1 << 20) return x;
    for (const v of x) if (v < 32 && v !== 9 && v !== 10 && v !== 13) return x;
    const s = utf8(x);
    return s.includes('\ufffd') ? x : s;
  };
  const one = (d: number): unknown => {
    const c = b[p];
    if (c === undefined) throw new Error(SHORT);
    if (c === 105) {
      p++;
      const t = digits(101);
      if (!/^-?\d+$/.test(t)) throw new Error(`Byte ${p} is not valid torrent data.`);
      return big(BigInt(t));
    }
    if (c === 108) {
      p++;
      const e = deeper(d), out: unknown[] = [];
      while (b[p] !== 101) out.push(one(e));
      p++;
      return out;
    }
    if (c === 100) {
      p++;
      const e = deeper(d), out = new Map<string | Uint8Array, unknown>();
      while (b[p] !== 101) {
        if (b[p] === undefined) throw new Error(SHORT);
        const k = text(raw());
        const at = p;
        out.set(k, one(e));
        if (d === 0 && k === 'info') info = b.subarray(at, p);
      }
      p++;
      return out;
    }
    if (c >= 48 && c <= 57) return text(raw());
    throw new Error(`Byte ${p} is not valid torrent data.`);
  };
  return { value: one(0), info };
}

// ---- Minecraft NBT
const NBT = ['end', 'byte', 'short', 'int', 'long', 'float', 'double', 'bytes', 'string', 'list', 'compound', 'ints', 'longs'];

export function nbt(b: Uint8Array): { value: Map<string, unknown>; name: string; edition: string } {
  const tries: [boolean, number, string][] = [[false, 0, 'Java, big-endian'], [true, 0, 'Bedrock, little-endian'], [true, 8, 'Bedrock, little-endian with a header']];
  let best: Error | undefined;
  let far = -1;
  for (const [le, skip, edition] of tries) {
    if (b[skip] !== 10) continue;
    const r = new Reader(b, le);
    try {
      r.skip(skip + 1);
      const name = r.utf8(r.u16());
      // Read in the wrong byte order, a damaged file can look like one enormous name.
      if (/[\0-\x08]/.test(name)) throw new Error(SHORT);
      return { value: tag(r, 10, 0) as Map<string, unknown>, name, edition };
    } catch (e) { if (r.p > far) { far = r.p; best = e as Error; } }
  }
  throw best ?? new Error('This does not look like Minecraft data. It should begin with a compound tag.');
}
function tag(r: Reader, t: number, d: number): unknown {
  switch (t) {
    case 1: return new Typed('byte', r.i8());
    case 2: return new Typed('short', r.i16());
    case 3: return new Typed('int', r.i32());
    case 4: return new Typed('long', big(r.i64()));
    case 5: return new Typed('float', Number(r.f32().toPrecision(8)));
    case 6: return new Typed('double', r.f64());
    case 7: { const n = r.i32(); const x = r.bytes(n); return new Int8Array(x.buffer, x.byteOffset, x.length); }
    case 8: return r.utf8(r.u16());
    case 9: {
      const kind = r.u8(), n = r.i32();
      if (n > 0 && kind === 0) throw new Error('A list in this file has no type.');
      if (n > r.left) throw new Error(SHORT);
      const e = deeper(d), out: unknown[] = [];
      for (let i = 0; i < n; i++) { const v = tag(r, kind, e); out.push(v instanceof Typed ? v.value : v); }
      return n > 0 && kind < 7 ? new Typed(`list of ${NBT[kind]}`, out) : out;
    }
    case 10: {
      const e = deeper(d), out = new Map<string, unknown>();
      for (;;) {
        const k = r.u8();
        if (!k) return out;
        if (k > 12) throw new Error(`Byte ${r.p - 1} is not valid Minecraft data.`);
        const name = r.utf8(r.u16());
        out.set(name, tag(r, k, e));
      }
    }
    case 11: { const n = r.i32(); if (n < 0 || n * 4 > r.left) throw new Error(SHORT); return Int32Array.from({ length: n }, () => r.i32()); }
    case 12: { const n = r.i32(); if (n < 0 || n * 8 > r.left) throw new Error(SHORT); return BigInt64Array.from({ length: n }, () => r.i64()); }
  }
  throw new Error(`Byte ${r.p - 1} is not valid Minecraft data.`);
}

// ---- Apple binary property lists
export function bplist(b: Uint8Array): unknown {
  if (latin(b.subarray(0, 6)) !== 'bplist' || b.length < 40) throw new Error('This property list is damaged or cut short.');
  const r = new Reader(b, false);
  r.seek(b.length - 26);
  const ow = r.u8(), rw = r.u8(), count = r.n64(), top = r.n64(), table = r.n64();
  if (!ow || ow > 8 || !rw || rw > 8 || count * ow + table > b.length || top >= count) throw new Error('This property list is damaged or cut short.');
  const uint = (at: number, w: number) => { let n = 0; r.seek(at); for (let i = 0; i < w; i++) n = n * 256 + r.u8(); return n; };
  const done = new Map<number, unknown>();
  const busy = new Set<number>();
  const get = (ref: number, d: number): unknown => {
    if (done.has(ref)) return done.get(ref);
    if (ref >= count) throw new Error('This property list is damaged or cut short.');
    if (busy.has(ref)) return new Raw('contains itself', 'bad');
    busy.add(ref);
    const v = read(uint(table + ref * ow, ow), d);
    busy.delete(ref);
    done.set(ref, v);
    return v;
  };
  const read = (at: number, d: number): unknown => {
    r.seek(at);
    const c = r.u8(), hi = c >> 4, lo = c & 15;
    const len = () => { if (lo < 15) return lo; const k = r.u8(); return uint(r.p, 1 << (k & 15)); };
    switch (hi) {
      case 0: return lo === 8 ? false : lo === 9 ? true : null;
      case 1: { const w = 1 << lo; if (w > 16) break; let n = BigInt(`0x${hexs(r.bytes(w))}`); if (w >= 8) n = BigInt.asIntN(w * 8, n); return big(n); }
      case 2: return lo === 2 ? Number(r.f32().toPrecision(8)) : r.f64();
      case 3: return new Date(978307200000 + r.f64() * 1000);
      case 4: return r.bytes(len());
      case 5: return r.ascii(len());
      case 6: { const n = len(); return new TextDecoder('utf-16be').decode(r.bytes(n * 2)); }
      case 8: return new Typed('UID', uint(r.p, lo + 1));
      case 10: case 11: case 12: {
        const n = len(), from = r.p, e = deeper(d);
        if (n * rw > r.left) break;
        const out: unknown[] = [];
        for (let i = 0; i < n; i++) out.push(get(uint(from + i * rw, rw), e));
        return hi === 10 ? out : new Typed('set', out);
      }
      case 13: {
        const n = len(), from = r.p, e = deeper(d);
        if (n * rw * 2 > r.left) break;
        const out = new Map<unknown, unknown>();
        for (let i = 0; i < n; i++) { const k = get(uint(from + i * rw, rw), e); out.set(k, get(uint(from + (n + i) * rw, rw), e)); }
        return out;
      }
    }
    throw new Error('This property list is damaged or cut short.');
  };
  return get(top, 0);
}
