import { bunzip2 } from './bunzip';
import { ascii, indexOf, MB, size, startsWith } from '../../core/bytes';

export interface Entry {
  path: string;
  size: number;
  packed?: number;
  dir: boolean;
  date?: Date;
  locked?: boolean;
  /** Where a link points, if this is one. */
  link?: string;
  read(): Promise<Uint8Array>;
}
export interface Archive {
  kind: string;
  entries: Entry[];
  comment?: string;
}

/** One unpacked file may not be larger than this. It stops decompression bombs. */
export const LIMIT = 1024 * MB;
const MAX_ENTRIES = 200_000;
const tooBig = () => new Error(`That file unpacks to more than ${size(LIMIT)}, so it was stopped.`);

/** Runs a browser decompressor with a hard cap on what comes out. */
export async function inflate(data: Blob | Uint8Array, format: CompressionFormat, cap = LIMIT): Promise<Uint8Array> {
  const src = data instanceof Blob ? data : new Blob([data as BlobPart]);
  const reader = src.stream().pipeThrough(new DecompressionStream(format)).getReader();
  const parts: Uint8Array[] = [];
  let n = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      n += value.length;
      if (n > cap) { void reader.cancel(); throw tooBig(); }
      parts.push(value);
    }
  } catch (e) {
    if (e instanceof Error && e.message.includes('stopped')) throw e;
    if (!n) throw new Error('The compressed data is damaged.');
  }
  const out = new Uint8Array(n);
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}

const dosDate = (d: number, t: number) => {
  const x = new Date((d >> 9) + 1980, ((d >> 5) & 15) - 1, d & 31, t >> 11, (t >> 5) & 63, (t & 31) * 2);
  return Number.isNaN(+x) || !d ? undefined : x;
};
const CP437 = 'ÇüéâäàåçêëèïîìÄÅÉæÆôöòûùÿÖÜ¢£¥₧ƒáíóúñÑªº¿⌐¬½¼¡«»░▒▓│┤╡╢╖╕╣║╗╝╜╛┐└┴┬├─┼╞╟╚╔╩╦╠═╬╧╨╤╥╙╘╒╓╫╪┘┌█▄▌▐▀αßΓπΣσµτΦΘΩδ∞φε∩≡±≥≤⌠⌡÷≈°∙·√ⁿ²■\u00a0';
const oldName = (b: Uint8Array) => {
  try { return new TextDecoder('utf-8', { fatal: true }).decode(b); } catch { return [...b].map((v) => (v < 128 ? String.fromCharCode(v) : CP437[v - 128])).join(''); }
};

