import { ascii } from '../../core/bytes';

export interface Mobi { title: string; meta: [string, string][]; html: Uint8Array; utf8: boolean; kf8: boolean; records: Uint8Array[]; firstImage: number; cover: number; version: number }

const LIMIT = 256 * 1024 * 1024;

/** Kindle and Palm books: PalmDOC or Huffman text, old MOBI markup or the newer KF8. */
export function parseMobi(b: Uint8Array): Mobi {
  const v = new DataView(b.buffer, b.byteOffset, b.length);
  const cut = () => new Error('This book is damaged or cut short.');
  if (b.length < 86) throw cut();
  const n = v.getUint16(76);
  if (!n || 78 + n * 8 > b.length) throw cut();
  const starts: number[] = [];
  for (let i = 0; i < n; i++) starts.push(v.getUint32(78 + i * 8));
  if (starts[0]! >= b.length || starts.some((s, i) => i > 0 && s < starts[i - 1]!)) throw cut();
  const records = starts.map((s, i) => b.subarray(Math.min(s, b.length), Math.min(b.length, starts[i + 1] ?? b.length)));
  let base = 0;
  let head = header(records[0]!);
  // A combined file holds the old book first and the newer one after a marker.
  const split = head.exth.get(121)?.[0];
  if (head.version < 8 && split?.length === 4) {
    const at = u32(split);
    if (at > 0 && at < n && records[at]!.length > 232) try { const h8 = header(records[at]!); if (h8.version === 8) { head = h8; base = at; } } catch { /* keep the old one */ }
  }
  if (head.crypt) throw new Error('This book is copy protected. Its text is encrypted for one reader or device.');
  if (head.text > LIMIT) throw new Error('This book claims to be far larger than a book can be.');
  const unpack = head.pack === 1 ? (r: Uint8Array) => r : head.pack === 2 ? palmDoc : head.pack === 17480 ? huff(records.slice(base + head.huff, base + head.huff + head.huffs)) : null;
  if (!unpack) throw new Error('This book uses a kind of compression this view cannot read.');
  const parts: Uint8Array[] = [];
  let total = 0;
  for (let i = 1; i <= head.count && base + i < n; i++) {
    const r = records[base + i]!;
    const got = unpack(r.subarray(0, Math.max(0, r.length - trailing(r, head.extra))));
    total += got.length;
    if (total > LIMIT) throw new Error('This book unpacks to far more text than this view will open.');
    parts.push(got);
  }
  let html = new Uint8Array(total);
  let p = 0;
  for (const x of parts) { html.set(x, p); p += x.length; }
  if (!total) throw cut();
  if (head.version === 8) {
    // The first flow is the text. Styles and drawings follow in others.
    const f = records[base + head.fdst];
    if (f && ascii(f, 0, 4) === 'FDST' && f.length >= 20) html = html.subarray(0, Math.min(total, u32(f, 16) || total));
  }
  const str = (id: number) => (head.exth.get(id) ?? []).map((x) => new TextDecoder(head.utf8 ? 'utf-8' : 'windows-1252').decode(x)).join(', ');
  const cover = head.exth.get(201)?.[0];
  return {
    title: str(503) || head.title, html, utf8: head.utf8, kf8: head.version === 8, records, version: head.version,
    // KF8 books in a combined file share the pictures of the old half.
    firstImage: base && head.image === 0xffffffff ? header(records[0]!).image : base && head.image < 0xffffffff && !isImage(records[base + head.image]) ? header(records[0]!).image : base + head.image,
    cover: cover?.length === 4 ? u32(cover) : -1,
    meta: [['Author', str(100)], ['Publisher', str(101)], ['Published', str(106).slice(0, 10)], ['ISBN', str(104)], ['Subject', str(105)]],
  };
}
const isImage = (r?: Uint8Array) => !!r && ((r[0] === 0xff && r[1] === 0xd8) || r[0] === 0x89 || ascii(r, 0, 3) === 'GIF');
const u32 = (b: Uint8Array, at = 0) => ((b[at]! << 24) | (b[at + 1]! << 16) | (b[at + 2]! << 8) | b[at + 3]!) >>> 0;

