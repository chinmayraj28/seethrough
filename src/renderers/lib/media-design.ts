import { ascii, indexOf, startsWith } from '../../core/bytes';
import { carve } from './media-carve';
import { Plain } from './media-plain';
import { be32, latin, le32, Reader } from './media-read';

export interface Preview { label: string; blob?: Blob; rgba?: { w: number; h: number; data: Uint8Array }; tiff?: Uint8Array }
export interface Look { kind: string; previews: Preview[]; facts: [string, string][] }

/** Blender keeps a small picture in a block called TEST near the start of the file. */
export function blend(b: Uint8Array): Look {
  if (!startsWith(b, 'BLENDER')) throw new Plain('This is not a readable Blender scene.');
  const fresh = b[7]! >= 48 && b[7]! <= 57; // Blender 5 made the header longer and the blocks 64-bit
  const head = fresh ? parseInt(ascii(b, 7, 9), 10) : 12;
  const wide = fresh || b[7] === 0x2d;
  const r = new Reader(b, head, fresh ? b[12] === 0x76 : b[8] === 0x76);
  const digits = fresh ? ascii(b, 13, 17) : ascii(b, 9, 12);
  const version = /^\d+$/.test(digits) ? `${Math.floor(+digits / 100)}.${+digits % 100}` : '';
  const out: Look = { kind: 'Blender scene', previews: [], facts: [['Saved by', version && `Blender ${version}`]] };
  for (let i = 0; i < 64 && r.left > 24; i++) {
    const code = r.str(4);
    let len: number;
    if (fresh) { r.skip(12); len = r.i64(); r.skip(8); } else { len = r.i32(); r.skip(wide ? 16 : 12); }
    if (len < 0 || len > r.left || code === 'ENDB') break;
    if (code === 'TEST') {
      const from = r.at, w = r.i32(), h = r.i32();
      if (w > 0 && h > 0 && w <= 4096 && h <= 4096 && 8 + w * h * 4 <= len) {
        const src = r.bytes(w * h * 4), data = new Uint8Array(src.length);
        for (let y = 0; y < h; y++) data.set(src.subarray((h - 1 - y) * w * 4, (h - y) * w * 4), y * w * 4);
        out.previews.push({ label: `${w} × ${h}`, rgba: { w, h, data } });
      }
      r.at = from;
    }
    r.skip(len);
  }
  return out;
}

const unhex = (s: string) => { const t = s.replace(/[^0-9a-f]/gi, ''); return Uint8Array.from({ length: t.length >> 1 }, (_, i) => parseInt(t.substr(i * 2, 2), 16)); };

/** EPS is a program that draws. It is never run: only the picture stored beside it is used. */
export function eps(b: Uint8Array): Look {
  let from = 0, to = b.length;
  const out: Look = { kind: 'EPS drawing', previews: [], facts: [] };
  if (startsWith(b, [0xc5, 0xd0, 0xd3, 0xc6])) {
    from = le32(b, 4); to = Math.min(b.length, from + le32(b, 8));
    const at = le32(b, 20), n = le32(b, 24);
    if (n > 8 && at + 8 < b.length) out.previews.push({ label: 'TIFF preview', tiff: b.slice(at, at + n) });
    else if (le32(b, 16)) out.facts.push(['Preview', 'A Windows metafile, which cannot be drawn here']);
  }
  const text = latin(b.subarray(from, Math.min(to, from + 4 * 1024 * 1024)));
  const dsc = (k: string) => { const m = new RegExp(`^%%${k}:[ \\t]*([^\\r\\n]*)`, 'm').exec(text); const v = m?.[1]?.trim() ?? ''; return v.replace(/^\((.*)\)$/, '$1').slice(0, 300); };
  const box = (dsc('HiResBoundingBox') || dsc('BoundingBox')).split(/\s+/).map(Number);
  out.facts.push(['Title', dsc('Title')], ['Made with', dsc('Creator')], ['Created', dsc('CreationDate')], ['For', dsc('For')], ['Dimensions', box.length === 4 && box.every(Number.isFinite) ? `${Number((box[2]! - box[0]!).toFixed(1))} × ${Number((box[3]! - box[1]!).toFixed(1))} points` : '']);
  const m = /%%BeginPreview:\s*(\d+)\s+(\d+)\s+(\d+)\s+\d+[\r\n]+([\s\S]*?)%%EndPreview/.exec(text);
  if (m) {
    const w = +m[1]!, h = +m[2]!, d = +m[3]!, raw = unhex(m[4]!), row = Math.ceil((w * d) / 8);
    if (w > 0 && h > 0 && w * h < 50_000_000 && [1, 2, 4, 8].includes(d) && raw.length >= row * h) {
      const data = new Uint8Array(w * h * 4), top = (1 << d) - 1;
      // Rows run from the top down, and larger numbers are darker.
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const o = (y * w + x) * 4, v = (raw[y * row + ((x * d) >> 3)]! >> (8 - d - ((x * d) & 7))) & top; data[o] = data[o + 1] = data[o + 2] = 255 - (v * 255) / top; data[o + 3] = 255; }
      out.previews.push({ label: `Drawn preview, ${w} × ${h}`, rgba: { w, h, data } });
    }
  }
  const ps = /%BeginPhotoshop:[^\r\n]*[\r\n]+([\s\S]*?)%EndPhotoshop/.exec(text);
  if (ps) out.previews.push(...pictures(unhex(ps[1]!)));
  out.previews.push(...xmp(text), ...pictures(b.subarray(0, 64 * 1024 * 1024)));
  return out;
}

/** Adobe programs keep small JPEGs as base64 inside their XML notes. */
export function xmp(text: string): Preview[] {
  const out: Preview[] = [];
  for (const m of text.matchAll(/<xmpGImg:image(?:\s[^>]*)?>([\s\S]{100,4000000}?)<\/xmpGImg:image>/g)) {
    if (out.length >= 40) break;
    try { out.push(...pictures(Uint8Array.from(atob(m[1]!.replace(/&#x[aAdD];|\s/g, '')), (c) => c.charCodeAt(0)))); } catch { /* not base64 after all */ }
  }
  return out;
}

export const pictures = (b: Uint8Array): Preview[] => carve(b, 60).map((f) => ({ label: `${f.width.toLocaleString('en')} × ${f.height.toLocaleString('en')}`, blob: new Blob([b.slice(f.at, f.end)], { type: f.type }), size: f.width * f.height }));

/** Clip Studio keeps a SQLite database in a block of its own. */
export function clipDatabase(b: Uint8Array): Uint8Array | null {
  const at = indexOf(b, 'CHNKSQLi');
  if (at < 0) return null;
  const n = be32(b, at + 8) * 2 ** 32 + be32(b, at + 12);
  return n > 512 && at + 16 + n <= b.length ? b.slice(at + 16, at + 16 + n) : null;
}