/** Reads a zip's index from the end of the file, so huge archives open at once. */
export async function openZip(file: Blob): Promise<Archive> {
  const read = async (a: number, b: number) => new Uint8Array(await file.slice(Math.max(0, a), Math.max(0, b)).arrayBuffer());
  const tail = await read(file.size - 66_000, file.size);
  let e = -1;
  for (let i = tail.length - 22; i >= 0; i--) if (startsWith(tail, [0x50, 0x4b, 5, 6], i)) { e = i; break; }
  if (e < 0) throw new Error('This zip has no index at the end. It is probably cut short.');
  const v = new DataView(tail.buffer);
  let count = v.getUint16(e + 10, true);
  let len = v.getUint32(e + 12, true);
  let at = v.getUint32(e + 16, true);
  const end = file.size - tail.length + e;
  if ((at === 0xffffffff || count === 0xffff || len === 0xffffffff) && e >= 20 && startsWith(tail, [0x50, 0x4b, 6, 7], e - 20)) {
    const p = Number(v.getBigUint64(e - 12, true));
    const z = new DataView((await read(p, p + 56)).buffer);
    if (z.byteLength === 56 && z.getUint32(0, true) === 0x06064b50) {
      count = Number(z.getBigUint64(32, true));
      len = Number(z.getBigUint64(40, true));
      at = Number(z.getBigUint64(48, true));
    }
  }
  if (count > MAX_ENTRIES) throw new Error(`This archive lists ${count.toLocaleString('en')} files, more than can be shown.`);
  // Something may be glued in front (self-extracting programs, .crx headers).
  const shift = at + len <= end ? end - len - at : 0;
  const zip64 = shift > 0 && startsWith(tail, [0x50, 0x4b, 6, 7], e - 20) ? 0 : shift;
  const dir = await read(at + zip64, at + zip64 + Math.min(len, 256 * MB));
  const d = new DataView(dir.buffer);
  const entries: Entry[] = [];
  let p = 0;
  while (p + 46 <= dir.length && d.getUint32(p, true) === 0x02014b50 && entries.length < MAX_ENTRIES) {
    const flags = d.getUint16(p + 8, true);
    const method = d.getUint16(p + 10, true);
    const nl = d.getUint16(p + 28, true), xl = d.getUint16(p + 30, true), cl = d.getUint16(p + 32, true);
    let packed = d.getUint32(p + 20, true), full = d.getUint32(p + 24, true), off = d.getUint32(p + 42, true);
    const raw = dir.subarray(p + 46, p + 46 + nl);
    const path = flags & 0x800 ? new TextDecoder().decode(raw) : oldName(raw);
    for (let x = p + 46 + nl, stop = x + xl; x + 4 <= stop && x + 4 <= dir.length; ) {
      const id = d.getUint16(x, true), sz = d.getUint16(x + 2, true);
      if (id === 1) {
        let q = x + 4;
        const next = () => { const n = q + 8 <= dir.length ? Number(d.getBigUint64(q, true)) : 0; q += 8; return n; };
        if (full === 0xffffffff) full = next();
        if (packed === 0xffffffff) packed = next();
        if (off === 0xffffffff) off = next();
      }
      x += 4 + sz;
    }
    const mode = d.getUint32(p + 38, true) >>> 16;
    const start = off + zip64;
    entries.push({
      path, size: full, packed, dir: path.endsWith('/'), locked: (flags & 1) === 1,
      date: dosDate(d.getUint16(p + 14, true), d.getUint16(p + 12, true)),
      link: (mode & 0xf000) === 0xa000 ? 'another file' : undefined,
      read: async () => {
        if (flags & 1) throw new Error('This file is locked with a password.');
        if (full > LIMIT) throw tooBig();
        const h = new DataView((await read(start, start + 30)).buffer);
        if (h.byteLength < 30 || h.getUint32(0, true) !== 0x04034b50) throw new Error('This entry is damaged.');
        const from = start + 30 + h.getUint16(26, true) + h.getUint16(28, true);
        const body = file.slice(from, from + packed);
        if (method === 0) return new Uint8Array(await body.arrayBuffer());
        if (method === 8) return inflate(body, 'deflate-raw', Math.min(LIMIT, Math.max(full, 1024) * 2));
        if (method === 93) return zstd(new Uint8Array(await body.arrayBuffer()), Math.min(LIMIT, Math.max(full, 1024) * 2));
        const whole = await viaLibarchive(new Uint8Array(await file.arrayBuffer()), 'Zip');
        const hit = whole.entries.find((y) => y.path === path);
        if (!hit) throw new Error(`This file uses compression method ${method}, which is not supported.`);
        return hit.read();
      },
    });
    p += 46 + nl + xl + cl;
  }
  if (!entries.length && count) throw new Error('The index of this zip is damaged.');
  const cl = v.getUint16(e + 20, true);
  return { kind: 'Zip', entries, comment: cl ? oldName(tail.subarray(e + 22, e + 22 + cl)).trim() : undefined };
}

