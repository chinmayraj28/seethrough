import { inflateSync } from 'fflate';
import { MB, startsWith } from '../../core/bytes';
import { parseXml } from './docs-xml';

/** Read-only zip access for document formats. Everything is bounded, so a zip bomb runs into a limit. */
export interface Zip {
  names: string[];
  has(name: string): boolean;
  read(name: string): Uint8Array;
  text(name: string): string;
  xml(name: string): Document;
}

interface Entry { at: number; packed: number; size: number; method: number; flags: number }

export function openZip(b: Uint8Array, caps: { files?: number; one?: number; all?: number } = {}): Zip {
  const { files = 50_000, one = 256 * MB, all = 1024 * MB } = caps;
  const v = new DataView(b.buffer, b.byteOffset, b.length);
  let end = -1;
  for (let i = b.length - 22; i >= 0 && i > b.length - 22 - 65_536; i--)
    if (b[i] === 0x50 && v.getUint32(i, true) === 0x06054b50) { end = i; break; }
  if (end < 0) throw new Error(startsWith(b, 'PK') ? 'The file is cut short. The list of its parts is missing from the end.' : 'The file is damaged. It should be a zip package and is not.');
  let count = v.getUint16(end + 10, true);
  let len = v.getUint32(end + 12, true);
  let at = v.getUint32(end + 16, true);
  let tail = end;
  if ((count === 0xffff || at === 0xffffffff) && end >= 20 && v.getUint32(end - 20, true) === 0x07064b50) {
    const z = Number(v.getBigUint64(end - 12, true));
    if (z + 56 <= b.length && v.getUint32(z, true) === 0x06064b50) {
      count = Number(v.getBigUint64(z + 32, true));
      len = Number(v.getBigUint64(z + 40, true));
      at = Number(v.getBigUint64(z + 48, true));
      tail = z;
    }
  }
  if (count > files) throw new Error(`The file holds ${count.toLocaleString('en')} parts, which is more than this view will open.`);
  // Data in front of the zip shifts every offset by the same amount.
  const shift = Math.max(0, tail - len - at);
  const map = new Map<string, Entry>();
  let p = at + shift;
  for (let i = 0; i < count; i++) {
    if (p + 46 > b.length || v.getUint32(p, true) !== 0x02014b50) {
      if (!i) throw new Error('The file is damaged. The list of its parts cannot be read.');
      break;
    }
    const n = v.getUint16(p + 28, true), x = v.getUint16(p + 30, true), c = v.getUint16(p + 32, true);
    const flags = v.getUint16(p + 8, true);
    const raw = b.subarray(p + 46, p + 46 + n);
    const name = new TextDecoder(flags & 0x800 ? 'utf-8' : 'windows-1252').decode(raw).replace(/\\/g, '/').replace(/^\/+/, '');
    if (!name.endsWith('/')) map.set(name, { at: v.getUint32(p + 42, true) + shift, packed: v.getUint32(p + 20, true), size: v.getUint32(p + 24, true), method: v.getUint16(p + 10, true), flags });
    p += 46 + n + x + c;
  }
  const lower = new Map([...map.keys()].map((k) => [k.toLowerCase(), k]));
  const find = (n: string) => (map.has(n) ? n : lower.get(n.toLowerCase()));
  let spent = 0;
  const read = (name: string): Uint8Array => {
    const key = find(name);
    const e = key === undefined ? undefined : map.get(key);
    if (!e) throw new Error(`The file has no part called ${name}.`);
    if (e.flags & 1) throw new Error('The file is locked with a password.');
    if (e.at + 30 > b.length || v.getUint32(e.at, true) !== 0x04034b50) throw new Error(`The part ${name} is damaged.`);
    const from = e.at + 30 + v.getUint16(e.at + 26, true) + v.getUint16(e.at + 28, true);
    if (from + e.packed > b.length) throw new Error(`The part ${name} is cut short.`);
    if (e.size > one || (spent += e.size) > all) throw new Error('The file unpacks to far more data than this view will open.');
    const part = b.subarray(from, from + e.packed);
    if (e.method === 0) return part;
    if (e.method !== 8) throw new Error(`The part ${name} uses a kind of compression this view cannot read.`);
    try {
      // The output buffer has a fixed size, so a lying header cannot make it grow.
      return inflateSync(part, { out: new Uint8Array(e.size) });
    } catch {
      throw new Error(`The part ${name} is damaged.`);
    }
  };
  const text = (n: string) => decode(read(n));
  return { names: [...map.keys()], has: (n) => find(n) !== undefined, read, text, xml: (n) => parseXml(text(n), `The part ${n}`) };
}

/** Text by byte order mark, then the XML declaration, then UTF-8. */
export function decode(b: Uint8Array): string {
  if (b[0] === 0xff && b[1] === 0xfe) return new TextDecoder('utf-16le').decode(b);
  if (b[0] === 0xfe && b[1] === 0xff) return new TextDecoder('utf-16be').decode(b);
  const said = /^\s*<\?xml[^>]*encoding=["']([\w.-]+)["']/.exec(String.fromCharCode(...b.subarray(0, 200)))?.[1];
  if (said && !/^utf-?(8|16)/i.test(said)) try { return new TextDecoder(said).decode(b); } catch { /* unknown name */ }
  return new TextDecoder().decode(b);
}

/** Resolves "../media/a.png" against the folder of `from`. */
export function resolvePath(from: string, to: string): string {
  if (to.startsWith('/')) return norm(to.slice(1));
  return norm(from.slice(0, from.lastIndexOf('/') + 1) + to);
}
function norm(p: string): string {
  const out: string[] = [];
  for (const s of p.split('/')) if (s === '..') out.pop(); else if (s && s !== '.') out.push(s);
  return out.join('/');
}

export interface Rel { type: string; target: string; external: boolean }
/** The relationships of an Office part, with internal targets as full paths. */
export function rels(zip: Zip, part: string): Map<string, Rel> {
  const cut = part.lastIndexOf('/') + 1;
  const name = `${part.slice(0, cut)}_rels/${part.slice(cut)}.rels`;
  const out = new Map<string, Rel>();
  if (!zip.has(name)) return out;
  for (const r of zip.xml(name).getElementsByTagNameNS('*', 'Relationship')) {
    const external = r.getAttribute('TargetMode') === 'External';
    const t = r.getAttribute('Target') ?? '';
    out.set(r.getAttribute('Id') ?? '', { type: (r.getAttribute('Type') ?? '').split('/').pop()!, target: external ? t : resolvePath(part, t), external });
  }
  return out;
}