function header(r: Uint8Array) {
  if (r.length < 16) throw new Error('This book is damaged. Its first record is too short.');
  const v = new DataView(r.buffer, r.byteOffset, r.length);
  const get = (at: number, end = 16 + len) => (at + 4 <= Math.min(r.length, end) ? v.getUint32(at) : 0);
  const mobi = ascii(r, 16, 20) === 'MOBI';
  const len = mobi && r.length >= 24 ? v.getUint32(20) : 0;
  const utf8 = get(28) === 65001;
  const exth = new Map<number, Uint8Array[]>();
  if (mobi && get(128) & 0x40) {
    let p = 16 + len;
    if (ascii(r, p, p + 4) === 'EXTH' && p + 12 <= r.length) {
      const count = Math.min(2000, v.getUint32(p + 8));
      p += 12;
      for (let i = 0; i < count && p + 8 <= r.length; i++) {
        const id = v.getUint32(p), size = v.getUint32(p + 4);
        if (size < 8) break;
        exth.set(id, [...(exth.get(id) ?? []), r.subarray(p + 8, p + size)]);
        p += size;
      }
    }
  }
  const at = get(84), tl = get(88);
  const version = get(36);
  return {
    pack: v.getUint16(0), text: v.getUint32(4), count: v.getUint16(8), crypt: v.getUint16(12), utf8, version, exth,
    title: mobi && tl && at + tl <= r.length ? new TextDecoder(utf8 ? 'utf-8' : 'windows-1252').decode(r.subarray(at, at + tl)) : '',
    image: mobi ? get(108) || 0xffffffff : 0xffffffff, huff: get(112), huffs: Math.min(1000, get(116)),
    extra: len >= 228 ? get(240) & 0xffff : 0, fdst: version === 8 ? get(192) : 0,
  };
}

/** Bytes at the end of a text record that are not text. */
function trailing(r: Uint8Array, flags: number): number {
  let n = 0;
  for (let f = flags >> 1; f; f >>= 1) {
    if (!(f & 1)) continue;
    let size = 0, shift = 0, p = r.length - n - 1;
    for (; p >= 0 && shift < 28; p--) { const c = r[p]!; size |= (c & 0x7f) << shift; shift += 7; if (c & 0x80) break; }
    n += size;
    if (n >= r.length) return r.length;
  }
  if (flags & 1) n += (r[r.length - n - 1]! & 3) + 1;
  return Math.min(n, r.length);
}

export function palmDoc(r: Uint8Array): Uint8Array {
  let out = new Uint8Array(8192);
  let o = 0;
  const room = (k: number) => { if (o + k > out.length) { const x = new Uint8Array(out.length * 2 + k); x.set(out); out = x; } };
  for (let i = 0; i < r.length; ) {
    const c = r[i++]!;
    room(80);
    if (c === 0 || (c >= 9 && c < 0x80)) out[o++] = c;
    else if (c < 9) { for (let k = 0; k < c && i < r.length; k++) out[o++] = r[i++]!; }
    else if (c >= 0xc0) { out[o++] = 32; out[o++] = c ^ 0x80; }
    else {
      const x = (c << 8) | (r[i++] ?? 0);
      const back = (x >> 3) & 0x7ff;
      if (!back || back > o) continue;
      for (let k = (x & 7) + 3; k > 0; k--, o++) out[o] = out[o - back]!;
    }
  }
  return out.subarray(0, o);
}

