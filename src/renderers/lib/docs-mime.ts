import { ascii, indexOf } from '../../core/bytes';
import { unbase64 } from './docs-media';

/** A small MIME reader for saved web pages and for the message list of a mailbox. */
export interface Part { headers: Map<string, string>; type: string; charset: string; body: Uint8Array }

export function headers(text: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const l of text.replace(/\r?\n[ \t]+/g, ' ').split(/\r?\n/)) {
    const i = l.indexOf(':');
    if (i > 0 && !out.has(l.slice(0, i).toLowerCase())) out.set(l.slice(0, i).toLowerCase(), l.slice(i + 1).trim());
  }
  return out;
}
export const param = (v: string | undefined, name: string): string => {
  const m = new RegExp(`[;\\s]${name}\\s*=\\s*(?:"([^"]*)"|([^;\\s]+))`, 'i').exec(v ?? '');
  return m?.[1] ?? m?.[2] ?? '';
};

export function quoted(b: Uint8Array): Uint8Array {
  const out = new Uint8Array(b.length);
  let n = 0;
  for (let i = 0; i < b.length; i++) {
    if (b[i] !== 0x3d) { out[n++] = b[i]!; continue; }
    if (b[i + 1] === 13 && b[i + 2] === 10) { i += 2; continue; }
    if (b[i + 1] === 10) { i += 1; continue; }
    const v = parseInt(ascii(b, i + 1, i + 3), 16);
    if (Number.isNaN(v)) out[n++] = 0x3d; else { out[n++] = v; i += 2; }
  }
  return out.subarray(0, n);
}

export function headEnd(b: Uint8Array, from = 0): [number, number] {
  const a = indexOf(b, '\r\n\r\n', from), z = indexOf(b, '\n\n', from);
  if (a >= 0 && (z < 0 || a < z)) return [a, a + 4];
  return z >= 0 ? [z, z + 2] : [b.length, b.length];
}

export function parts(b: Uint8Array, depth = 0, out: Part[] = []): Part[] {
  const [end, start] = headEnd(b);
  const hs = headers(new TextDecoder().decode(b.subarray(0, Math.min(end, 200_000))));
  const type = hs.get('content-type') ?? 'text/plain';
  const edge = param(type, 'boundary');
  if (/^multipart\//i.test(type) && edge && depth < 20) {
    let at = indexOf(b, `--${edge}`, start);
    while (at >= 0 && out.length < 10_000) {
      let from = at + edge.length + 2;
      if (b[from] === 0x2d && b[from + 1] === 0x2d) break;
      while (from < b.length && b[from] !== 10) from++;
      from++;
      const next = indexOf(b, `\n--${edge}`, from - 1);
      const stop = next < 0 ? b.length : next - (b[next - 1] === 13 ? 1 : 0);
      if (stop > from) parts(b.subarray(from, stop), depth + 1, out);
      at = next < 0 ? -1 : next + 1;
    }
    return out;
  }
  const raw = b.subarray(start);
  const enc = (hs.get('content-transfer-encoding') ?? '').toLowerCase();
  out.push({ headers: hs, type: type.split(';')[0]!.trim().toLowerCase(), charset: param(type, 'charset'), body: enc === 'base64' ? unbase64(new TextDecoder('latin1').decode(raw)) : enc === 'quoted-printable' ? quoted(raw) : raw });
  return out;
}

export const partText = (p: Part): string => {
  try { return new TextDecoder(p.charset || 'utf-8').decode(p.body); } catch { return new TextDecoder().decode(p.body); }
};

/** Start and end of every message in a mailbox file. */
export function splitMbox(b: Uint8Array, cap = 100_000): [number, number][] {
  const starts: number[] = [];
  const isStart = (i: number) => /^From \S.*\d{4}/.test(ascii(b, i, i + 200).split('\n')[0]!);
  if (isStart(0)) starts.push(0);
  for (let i = indexOf(b, '\nFrom '); i >= 0 && starts.length < cap; i = indexOf(b, '\nFrom ', i + 6)) if (isStart(i + 1)) starts.push(i + 1);
  return starts.map((s, i) => {
    let from = s;
    while (from < b.length && b[from] !== 10) from++;
    return [from + 1, starts[i + 1] ?? b.length];
  });
}

/** Mailboxes put ">" before lines that begin with "From ". This takes one off again. */
export function unquoteFrom(b: Uint8Array): Uint8Array {
  const out = new Uint8Array(b.length);
  let n = 0;
  for (let i = 0; i < b.length; i++) {
    if (b[i] === 0x3e && (i === 0 || b[i - 1] === 10)) {
      let e = i;
      while (b[e] === 0x3e) e++;
      if (b[e] === 0x46 && b[e + 1] === 0x72 && b[e + 2] === 0x6f && b[e + 3] === 0x6d && b[e + 4] === 0x20) continue;
    }
    out[n++] = b[i]!;
  }
  return out.subarray(0, n);
}
