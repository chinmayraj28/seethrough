import { unzlibSync } from 'fflate';
import { ascii, indexOf, startsWith } from '../../core/bytes';
import { jpegAt, pngAt, PNG } from './media-carve';
import { be16, be32, latin, le16, le32, utf8 } from './media-read';

export interface Icon { width: number; height: number; depth: number; at: number; size: number; png: boolean; x: number; y: number }
export interface Sniff {
  kind: string;
  mime: string;
  width: number;
  height: number;
  colour?: string;
  frames?: number;
  /** Seconds for one pass of an animation. */
  runs?: number;
  /** Where the picture ends, when the format says so. */
  end?: number;
  /** The end marker is missing. */
  cut?: boolean;
  exif?: Uint8Array;
  xmp?: string;
  notes: [string, string][];
  icons?: Icon[];
}

const PNG_COLOUR: Record<number, string> = { 0: 'greyscale', 2: 'colour', 3: 'palette', 4: 'greyscale with transparency', 6: 'colour with transparency' };

/** Reads the facts about a picture straight from its bytes. Returns null for anything it does not know. */
export function sniff(b: Uint8Array): Sniff | null {
  if (startsWith(b, PNG)) return png(b);
  if (startsWith(b, [0xff, 0xd8, 0xff])) return jpeg(b);
  if (startsWith(b, 'GIF8')) return gif(b);
  if (startsWith(b, 'RIFF') && startsWith(b, 'WEBP', 8)) return webp(b);
  if (startsWith(b, 'BM')) return bmp(b);
  if (startsWith(b, [0, 0, 1, 0]) || startsWith(b, [0, 0, 2, 0])) return ico(b);
  if (startsWith(b, 'ftyp', 4)) return avif(b);
  return null;
}

function png(b: Uint8Array): Sniff | null {
  const f = pngAt(b);
  if (!f) return null;
  const s: Sniff = { kind: 'PNG', mime: 'image/png', width: f.width, height: f.height, colour: `${b[24]}-bit ${PNG_COLOUR[b[25]!] ?? 'colour'}`, notes: [], end: f.whole ? f.end : undefined, cut: !f.whole };
  if (b[28]) s.notes.push(['Interlaced', 'Yes']);
  let runs = 0;
  for (let p = 8, n = 0; p + 12 <= f.end && n < 100000; n++) {
    const len = be32(b, p), type = ascii(b, p + 4, p + 8), d = b.subarray(p + 8, p + 8 + len);
    if (type === 'acTL') { s.frames = be32(d, 0); s.kind = 'Animated PNG'; }
    if (type === 'fcTL') runs += be16(d, 20) / (be16(d, 22) || 100);
    if (type === 'pHYs' && d[8] === 1) { const dpi = Math.round(be32(d, 0) * 0.0254); if (dpi > 0) s.notes.push(['Resolution', `${dpi} pixels per inch`]); }
    if (/^[tiz](EXt|TXt)$/.test(type) && s.notes.length < 24) {
      const t = pngText(type, d);
      if (t && t[0] !== 'XML:com.adobe.xmp' && !/^Raw profile/.test(t[0])) s.notes.push(t);
    }
    p += 12 + len;
  }
  if (s.frames && s.frames > 1) s.runs = runs;
  return s;
}

function pngText(type: string, d: Uint8Array): [string, string] | null {
  const z = d.indexOf(0);
  if (z < 1 || z > 79) return null;
  const key = latin(d.subarray(0, z));
  const open = (x: Uint8Array) => { try { return x.length < 65536 ? unzlibSync(x) : null; } catch { return null; } };
  let v: Uint8Array | null = d.subarray(z + 1);
  if (type === 'zTXt') v = open(d.subarray(z + 2));
  if (type === 'iTXt') {
    let p = z + 3;
    for (let i = 0; i < 2; i++) { const e = d.indexOf(0, p); if (e < 0) return null; p = e + 1; }
    v = d[z + 1] ? open(d.subarray(p)) : d.subarray(p);
  }
  if (!v?.length) return null;
  const text = (type === 'iTXt' ? utf8 : latin)(v.subarray(0, 4000)).trim();
  return text ? [key, text.length > 600 ? `${text.slice(0, 600)} …` : text] : null;
}

