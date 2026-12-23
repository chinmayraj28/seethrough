import { ascii } from '../../core/bytes';
import { filetime, openOle, writeOle, type Ole, type Stream } from './docs-cfb';
import { codepage, htmlFromRtf } from './docs-rtf';

export interface Person { name: string; address: string }
export interface Attached { name: string; type: string; bytes: Uint8Array; cid?: string }
export interface Message {
  from?: Person; to: Person[]; cc: Person[]; bcc: Person[]; replyTo: Person[];
  subject: string; date: string; headers: string; html?: string; text?: string; rtf?: Uint8Array; files: Attached[];
}

/** Outlook .msg. The message reader on npm needs Node, so this reads the property streams itself. */
export function parseMsg(b: Uint8Array): Message {
  return read(openOle(b), '');
}

function read(o: Ole, at: string): Message {
  const props = fixed(o, at, at ? 24 : 32);
  const cpid = codepage(props.num(0x3ffd) || 1252);
  const raw = (id: string, dir = at) => o.get(`${dir}__substg1.0_${id}0102`);
  const str = (id: string, dir = at): string => {
    const w = o.get(`${dir}__substg1.0_${id}001F`);
    if (w) return new TextDecoder('utf-16le').decode(w).replace(/\0+$/, '');
    const a = o.get(`${dir}__substg1.0_${id}001E`);
    return a ? new TextDecoder(cpid).decode(a).replace(/\0+$/, '') : '';
  };
  const people: (Person & { kind: number })[] = [];
  const files: Attached[] = [];
  const dirs = new Set<string>();
  for (const s of o.streams) {
    if (!s.path.startsWith(at)) continue;
    const m = /^(__(?:recip|attach)_version1\.0_#[0-9A-Fa-f]+\/)/.exec(s.path.slice(at.length));
    if (m) dirs.add(at + m[1]!);
  }
  for (const d of [...dirs].sort().slice(0, 5000)) {
    const p = fixed(o, d, 8);
    if (d.slice(at.length).startsWith('__recip')) {
      people.push({ name: str('3001', d), address: str('39FE', d) || str('3003', d), kind: p.num(0x0c15) });
      continue;
    }
    const name = str('3707', d) || str('3704', d) || str('3001', d) || 'attachment';
    const data = raw('3701', d);
    const cid = str('3712', d) || undefined;
    if (data) files.push({ name, type: str('370E', d), bytes: data, cid });
    else {
      const sub = `${d}__substg1.0_3701000D/`;
      const inner = o.streams.filter((s) => s.path.startsWith(sub));
      if (inner.length) files.push({ name: /\.msg$/i.test(name) ? name : `${name}.msg`, type: 'application/vnd.ms-outlook', bytes: lift(inner, sub) });
    }
  }
  const kind = (k: number) => people.filter((x) => x.kind === k).map(({ name, address }) => ({ name, address }));
  const packed = raw('1009');
  const rtf = packed ? unpackRtf(packed) : undefined;
  const web = raw('1013');
  let html = web ? new TextDecoder(codepage(props.num(0x3fde) || 65001)).decode(web) : str('1013');
  if (!html && rtf) html = htmlFromRtf(rtf);
  const headers = str('007D');
  const address = str('5D01') || str('5D02') || str('0C1F');
  const m: Message = {
    from: { name: str('0C1A') || str('0042'), address: address.startsWith('/') ? '' : address },
    to: kind(1), cc: kind(2), bcc: kind(3), replyTo: [],
    subject: str('0037'), date: props.date(0x0039) ?? props.date(0x0e06) ?? '', headers,
    html: html || undefined, text: str('1000') || undefined, rtf, files,
  };
  if (!m.subject && !m.text && !m.html && !m.rtf && !people.length && !m.from!.name) throw new Error('This container holds no Outlook message.');
  return m;
}

function fixed(o: Ole, at: string, skip: number) {
  const b = o.get(`${at}__properties_version1.0`);
  const map = new Map<number, number>();
  const v = b && new DataView(b.buffer, b.byteOffset, b.length);
  if (v) for (let p = skip; p + 16 <= v.byteLength; p += 16) map.set(v.getUint16(p + 2, true), p + 8);
  return {
    num: (id: number) => (map.has(id) ? v!.getUint32(map.get(id)!, true) : 0),
    date: (id: number) => (map.has(id) ? filetime(v!, map.get(id)!)?.toISOString() : undefined),
  };
}

/** Makes a message stored inside another one into a file of its own. */
function lift(inner: Stream[], sub: string): Uint8Array {
  return writeOle(inner.map((s) => {
    const path = s.path.slice(sub.length);
    if (path !== '__properties_version1.0') return { path, bytes: s.bytes };
    // The header of a top-level message is 8 bytes longer.
    const out = new Uint8Array(s.bytes.length + 8);
    out.set(s.bytes.subarray(0, 24));
    out.set(s.bytes.subarray(24), 32);
    return { path, bytes: out };
  }));
}

const START = '{\\rtf1\\ansi\\mac\\deff0\\deftab720{\\fonttbl;}{\\f0\\fnil \\froman \\fswiss \\fmodern \\fscript \\fdecor MS Sans SerifSymbolArialTimes New RomanCourier{\\colortbl\\red0\\green0\\blue0\r\n\\par \\pard\\plain\\f0\\fs20\\b\\i\\u\\tab\\tx';

/** The LZ77 variant Outlook uses for rich text bodies. */
export function unpackRtf(b: Uint8Array): Uint8Array {
  if (b.length < 16) return new Uint8Array();
  const v = new DataView(b.buffer, b.byteOffset, b.length);
  const size = Math.min(v.getUint32(4, true), 64 * 1024 * 1024);
  if (ascii(b, 8, 12) === 'MELA') return b.slice(16, 16 + size);
  if (ascii(b, 8, 12) !== 'LZFu') return new Uint8Array();
  const dict = new Uint8Array(4096);
  for (let i = 0; i < START.length; i++) dict[i] = START.charCodeAt(i);
  let w = START.length;
  const out = new Uint8Array(size);
  let n = 0, p = 16;
  while (p < b.length && n < size) {
    const flags = b[p++]!;
    for (let i = 0; i < 8 && p < b.length && n < size; i++) {
      if (flags & (1 << i)) {
        const x = (b[p]! << 8) | (b[p + 1] ?? 0);
        p += 2;
        const from = x >> 4;
        if (from === w) return out.subarray(0, n);
        for (let j = 0; j < (x & 15) + 2 && n < size; j++) {
          const c = dict[(from + j) & 4095]!;
          out[n++] = c;
          dict[w] = c;
          w = (w + 1) & 4095;
        }
      } else {
        const c = b[p++]!;
        out[n++] = c;
        dict[w] = c;
        w = (w + 1) & 4095;
      }
    }
  }
  return out.subarray(0, n);
}
