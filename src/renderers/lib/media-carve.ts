import { startsWith } from '../../core/bytes';
import { be16, be32 } from './media-read';

export interface Jpeg { at: number; end: number; width: number; height: number; sof: number; depth: number; parts: number; whole: boolean; exif: boolean }

/** Walks a JPEG that starts at `at` and finds where it really ends. Thumbnails nested in its header are stepped over. */
export function jpegAt(b: Uint8Array, at = 0): Jpeg | null {
  if (b[at] !== 0xff || b[at + 1] !== 0xd8 || b[at + 2] !== 0xff) return null;
  const r: Jpeg = { at, end: b.length, width: 0, height: 0, sof: 0, depth: 8, parts: 0, whole: false, exif: false };
  const cut = (end: number) => (r.width ? { ...r, end } : null);
  let p = at + 2;
  while (p + 2 <= b.length) {
    if (b[p] !== 0xff) return cut(p);
    while (b[p + 1] === 0xff) p++;
    const m = b[p + 1] ?? 0;
    if (m === 0xd9) return r.width ? { ...r, end: p + 2, whole: true } : null;
    if (m <= 1 || (m >= 0xd0 && m <= 0xd8)) { p += 2; continue; }
    const len = be16(b, p + 2);
    if (len < 2) return cut(p);
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc && !r.width) {
      r.depth = b[p + 4] ?? 0;
      r.height = be16(b, p + 5);
      r.width = be16(b, p + 7);
      r.parts = b[p + 9] ?? 0;
      r.sof = m;
      if (!r.width || !r.parts || r.parts > 4) return null;
    }
    if (m === 0xe1 && startsWith(b, 'Exif', p + 4)) r.exif = true;
    p += 2 + len;
    if (m !== 0xda) continue;
    for (;;) { // entropy coded data runs to the next real marker
      p = b.indexOf(0xff, p);
      if (p < 0 || p + 1 >= b.length) return cut(b.length);
      const n = b[p + 1]!;
      if (n === 0 || (n >= 0xd0 && n <= 0xd7)) { p += 2; continue; }
      if (n === 0xff) { p++; continue; }
      break;
    }
  }
  return cut(b.length);
}

export interface Png { at: number; end: number; width: number; height: number; whole: boolean }
export const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

export function pngAt(b: Uint8Array, at = 0): Png | null {
  if (!startsWith(b, PNG, at) || !startsWith(b, 'IHDR', at + 12)) return null;
  const width = be32(b, at + 16), height = be32(b, at + 20);
  if (!width || !height) return null;
  let p = at + 8;
  while (p + 12 <= b.length) {
    const len = be32(b, p);
    if (p + 12 + len > b.length) break;
    if (startsWith(b, 'IEND', p + 4)) return { at, end: p + 12, width, height, whole: true };
    p += 12 + len;
  }
  return { at, end: b.length, width, height, whole: false };
}

export interface Found { type: 'image/jpeg' | 'image/png'; at: number; end: number; width: number; height: number; exif: boolean }

/** Finds whole pictures stored inside another file, largest first. Skips lossless sensor data that only looks like a JPEG. */
export function carve(b: Uint8Array, limit = 200): Found[] {
  const out: Found[] = [];
  const scan = (first: number, take: (at: number) => Found | null) => {
    let p = 0;
    while (out.length < limit && (p = b.indexOf(first, p)) >= 0) {
      const f = take(p);
      if (f) { out.push(f); p = f.end; } else p++;
    }
  };
  scan(0x89, (at) => {
    const f = b[at + 1] === 0x50 ? pngAt(b, at) : null;
    return f?.whole ? { type: 'image/png', at, end: f.end, width: f.width, height: f.height, exif: false } : null;
  });
  let walks = 0; // each walk can read to the end, so a file full of false starts must not cost n squared
  scan(0xff, (at) => {
    if (b[at + 1] !== 0xd8 || b[at + 2] !== 0xff || b[at + 3]! < 0xc0 || walks > 400) return null;
    walks++;
    const f = jpegAt(b, at);
    const shown = f && (f.sof === 0xc0 || f.sof === 0xc1 || f.sof === 0xc2) && f.depth === 8 && f.whole && f.height > 0;
    return shown ? { type: 'image/jpeg', at, end: f.end, width: f.width, height: f.height, exif: f.exif } : null;
  });
  return out.sort((x, y) => y.width * y.height - x.width * x.height);
}