export function openTar(b: Uint8Array, kind = 'Tar'): Archive {
  const v = b;
  const str = (a: number, n: number) => { const s = v.subarray(a, a + n); const z = s.indexOf(0); return new TextDecoder().decode(z < 0 ? s : s.subarray(0, z)); };
  const num = (a: number, n: number) => {
    if (v[a]! & 0x80) { let r = 0; for (let i = a + 1; i < a + n; i++) r = r * 256 + v[i]!; return r; }
    return parseInt(str(a, n).trim() || '0', 8) || 0;
  };
  const entries: Entry[] = [];
  let p = 0, long = '', pax: Record<string, string> = {};
  // Every header moves forward by at least one block, or reading stops.
  const ok = (n: number) => { if (!Number.isSafeInteger(n) || n < 0) throw new Error('This tar archive is damaged. It gives a file an impossible size.'); return n; };
  while (p + 512 <= b.length && entries.length < MAX_ENTRIES) {
    if (v[p] === 0) { p += 512; continue; }
    let sum = 256;
    for (let i = 0; i < 512; i++) if (i < 148 || i >= 156) sum += v[p + i]!;
    if (Math.abs(sum - num(p + 148, 8)) > 0) { if (!entries.length) throw new Error('This is not a readable tar archive.'); break; }
    let n = ok(num(p + 124, 12));
    const type = String.fromCharCode(v[p + 156]! || 48);
    const body = p + 512;
    if (type === 'L') { long = str(body, n); p = body + Math.ceil(n / 512) * 512; continue; }
    if (type === 'x' || type === 'g') {
      if (type === 'x') for (const m of str(body, n).matchAll(/\d+ ([^=\n]+)=([^\n]*)\n/g)) pax[m[1]!] = m[2]!;
      p = body + Math.ceil(n / 512) * 512;
      continue;
    }
    if (pax.size) n = ok(+pax.size);
    const prefix = startsWith(v, 'ustar\0', p + 257) ? str(p + 345, 155) : '';
    const path = pax.path ?? (long || (prefix ? `${prefix}/${str(p, 100)}` : str(p, 100)));
    const link = type === '1' || type === '2' ? (pax.linkpath ?? str(p + 157, 100)) : undefined;
    const real = link ? 0 : n;
    entries.push({ path, size: real, dir: type === '5' || path.endsWith('/'), date: new Date(num(p + 136, 12) * 1000), link,
      read: async () => { if (link) throw new Error(`This is a link to ${link}.`); return b.slice(body, body + real); } });
    long = ''; pax = {};
    p = body + Math.ceil(real / 512) * 512;
  }
  return { kind, entries };
}