function jpeg(b: Uint8Array): Sniff | null {
  const f = jpegAt(b);
  if (!f) return null;
  const s: Sniff = { kind: f.sof === 0xc2 ? 'Progressive JPEG' : 'JPEG', mime: 'image/jpeg', width: f.width, height: f.height, notes: [], end: f.whole ? f.end : undefined, cut: !f.whole,
    colour: `${f.depth}-bit ${f.parts === 1 ? 'greyscale' : f.parts === 4 ? 'CMYK' : 'colour'}` };
  for (let p = 2; p + 4 < f.end && b[p] === 0xff && b[p + 1] !== 0xda;) {
    const len = be16(b, p + 2), m = b[p + 1];
    if (m === 0xfe) { const c = latin(b.subarray(p + 4, p + 2 + len)).replace(/\0+$/, '').trim(); if (c) s.notes.push(['Comment', c.slice(0, 600)]); }
    if (m === 0xeb && indexOf(b, 'c2pa', p, p + 2 + len) >= 0 && !s.notes.some((n) => n[0] === 'Content credentials')) s.notes.push(['Content credentials', 'Attached, not checked']);
    p += 2 + len;
  }
  return s;
}

function gif(b: Uint8Array): Sniff | null {
  const width = le16(b, 6), height = le16(b, 8), flags = b[10] ?? 0;
  let frames = 0, runs = 0, delay = 0, p = 13 + (flags & 0x80 ? 3 << ((flags & 7) + 1) : 0);
  const notes: [string, string][] = [];
  const blocks = () => { const from = p; while (p < b.length && b[p]) p += b[p]! + 1; p++; return from; };
  const s: Sniff = { kind: 'GIF', mime: 'image/gif', width, height, colour: `${(flags & 7) + 1}-bit palette`, notes, cut: true };
  while (p < b.length) {
    const k = b[p]!;
    if (k === 0x3b) { s.end = p + 1; s.cut = false; break; }
    if (k === 0x21) {
      const label = b[p + 1];
      if (label === 0xf9) delay = le16(b, p + 4) / 100;
      p += 2;
      const from = blocks();
      if (label === 0xfe && notes.length < 5) { const t = latin(b.subarray(from + 1, from + 1 + (b[from] ?? 0))).trim(); if (t) notes.push(['Comment', t]); }
    } else if (k === 0x2c) {
      frames++;
      runs += delay > 0.01 ? delay : 0.1; // browsers slow very short delays down to a tenth of a second
      const f = b[p + 9] ?? 0;
      p += 10 + (f & 0x80 ? 3 << ((f & 7) + 1) : 0) + 1;
      blocks();
    } else break;
  }
  if (frames > 1) { s.frames = frames; s.runs = runs; }
  return s;
}

function webp(b: Uint8Array): Sniff | null {
  const s: Sniff = { kind: 'WebP', mime: 'image/webp', width: 0, height: 0, notes: [] };
  const end = 8 + le32(b, 4);
  s.cut = end > b.length;
  if (!s.cut) s.end = end;
  let frames = 0, runs = 0, alpha = false, how = '';
  for (let p = 12; p + 8 <= Math.min(end, b.length);) {
    const id = ascii(b, p, p + 4), len = le32(b, p + 4), d = p + 8;
    if (id === 'VP8X') { alpha = !!(b[d]! & 0x10); s.width = 1 + (le32(b, d + 4) & 0xffffff); s.height = 1 + (le32(b, d + 7) & 0xffffff); }
    if (id === 'VP8 ') { how = 'lossy'; if (!s.width) { s.width = le16(b, d + 6) & 0x3fff; s.height = le16(b, d + 8) & 0x3fff; } }
    if (id === 'VP8L') { how = 'lossless'; const v = le32(b, d + 1); if (!s.width) { s.width = 1 + (v & 0x3fff); s.height = 1 + ((v >>> 14) & 0x3fff); alpha = !!((v >>> 28) & 1); } }
    if (id === 'ANMF') { frames++; runs += (le32(b, d + 12) & 0xffffff) / 1000; }
    if (id === 'EXIF') s.exif = b.subarray(startsWith(b, 'Exif', d) ? d + 6 : d, d + len);
    if (id === 'XMP ') s.xmp = utf8(b.subarray(d, d + len));
    p = d + len + (len & 1);
  }
  if (!s.width) return null;
  if (frames > 1) { s.frames = frames; s.runs = runs; s.kind = 'Animated WebP'; }
  s.colour = `8-bit colour${alpha ? ' with transparency' : ''}${how ? `, ${how}` : ''}`;
  return s;
}