function huff(recs: Uint8Array[]): (r: Uint8Array) => Uint8Array {
  const h = recs[0];
  const bad = () => new Error('The dictionary this book is packed with is damaged.');
  if (!h || ascii(h, 0, 4) !== 'HUFF' || h.length < 24) throw bad();
  const quick = u32(h, 8), base = u32(h, 12);
  if (quick + 1024 > h.length || base + 256 > h.length) throw bad();
  const fast = Array.from({ length: 256 }, (_, i) => { const x = u32(h, quick + i * 4); const len = x & 31; return { len, done: (x & 0x80) !== 0, max: (((x >>> 8) + 1) * 2 ** (32 - len)) - 1 }; });
  const min = [0], max = [0];
  for (let i = 0; i < 32; i++) { const len = i + 1; min.push(u32(h, base + i * 8) * 2 ** (32 - len)); max.push((u32(h, base + i * 8 + 4) + 1) * 2 ** (32 - len) - 1); }
  const words: { raw: Uint8Array; plain: boolean }[] = [];
  for (const c of recs.slice(1)) {
    if (ascii(c, 0, 4) !== 'CDIC' || c.length < 16) continue;
    const total = u32(c, 8), bits = Math.min(16, u32(c, 12));
    const n = Math.min(1 << bits, total - words.length);
    for (let i = 0; i < n && 16 + i * 2 + 2 <= c.length; i++) {
      const at = 16 + ((c[16 + i * 2]! << 8) | c[17 + i * 2]!);
      const len = (c[at]! << 8) | c[at + 1]!;
      words.push({ raw: c.subarray(at + 2, at + 2 + (len & 0x7fff)), plain: (len & 0x8000) !== 0 });
    }
  }
  if (!words.length) throw bad();
  const open = (r: Uint8Array, deep: number): Uint8Array => {
    if (deep > 32) throw bad();
    const out: Uint8Array[] = [];
    let size = 0;
    let left = r.length * 8, pos = 0;
    while (left > 0) {
      const by = pos >> 3, sh = pos & 7;
      // 32 bits from any bit position
      const hi = ((r[by] ?? 0) * 0x1000000 + ((r[by + 1] ?? 0) << 16) + ((r[by + 2] ?? 0) << 8) + (r[by + 3] ?? 0)) >>> 0;
      const code = sh ? (((hi << sh) >>> 0) | ((r[by + 4] ?? 0) >> (8 - sh))) >>> 0 : hi;
      const f = fast[code >>> 24]!;
      let len = f.len, top = f.max;
      if (!len) throw bad();
      if (!f.done) { while (len < 32 && code < min[len]!) len++; top = max[len]!; }
      pos += len;
      left -= len;
      if (left < 0) break;
      const w = words[Math.floor((top - code) / 2 ** (32 - len))];
      if (!w) throw bad();
      if (!w.plain) { w.plain = true; const raw = w.raw; w.raw = new Uint8Array(); w.raw = open(raw, deep + 1); }
      out.push(w.raw);
      size += w.raw.length;
      if (size > 16 * 1024 * 1024) throw bad();
    }
    const all = new Uint8Array(size);
    let p = 0;
    for (const x of out) { all.set(x, p); p += x.length; }
    return all;
  };
  return (r) => open(r, 0);
}

/** Puts anchors at the byte positions that old Kindle links point to. */
export function anchors(html: Uint8Array): Uint8Array {
  const s = new TextDecoder('latin1').decode(html);
  const marks = [...new Set([...s.matchAll(/filepos=["']?0*(\d+)/gi)].map((m) => +m[1]!))].filter((n) => n > 0 && n <= html.length).sort((a, b) => a - b);
  if (!marks.length || marks.length > 20_000) return html;
  const enc = new TextEncoder();
  const out: Uint8Array[] = [];
  let at = 0;
  for (const m of marks) {
    // Never inside a tag.
    let to = m;
    const open = s.lastIndexOf('<', to - 1), close = s.lastIndexOf('>', to - 1);
    if (open > close) { const e = s.indexOf('>', to); to = e < 0 ? m : e + 1; }
    if (to < at) to = at;
    out.push(html.subarray(at, to), enc.encode(`<a id="fp${m}"></a>`));
    at = to;
  }
  out.push(html.subarray(at));
  const all = new Uint8Array(out.reduce((n, x) => n + x.length, 0));
  let p = 0;
  for (const x of out) { all.set(x, p); p += x.length; }
  return all;
}