function openAr(b: Uint8Array): Archive {
  const entries: Entry[] = [];
  let p = 8, names = '';
  while (p + 60 <= b.length && entries.length < MAX_ENTRIES) {
    let name = ascii(b, p, p + 16).trim();
    let n = parseInt(ascii(b, p + 48, p + 58), 10);
    if (!(n >= 0)) break;
    let at = p + 60;
    const next = at + n + (n & 1);
    if (name === '//') names = ascii(b, at, at + n);
    else if (name !== '/' && name !== '/SYM64/') {
      if (/^\/\d+$/.test(name)) name = names.slice(+name.slice(1)).split('/\n')[0]!;
      else if (/^#1\/\d+$/.test(name)) { const l = +name.slice(3); name = ascii(b, at, at + l).replace(/\0+$/, ''); at += l; n -= l; }
      const a = at, z = at + n;
      entries.push({ path: name.replace(/\/$/, ''), size: n, dir: false, read: async () => b.slice(a, z) });
    }
    p = next;
  }
  return { kind: 'Unix archive', entries };
}

/** Unpacks block by block, so the cap holds even when the file lies about its size or leaves it out. */
export async function zstd(b: Uint8Array, cap = LIMIT): Promise<Uint8Array> {
  const { Decompress } = await import('fzstd');
  const parts: Uint8Array[] = [];
  let n = 0;
  const d = new Decompress((x) => {
    n += x.length;
    if (n > cap) throw tooBig();
    parts.push(x);
  });
  try {
    for (let p = 0; p < b.length; p += 65536) d.push(b.subarray(p, p + 65536), p + 65536 >= b.length);
  } catch (e) {
    if (e instanceof Error && e.message.includes('stopped')) throw e;
    throw new Error('The compressed data is damaged.');
  }
  const out = new Uint8Array(n);
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}

function lz4(b: Uint8Array): Uint8Array {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const flg = b[4]!;
  let p = 6 + (flg & 8 ? 8 : 0) + (flg & 1 ? 4 : 0) + 1;
  let out = new Uint8Array(Math.min(LIMIT, Math.max(65536, b.length * 4)));
  let o = 0;
  const room = (n: number) => {
    if (o + n <= out.length) return;
    if (o + n > LIMIT) throw tooBig();
    const x = new Uint8Array(Math.min(LIMIT, Math.max(out.length * 2, o + n)));
    x.set(out); out = x;
  };
  const bad = () => new Error('The compressed data is damaged.');
  while (p + 4 <= b.length) {
    const h = v.getUint32(p, true); p += 4;
    if (!h) break;
    const n = h & 0x7fffffff, end = p + n;
    if (end > b.length) throw bad();
    if (h >>> 31) { room(n); out.set(b.subarray(p, end), o); o += n; }
    else while (p < end) {
      const t = b[p++]!;
      let l = t >> 4, x;
      if (l === 15) do { x = b[p++]!; l += x; } while (x === 255);
      room(l); out.set(b.subarray(p, p + l), o); o += l; p += l;
      if (p >= end) break;
      const off = b[p]! | (b[p + 1]! << 8); p += 2;
      let m = (t & 15) + 4;
      if ((t & 15) === 15) do { x = b[p++]!; m += x; } while (x === 255);
      if (!off || off > o) throw bad();
      room(m);
      for (let i = 0; i < m; i++, o++) out[o] = out[o - off]!;
    }
    p = end + (flg & 16 ? 4 : 0);
  }
  return out.slice(0, o);
}

let lib: Promise<import('libarchive-wasm').LibarchiveWasm> | undefined;
async function viaLibarchive(b: Uint8Array, kind: string): Promise<Archive> {
  const [{ ArchiveReader, libarchiveWasm }, wasm] = await Promise.all([
    import('libarchive-wasm'),
    import('libarchive-wasm/dist/libarchive.wasm?bytes'),
  ]);
  lib ??= libarchiveWasm({ wasmBinary: wasm.default } as never);
  const mod = await lib;
  const data = new Int8Array(b.buffer as ArrayBuffer, b.byteOffset, b.byteLength);
  const plain = (e: unknown) => {
    const m = e instanceof Error ? e.message : String(e);
    return new Error(/passphrase|encrypt|password/i.test(m) ? 'This archive is locked with a password.' : /unrecogni[sz]ed|not supported|unsupported/i.test(m) ? `This kind of ${kind} archive is not supported.` : 'This archive is damaged or cut short.');
  };
  const entries: Entry[] = [];
  let r;
  try {
    r = new ArchiveReader(mod, data);
    let i = 0;
    for (const e of r.entries()) {
      if (i >= MAX_ENTRIES) break;
      const n = i++;
      const type = e.getFiletype();
      const link = type === 'SymbolicLink' ? e.getSymlinkTarget() : e.getHardlinkTarget() || undefined;
      entries.push({
        path: e.getPathname(), size: e.getSize(), dir: type === 'Directory', locked: e.isEncrypted(), link,
        date: e.getModificationTime() ? new Date(e.getModificationTime()) : undefined,
        read: async () => {
          if (link) throw new Error(`This is a link to ${link}.`);
          if (entries[n]!.size > LIMIT) throw tooBig();
          const again = new ArchiveReader(mod, data);
          try {
            let j = 0;
            for (const x of again.entries()) if (j++ === n) return new Uint8Array(x.readData() ?? []).slice();
          } catch (err) { throw plain(err); } finally { again.free(); }
          throw new Error('This entry is damaged.');
        },
      });
    }
  } catch (e) {
    if (!entries.length) throw plain(e);
  } finally { try { r?.free(); } catch { /* already gone */ } }
  return { kind, entries };
}

/** Wraps a single unpacked file as a one-entry archive, or opens it if it is a tar. */
function single(b: Uint8Array, name: string, kind: string): Archive {
  if (startsWith(b, 'ustar', 257)) return openTar(b, `${kind} tar`);
  const path = name.replace(/^.*\//, '').replace(/\.(gz|bz2|xz|zst|lz4|z|lzma|lz)$/i, '') || 'contents';
  return { kind, entries: [{ path, size: b.length, dir: false, read: async () => b }] };
}

export async function openAny(file: Blob, name: string): Promise<Archive> {
  const head = new Uint8Array(await file.slice(0, 4096).arrayBuffer());
  if (startsWith(head, [0x50, 0x4b])) return openZip(file);
  if (startsWith(head, 'Cr24')) return { ...(await openZip(file)), kind: 'Chrome extension' };
  if (startsWith(head, [0x1f, 0x8b])) return single(await inflate(file, 'gzip'), name, 'Gzip');
  if (file.size > 1024 * MB) throw new Error(`Archives of this kind can be opened up to 1 GB. This one is ${size(file.size)}.`);
  const b = new Uint8Array(await file.arrayBuffer());
  if (startsWith(b, 'ustar', 257)) return openTar(b);
  if (startsWith(b, '!<arch>\n')) return openAr(b);
  if (startsWith(b, [0x28, 0xb5, 0x2f, 0xfd])) return single(await zstd(b), name, 'Zstandard');
  if (startsWith(b, [0x04, 0x22, 0x4d, 0x18])) return single(lz4(b), name, 'LZ4');
  if (startsWith(b, 'xar!')) return openXar(b);
  if (startsWith(b, [0xed, 0xab, 0xee, 0xdb])) return openRpm(b, name);
  if (startsWith(b, 'Rar!')) return viaLibarchive(b, 'RAR');
  if (startsWith(b, [0x37, 0x7a])) return viaLibarchive(b, '7-Zip');
  if (startsWith(b, 'BZh')) return single(bunzip2(b, LIMIT), name, 'Bzip2');
  if (startsWith(b, [0xfd, 0x37, 0x7a])) return openXz(b, name);
  if (startsWith(b, 'MSCF')) return viaLibarchive(b, 'Cabinet');
  if (/\.tar$/i.test(name)) return openTar(b);
  // A disc image keeps its label at 32 KB.
  return viaLibarchive(b, startsWith(b, 'CD001', 32769) ? 'Disc image' : 'unknown');
}

function crc32(b: Uint8Array): number {
  let c = -1;
  for (const v of b) { c ^= v; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0); }
  return (c ^ -1) >>> 0;
}

/**
 * libarchive opens .tar.xz but not a lone .xz file. An xz block holds the same
 * LZMA2 stream a 7-Zip archive does, so wrap each block in a one-file 7z.
 */
async function openXz(b: Uint8Array, name: string): Promise<Archive> {
  const t = await viaLibarchive(b, 'XZ').catch(() => null);
  if (t?.entries.length) return { ...t, kind: 'XZ tar' };
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const cut = () => new Error('This file is cut short.');
  let end = b.length;
  while (end >= 32 && v.getUint32(end - 4, true) === 0) end -= 4;
  if (end < 32 || ascii(b, end - 2, end) !== 'YZ') throw cut();
  const num = (at: { p: number }) => { let r = 0, k = 1; for (let i = 0; i < 9; i++) { const x = b[at.p++] ?? 0; r += (x & 127) * k; k *= 128; if (!(x & 128)) break; } return r; };
  const ix = { p: end - 12 - (v.getUint32(end - 8, true) + 1) * 4 + 1 };
  const check = [0, 4, 4, 4, 8, 8, 8, 16, 16, 16, 32, 32, 32, 64, 64, 64][b[7]! & 15]!;
  const blocks: [number, number][] = [];
  for (let i = num(ix); i > 0 && ix.p < end; i--) blocks.push([num(ix), num(ix)]);
  if (blocks.reduce((n, x) => n + x[1], 0) > LIMIT) throw tooBig();
  const parts: Uint8Array[] = [];
  let at = 12;
  for (const [unpadded, full] of blocks) {
    const hl = (b[at]! + 1) * 4;
    const f = { p: at + 2 };
    const flags = b[at + 1]!;
    if (flags & 0x40) num(f);
    if (flags & 0x80) num(f);
    if ((flags & 3) !== 0 || num(f) !== 0x21) throw new Error('This xz file uses a filter that is not supported.');
    num(f);
    parts.push(await lzma2(b.subarray(at + hl, at + unpadded - check), b[f.p]!, full));
    at += Math.ceil(unpadded / 4) * 4;
  }
  return single(new Uint8Array(await new Blob(parts as BlobPart[]).arrayBuffer()), name, 'XZ');
}

async function lzma2(data: Uint8Array, dict: number, full: number): Promise<Uint8Array> {
  if (!full) return new Uint8Array();
  const u64 = (n: number) => { const x = new Uint8Array(8); new DataView(x.buffer).setBigUint64(0, BigInt(n), true); return [...x]; };
  const tail = Uint8Array.from([1, 4, 6, 0, 1, 9, 0xff, ...u64(data.length), 0, 7, 11, 1, 0, 1, 0x21, 0x21, 1, dict, 12, 0xff, ...u64(full), 0, 8, 0, 0,
    5, 1, 0x11, 5, 0, 120, 0, 0, 0, 0, 0]);
  const head = new Uint8Array(32), h = new DataView(head.buffer);
  head.set([0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c, 0, 4]);
  h.setBigUint64(12, BigInt(data.length), true);
  h.setBigUint64(20, BigInt(tail.length), true);
  h.setUint32(28, crc32(tail), true);
  h.setUint32(8, crc32(head.subarray(12)), true);
  const z = new Uint8Array(await new Blob([head, data as BlobPart, tail]).arrayBuffer());
  const out = await (await viaLibarchive(z, 'XZ')).entries[0]?.read();
  if (out?.length !== full) throw new Error('The compressed data is damaged.');
  return out;
}

async function openXar(b: Uint8Array): Promise<Archive> {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const hl = v.getUint16(4), tl = Number(v.getBigUint64(8));
  const toc = new TextDecoder().decode(await inflate(b.subarray(hl, hl + tl), 'deflate', 64 * MB));
  const doc = new DOMParser().parseFromString(toc, 'text/xml');
  const heap = hl + tl;
  const entries: Entry[] = [];
  const kid = (e: Element, n: string) => [...e.children].find((c) => c.tagName === n);
  const walk = (e: Element, base: string, deep: number) => {
    for (const f of [...e.children].filter((c) => c.tagName === 'file')) {
      if (entries.length >= MAX_ENTRIES || deep > 60) return;
      const path = base + (kid(f, 'name')?.textContent ?? 'unnamed');
      const dir = kid(f, 'type')?.textContent === 'directory';
      const d = kid(f, 'data');
      const g = (n: string) => +(d && kid(d, n)?.textContent || 0);
      const enc = (d && kid(d, 'encoding')?.getAttribute('style')) ?? '';
      const from = heap + g('offset'), len = g('length');
      entries.push({ path: dir ? `${path}/` : path, size: g('size'), packed: len, dir, read: async () => {
        const raw = b.slice(from, from + len);
        if (enc.includes('gzip')) return inflate(raw, 'deflate');
        if (enc.includes('bzip2') || enc.includes('xz')) throw new Error('This entry uses a compression that is not supported.');
        return raw;
      } });
      walk(f, `${path}/`, deep + 1);
    }
  };
  const top = doc.querySelector('toc');
  if (!top) throw new Error('The index of this package is damaged.');
  walk(top, '', 0);
  return { kind: 'Mac package', entries };
}

async function openRpm(b: Uint8Array, name: string): Promise<Archive> {
  for (const [sig, kind] of [['\x1f\x8b\x08', 'gzip'], ['\xfd7zXZ', 'xz'], ['\x28\xb5\x2f\xfd', 'zstd']] as const) {
    const at = indexOf(b, sig, 96);
    if (at < 0) continue;
    const body = b.slice(at);
    if (kind === 'gzip') return { ...(await viaLibarchive(await inflate(body, 'gzip'), 'RPM package')), kind: 'RPM package' };
    if (kind === 'zstd') return { ...(await viaLibarchive(await zstd(body), 'RPM package')), kind: 'RPM package' };
    return { ...(await viaLibarchive(body, 'RPM package')), kind: 'RPM package' };
  }
  return single(b, name, 'RPM package');
}

export async function openArchive(bytes: Uint8Array, name: string): Promise<Archive> {
  return openAny(new Blob([bytes as BlobPart]), name);
}