function bmp(b: Uint8Array): Sniff | null {
  const old = le32(b, 14) === 12;
  const width = old ? le16(b, 18) : le32(b, 18) | 0, high = old ? le16(b, 20) : le32(b, 22) | 0, height = Math.abs(high);
  const bits = le16(b, old ? 24 : 28), how = old ? 0 : le32(b, 30);
  if (width <= 0 || !height || ![1, 2, 4, 8, 16, 24, 32].includes(bits)) return null;
  const s: Sniff = { kind: 'BMP', mime: 'image/bmp', width, height, colour: bits <= 8 ? `${bits}-bit palette` : `${bits}-bit colour`, notes: [] };
  if (how === 0 || how === 3) {
    const need = le32(b, 10) + Math.ceil((width * bits) / 32) * 4 * height;
    s.cut = need > b.length;
    if (!s.cut) s.end = Math.max(need, Math.min(le32(b, 2), b.length));
  }
  return s;
}

function ico(b: Uint8Array): Sniff | null {
  const cur = b[2] === 2, n = le16(b, 4), icons: Icon[] = [];
  let cut = false;
  for (let i = 0; i < Math.min(n, 256); i++) {
    const p = 6 + i * 16, size = le32(b, p + 8), at = le32(b, p + 12);
    if (p + 16 > b.length || !size || at + size > b.length) { cut = true; continue; }
    const png = startsWith(b, PNG, at);
    icons.push({ width: png ? be32(b, at + 16) : b[p]! || 256, height: png ? be32(b, at + 20) : b[p + 1]! || 256, depth: png ? b[at + 24]! * (b[at + 25] === 6 ? 4 : b[at + 25] === 2 ? 3 : 1) : le16(b, at + 14), at, size, png, x: le16(b, p + 4), y: le16(b, p + 6) });
  }
  if (!icons.length) return null;
  icons.sort((x, y) => y.width - x.width || y.depth - x.depth);
  const big = icons[0]!;
  return { kind: cur ? 'Mouse pointer' : 'Icon', mime: 'image/x-icon', width: big.width, height: big.height, colour: `${big.depth}-bit`, icons, notes: cur ? [['Click point', `${big.x}, ${big.y}`]] : [], cut, end: cut ? undefined : Math.max(...icons.map((i) => i.at + i.size)) };
}

/** Cuts one size out of an icon file as an icon file of its own. */
export function oneIcon(b: Uint8Array, i: Icon): Blob {
  if (i.png) return new Blob([b.slice(i.at, i.at + i.size)], { type: 'image/png' });
  const head = new Uint8Array(22), v = new DataView(head.buffer);
  head.set([0, 0, 1, 0, 1, 0, i.width & 255, i.height & 255]);
  v.setUint16(10, 1, true);
  v.setUint16(12, i.depth, true);
  v.setUint32(14, i.size, true);
  v.setUint32(18, 22, true);
  return new Blob([head, b.slice(i.at, i.at + i.size)], { type: 'image/x-icon' });
}

function avif(b: Uint8Array): Sniff | null {
  const s: Sniff = { kind: 'AVIF', mime: 'image/avif', width: 0, height: 0, notes: [] };
  const head = b.subarray(0, 1 << 20);
  for (let p = indexOf(head, 'ispe'); p > 0; p = indexOf(head, 'ispe', p + 4)) {
    const w = be32(b, p + 8), ht = be32(b, p + 12);
    if (w * ht > s.width * s.height && w < 1e6 && ht < 1e6) { s.width = w; s.height = ht; }
  }
  let end = 0;
  for (let i = 0; end + 8 <= b.length && i < 1000 && /^[\w ]{4}$/.test(ascii(b, end + 4, end + 8)); i++) {
    const n = be32(b, end);
    if (n === 0) end = b.length;
    else if (n < 8) break;
    else end += n;
  }
  if (end > b.length) s.cut = true;
  else if (end) s.end = end;
  const pixi = indexOf(head, 'pixi');
  if (pixi > 0) s.colour = `${b[pixi + 9]}-bit ${b[pixi + 8] === 1 ? 'greyscale' : 'colour'}`;
  if (startsWith(b, 'avis', 8)) {
    s.kind = 'Animated AVIF';
    const z = indexOf(head, 'stsz');
    if (z > 0) s.frames = be32(b, z + 12);
  }
  return s;
}

/** Names what follows the end of a picture, or returns null when it is only padding. */
export function trailing(b: Uint8Array, end: number): { size: number; what: string; ext: string; plain: boolean } | null {
  const t = b.subarray(end);
  if (!t.length || t.subarray(0, 1 << 20).every((v) => v === 0 || v === 0xff || v === 10 || v === 13 || v === 32)) return null;
  const size = t.length;
  if (startsWith(t, [0xff, 0xd8, 0xff])) return { size, what: 'another JPEG, which phones use for brightness maps and depth', ext: 'jpg', plain: true };
  if (startsWith(t, 'ftyp', 4)) return { size, what: 'a short video, which phones save with a live photo', ext: 'mp4', plain: true };
  if (indexOf(t, 'SEFT', Math.max(0, t.length - 16)) >= 0) return { size, what: 'extra data from a Samsung phone', ext: 'bin', plain: true };
  if (startsWith(t, 'PK\x03\x04')) return { size, what: 'a zip archive', ext: 'zip', plain: false };
  if (startsWith(t, 'Rar!')) return { size, what: 'a RAR archive', ext: 'rar', plain: false };
  if (startsWith(t, '%PDF')) return { size, what: 'a PDF', ext: 'pdf', plain: false };
  if (startsWith(t, 'MZ')) return { size, what: 'a Windows program', ext: 'exe', plain: false };
  return { size, what: 'data that is not part of the picture', ext: 'bin', plain: false };
}

/** Looks through an SVG without running it. */
export function inspectSvg(text: string) {
  const bare = text.replace(/<!--[\s\S]*?-->/g, '');
  const scripts = (bare.match(/<(?:\w+:)?script[\s>/]/gi)?.length ?? 0) + (bare.match(/\son[a-z]+\s*=\s*["']/gi)?.length ?? 0) + (bare.match(/href\s*=\s*["']\s*javascript:/gi)?.length ?? 0);
  const remote = new Set<string>();
  const add = (u: string) => { const m = /^\s*(?:https?:)?\/\/([^/"')\s]+)/i.exec(u); if (m) remote.add(m[1]!.toLowerCase()); };
  for (const m of bare.matchAll(/<(?:\w+:)?(image|use|feImage|script|pattern|linearGradient|radialGradient|filter|textPath|link|audio|video|iframe|img)\b[^>]*?\s(?:xlink:)?(?:href|src)\s*=\s*["']([^"']*)["']/gi)) add(m[2]!);
  for (const m of bare.matchAll(/url\(\s*["']?([^"')]+)/gi)) add(m[1]!);
  for (const m of bare.matchAll(/@import\s+["']([^"']+)/gi)) add(m[1]!);
  return { scripts, remote: [...remote], foreign: /<(?:\w+:)?foreignObject[\s>]/i.test(bare) };
}
