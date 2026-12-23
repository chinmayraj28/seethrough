import { ascii, startsWith } from '../../core/bytes';
import { Plain } from './media-plain';
import { Reader, le16, le32 } from './media-read';

export interface Pixmap {
  kind: string;
  width: number;
  height: number;
  colour: string;
  /** Ready pixels, or `light` for pictures with real brightness values. */
  rgba?: Uint8Array;
  /** Three numbers per pixel, in linear light. */
  light?: Float32Array;
  notes: [string, string][];
  cut?: boolean;
}

const MAX = 268_000_000;
function area(w: number, h: number) {
  if (!(w > 0 && h > 0)) throw new Plain('The header of this picture is damaged.');
  if (w * h > MAX) throw new Plain(`This picture claims to be ${w} × ${h} pixels, which is more than a browser can draw.`);
  return w * h;
}

export function decodePixmap(b: Uint8Array, ext: string): Pixmap {
  if (startsWith(b, 'qoif')) return qoi(b);
  if (startsWith(b, 'DDS ')) return dds(b);
  if (startsWith(b, '#?')) return hdr(b);
  if (/^P[1-7][\s#]/.test(ascii(b, 0, 3))) return pnm(b);
  if (ext === 'pcx' || (b[0] === 10 && b[1]! <= 5 && b[2] === 1 && ext !== 'tga')) return pcx(b);
  return tga(b);
}

function pnm(b: Uint8Array): Pixmap {
  const kind = b[1]! - 48;
  let p = 2;
  const notes: [string, string][] = [];
  const gap = () => {
    for (;;) {
      const c = b[p];
      if (c === 35) { const from = p + 1; while (p < b.length && b[p] !== 10) p++; const t = ascii(b, from, p).trim(); if (t && notes.length < 8) notes.push(['Comment', t]); } else if (c === 32 || (c !== undefined && c >= 9 && c <= 13)) p++; else return;
    }
  };
  const num = () => { gap(); let v = 0, any = false; while (b[p]! >= 48 && b[p]! <= 57) { v = v * 10 + b[p++]! - 48; any = true; } if (!any) throw new Plain('The header of this picture is damaged.'); return v; };
  let w = 0, h = 0, max = 1, d = kind === 3 || kind === 6 ? 3 : 1, type = '';
  if (kind === 7) {
    for (let i = 0; i < 50; i++) {
      gap();
      const from = p;
      while (p < b.length && b[p] !== 10) p++;
      const [k, v = ''] = ascii(b, from, p).trim().split(/\s+/, 2) as [string, string?];
      p++;
      if (k === 'ENDHDR') break;
      if (k === 'WIDTH') w = +v; if (k === 'HEIGHT') h = +v; if (k === 'DEPTH') d = +v; if (k === 'MAXVAL') max = +v; if (k === 'TUPLTYPE') type = v;
    }
  } else {
    w = num(); h = num();
    if (kind !== 1 && kind !== 4) max = num();
    if (kind >= 4) p++;
  }
  const n = area(w, h);
  if (!(max > 0 && max < 65536) || !(d >= 1 && d <= 16)) throw new Plain('The header of this picture is damaged.');
  const rgba = new Uint8Array(n * 4);
  const plain = kind <= 3, wide = max > 255 ? 2 : 1, bits = kind === 1 || kind === 4;
  const row = kind === 4 ? Math.ceil(w / 8) : 0;
  const need = kind === 4 ? row * h : n * d * wide;
  let cut = !plain && p + need > b.length;
  const alpha = d === 2 || d === 4;
  const at = (i: number, c: number) => {
    if (kind === 4) return (b[p + Math.floor(i / w) * row + ((i % w) >> 3)]! >> (7 - ((i % w) & 7))) & 1 ? 0 : 255;
    const q = p + (i * d + c) * wide;
    return ((wide === 2 ? (b[q]! << 8) | b[q + 1]! : b[q]!) * 255) / max;
  };
  const v = [0, 0, 0, 255];
  for (let i = 0, o = 0; i < n; i++, o += 4) {
    if (plain) {
      gap();
      if (p >= b.length) { cut = true; break; }
      for (let c = 0; c < d; c++) v[c] = kind === 1 ? (b[p++] === 49 ? 0 : 255) : (num() * 255) / max;
    } else {
      if (cut && (kind === 4 ? p + (Math.floor(i / w) + 1) * row : p + (i + 1) * d * wide) > b.length) break;
      for (let c = 0; c < Math.min(d, 4); c++) v[c] = at(i, c);
    }
    rgba[o] = v[0]!;
    rgba[o + 1] = d >= 3 ? v[1]! : v[0]!;
    rgba[o + 2] = d >= 3 ? v[2]! : v[0]!;
    rgba[o + 3] = alpha ? v[d - 1]! : 255;
  }
  return { kind: ['', 'PBM, text', 'PGM, text', 'PPM, text', 'PBM', 'PGM', 'PPM', 'PAM'][kind]!, width: w, height: h, rgba, cut, notes,
    colour: bits || (kind === 7 && max === 1) ? '1-bit black and white' : `${Math.ceil(Math.log2(max + 1))}-bit ${d >= 3 ? 'colour' : 'greyscale'}${alpha || /ALPHA/.test(type) ? ' with transparency' : ''}` };
}

function qoi(b: Uint8Array): Pixmap {
  const r = new Reader(b, 4, false);
  const w = r.u32(), h = r.u32(), ch = r.u8(), space = r.u8(), n = area(w, h);
  if (ch !== 3 && ch !== 4) throw new Plain('The header of this picture is damaged.');
  const out = new Uint8Array(n * 4), seen = new Uint8Array(256);
  let R = 0, G = 0, B = 0, A = 255, p = 14, run = 0, o = 0;
  const stop = b.length;
  for (; o < out.length; o += 4) {
    if (run) run--;
    else {
      if (p >= stop) break;
      const c = b[p++]!;
      if (c === 0xfe || c === 0xff) { R = b[p++]!; G = b[p++]!; B = b[p++]!; if (c === 0xff) A = b[p++]!; }
      else if (c < 0x40) { const k = c * 4; R = seen[k]!; G = seen[k + 1]!; B = seen[k + 2]!; A = seen[k + 3]!; }
      else if (c < 0x80) { R = (R + ((c >> 4) & 3) - 2) & 255; G = (G + ((c >> 2) & 3) - 2) & 255; B = (B + (c & 3) - 2) & 255; }
      else if (c < 0xc0) { const d = b[p++]!, g = (c & 63) - 32; R = (R + g + (d >> 4) - 8) & 255; G = (G + g) & 255; B = (B + g + (d & 15) - 8) & 255; }
      else run = c & 63;
      const k = ((R * 3 + G * 5 + B * 7 + A * 11) & 63) * 4;
      seen[k] = R; seen[k + 1] = G; seen[k + 2] = B; seen[k + 3] = A;
    }
    out[o] = R; out[o + 1] = G; out[o + 2] = B; out[o + 3] = A;
  }
  return { kind: 'QOI', width: w, height: h, rgba: out, cut: o < out.length, colour: `8-bit colour${ch === 4 ? ' with transparency' : ''}`, notes: [['Colour space', space ? 'Linear' : 'sRGB']] };
}

function tga(b: Uint8Array): Pixmap {
  const r = new Reader(b);
  const idLen = r.u8(), mapped = r.u8(), type = r.u8(), first = r.u16(), count = r.u16(), mapBits = r.u8();
  r.skip(4);
  const w = r.u16(), h = r.u16(), bpp = r.u8(), flags = r.u8();
  const base = type & 7, rle = (type & 8) !== 0;
  const fits = base === 2 ? [15, 16, 24, 32].includes(bpp) : base === 3 ? bpp === 8 || bpp === 16 : base === 1 && (bpp === 8 || bpp === 16) && mapped === 1 && [15, 16, 24, 32].includes(mapBits);
  if (!fits || (type & ~11) || mapped > 1) throw new Plain('This is not a readable Targa picture. Its header is damaged.');
  const n = area(w, h);
  const notes: [string, string][] = [];
  const id = ascii(r.bytes(idLen)).replace(/[^\x20-\x7e]+/g, ' ').trim();
  if (id) notes.push(['Comment', id]);
  const paint = (src: Uint8Array, q: number, bits: number, out: Uint8Array, o: number) => {
    if (bits === 8) { out[o] = out[o + 1] = out[o + 2] = src[q]!; out[o + 3] = 255; }
    else if (bits <= 16) {
      if (base === 3) { out[o] = out[o + 1] = out[o + 2] = src[q]!; out[o + 3] = src[q + 1]!; return; }
      const v = le16(src, q), up = (x: number) => ((x & 31) * 255) / 31;
      out[o] = up(v >> 10); out[o + 1] = up(v >> 5); out[o + 2] = up(v); out[o + 3] = 255;
    } else { out[o] = src[q + 2]!; out[o + 1] = src[q + 1]!; out[o + 2] = src[q]!; out[o + 3] = bits === 32 ? src[q + 3]! : 255; }
  };
  const map = new Uint8Array((first + count) * 4);
  if (mapped) { const s = Math.ceil(mapBits / 8), m = r.bytes(count * s); if (base === 1) for (let i = 0; i < count; i++) paint(m, i * s, mapBits, map, (first + i) * 4); }
  const step = Math.ceil(bpp / 8);
  if (!rle && r.left < Math.min(n * step, 1)) throw new Plain('The picture data is missing from this file.');
  const out = new Uint8Array(n * 4);
  let p = r.at, i = 0, left = 0, repeat = false, any = false;
  for (; i < n; i++) {
    if (rle && !left) { if (p >= b.length) break; const c = b[p++]!; left = (c & 127) + 1; repeat = c > 127; any = false; }
    if (rle) left--;
    if (p + step > b.length && !(repeat && any)) break;
    const x = i % w, y = Math.floor(i / w);
    const o = ((flags & 0x20 ? y : h - 1 - y) * w + (flags & 0x10 ? w - 1 - x : x)) * 4;
    if (base === 1) { const k = (step === 2 ? le16(b, p) : b[p]!) * 4; for (let c = 0; c < 4; c++) out[o + c] = map[k + c] ?? 0; } else paint(b, p, bpp, out, o);
    any = true;
    if (!rle || !repeat || !left) p += step;
  }
  if (!i) throw new Plain('The picture data is missing from this file.');
  // Many programs write 32-bit pictures and leave the transparency byte at zero.
  let clear = true;
  for (let k = 3; k < i * 4 && clear; k += 4) if (out[k]) clear = false;
  if (clear) for (let k = 3; k < out.length; k += 4) out[k] = 255;
  return { kind: `Targa${rle ? ', run-length packed' : ''}`, width: w, height: h, rgba: out, cut: i < n, notes,
    colour: base === 1 ? `${bpp}-bit palette` : base === 3 ? '8-bit greyscale' : bpp === 32 && !clear ? '8-bit colour with transparency' : bpp <= 16 ? '5-bit colour' : '8-bit colour' };
}

function pcx(b: Uint8Array): Pixmap {
  if (b.length < 128 || b[0] !== 10) throw new Plain('This is not a readable PCX picture. Its header is damaged.');
  const bits = b[3]!, w = le16(b, 8) - le16(b, 4) + 1, h = le16(b, 10) - le16(b, 6) + 1, planes = b[65]!, line = le16(b, 66), rle = b[2] === 1;
  const n = area(w, h);
  if (![1, 2, 4, 8].includes(bits) || planes < 1 || planes > 4 || line * 8 < w * bits) throw new Plain('This PCX picture uses a layout that is not known.');
  const row = new Uint8Array(line * planes), out = new Uint8Array(n * 4);
  const tail = b.length - 769, pal = bits === 8 && planes === 1 ? (b[tail] === 12 ? b.subarray(tail + 1) : null) : b.subarray(16, 64);
  const end = pal && bits === 8 && planes === 1 ? tail : b.length;
  let p = 128, y = 0, run = 0, v = 0;
  for (; y < h && p < end; y++) {
    for (let i = 0; i < row.length; i++) {
      if (run) { row[i] = v; run--; continue; }
      if (p >= end) break;
      const c = b[p++]!;
      if (rle && c >= 0xc0) { run = c & 63; v = b[p++] ?? 0; if (!run) { i--; continue; } run--; row[i] = v; } else row[i] = c;
    }
    for (let x = 0; x < w; x++) {
      const o = (y * w + x) * 4;
      out[o + 3] = 255;
      if (bits === 8 && planes >= 3) { out[o] = row[x]!; out[o + 1] = row[line + x]!; out[o + 2] = row[2 * line + x]!; continue; }
      let k = 0;
      for (let q = 0; q < planes; q++) k |= ((row[q * line + ((x * bits) >> 3)]! >> (8 - bits - ((x * bits) & 7))) & ((1 << bits) - 1)) << (q * bits);
      if (!pal) out[o] = out[o + 1] = out[o + 2] = k;
      else if (bits === 1 && planes === 1) out[o] = out[o + 1] = out[o + 2] = k * 255;
      else { out[o] = pal[k * 3]!; out[o + 1] = pal[k * 3 + 1]!; out[o + 2] = pal[k * 3 + 2]!; }
    }
  }
  return { kind: 'PCX', width: w, height: h, rgba: out, cut: y < h, colour: bits === 8 && planes >= 3 ? '8-bit colour' : `${bits * planes}-bit ${pal && bits * planes > 1 ? 'palette' : 'greyscale'}`, notes: [] };
}

const DXGI: Record<number, string> = { 28: 'rgba', 29: 'rgba', 87: 'bgra', 91: 'bgra', 88: 'bgrx', 71: 'BC1', 72: 'BC1', 74: 'BC2', 75: 'BC2', 77: 'BC3', 78: 'BC3', 80: 'BC4', 81: 'BC4', 83: 'BC5', 84: 'BC5', 95: 'BC6H', 96: 'BC6H', 98: 'BC7', 99: 'BC7' };

function dds(b: Uint8Array): Pixmap {
  if (b.length < 128 || le32(b, 4) !== 124) throw new Plain('The header of this texture is damaged.');
  const h = le32(b, 12), w = le32(b, 16), mips = le32(b, 28), flags = le32(b, 80), four = ascii(b, 84, 88), bits = le32(b, 88), caps = le32(b, 112);
  const n = area(w, h);
  let p = 128, how = ({ DXT1: 'BC1', DXT2: 'BC2', DXT3: 'BC2', DXT4: 'BC3', DXT5: 'BC3', ATI1: 'BC4', BC4U: 'BC4', ATI2: 'BC5', BC5U: 'BC5' } as Record<string, string>)[four] ?? '';
  let mask = [le32(b, 92), le32(b, 96), le32(b, 100), flags & 1 ? le32(b, 104) : 0], step = bits / 8;
  if (flags & 4 && four === 'DX10') {
    const id = le32(b, 128);
    how = DXGI[id] ?? '';
    p = 148;
    if (/^(rgba|bgr)/.test(how)) { step = 4; mask = how === 'rgba' ? [0xff, 0xff00, 0xff0000, 0xff000000] : [0xff0000, 0xff00, 0xff, how === 'bgra' ? 0xff000000 : 0]; how = ''; }
    else if (!how) throw new Plain(`This texture uses pixel layout number ${id}, which cannot be drawn here.`);
  } else if (flags & 4 && !how) throw new Plain(`This texture uses ${/^[\x20-\x7e]{4}$/.test(four) ? four : 'a numbered'} compression, which cannot be drawn here.`);
  if (how === 'BC6H' || how === 'BC7') throw new Plain(`This texture uses ${how} compression, which cannot be drawn here.`);
  const out = new Uint8Array(n * 4);
  let cut = false;
  if (how) {
    const size = how === 'BC1' || how === 'BC4' ? 8 : 16, px = new Uint8Array(64);
    outer: for (let y = 0; y < h; y += 4) for (let x = 0; x < w; x += 4) {
      if (p + size > b.length) { cut = true; break outer; }
      block(b, p, how, px);
      p += size;
      for (let j = 0; j < 4 && y + j < h; j++) for (let i = 0; i < 4 && x + i < w; i++) {
        const o = ((y + j) * w + x + i) * 4, q = (j * 4 + i) * 4;
        out[o] = px[q]!; out[o + 1] = px[q + 1]!; out[o + 2] = px[q + 2]!; out[o + 3] = px[q + 3]!;
      }
    }
  } else {
    if (![1, 2, 3, 4].includes(step)) throw new Plain('The header of this texture is damaged.');
    const grey = (flags & 0x20000) !== 0 || (!mask[1] && !mask[2] && !!mask[0]);
    const parts = mask.map((m) => { if (!m) return null; const s = Math.log2((m & -m) >>> 0); return { s, top: (m >>> s) || 1 }; });
    for (let i = 0, o = 0; i < n; i++, o += 4, p += step) {
      if (p + step > b.length) { cut = true; break; }
      let v = 0;
      for (let k = 0; k < step; k++) v |= b[p + k]! << (8 * k);
      const get = (k: number, or: number) => { const m = parts[k]; return m ? (((v >>> m.s) & m.top) * 255) / m.top : or; };
      out[o] = get(0, 0);
      out[o + 1] = grey ? out[o]! : get(1, 0);
      out[o + 2] = grey ? out[o]! : get(2, 0);
      out[o + 3] = get(3, 255);
    }
  }
  const notes: [string, string][] = [['Mip levels', mips > 1 ? String(Math.min(mips, 32)) : '']];
  if (caps & 0x200) notes.push(['Shape', 'Cube map. Its first face is shown.']);
  if (caps & 0x200000) notes.push(['Shape', 'Volume. Its first layer is shown.']);
  return { kind: 'DDS texture', width: w, height: h, rgba: out, cut, colour: how ? `${how} compressed` : `${bits || step * 8}-bit`, notes };
}

function block(b: Uint8Array, p: number, how: string, px: Uint8Array) {
  const colour = (at: number, four: boolean) => {
    const a = le16(b, at), c = le16(b, at + 2), sel = le32(b, at + 4);
    const up = (v: number) => [((v >> 11) * 255) / 31, (((v >> 5) & 63) * 255) / 63, ((v & 31) * 255) / 31];
    const x = up(a), y = up(c), all = four || a > c;
    const mix = (s: number, t: number, d: number) => x.map((v, i) => (v * s + y[i]! * t) / d);
    const set = [x, y, all ? mix(2, 1, 3) : mix(1, 1, 2), all ? mix(1, 2, 3) : [0, 0, 0]];
    for (let i = 0; i < 16; i++) { const k = (sel >>> (i * 2)) & 3, s = set[k]!; px[i * 4] = s[0]!; px[i * 4 + 1] = s[1]!; px[i * 4 + 2] = s[2]!; px[i * 4 + 3] = !all && k === 3 ? 0 : 255; }
  };
  const ramp = (at: number, ch: number) => {
    const a = b[at]!, c = b[at + 1]!, set = [a, c];
    if (a > c) for (let i = 1; i < 7; i++) set.push(((7 - i) * a + i * c) / 7);
    else { for (let i = 1; i < 5; i++) set.push(((5 - i) * a + i * c) / 5); set.push(0, 255); }
    for (let half = 0; half < 2; half++) {
      const v = b[at + 2 + half * 3]! | (b[at + 3 + half * 3]! << 8) | (b[at + 4 + half * 3]! << 16);
      for (let i = 0; i < 8; i++) px[(half * 8 + i) * 4 + ch] = set[(v >> (i * 3)) & 7]!;
    }
  };
  if (how === 'BC1') colour(p, false);
  else if (how === 'BC2') { colour(p + 8, true); for (let i = 0; i < 16; i++) px[i * 4 + 3] = ((b[p + (i >> 1)]! >> ((i & 1) * 4)) & 15) * 17; }
  else if (how === 'BC3') { colour(p + 8, true); ramp(p, 3); }
  else {
    ramp(p, 0);
    if (how === 'BC5') ramp(p + 8, 1);
    for (let i = 0; i < 64; i += 4) {
      if (how === 'BC4') { px[i + 1] = px[i + 2] = px[i]!; } else { const x = px[i]! / 127.5 - 1, y = px[i + 1]! / 127.5 - 1; px[i + 2] = (Math.sqrt(Math.max(0, 1 - x * x - y * y)) + 1) * 127.5; }
      px[i + 3] = 255;
    }
  }
}

function hdr(b: Uint8Array): Pixmap {
  let p = 0;
  const line = () => { const from = p; const e = b.indexOf(10, p); p = e < 0 ? b.length : e + 1; return ascii(b, from, Math.min(p, from + 2000)).trim(); };
  const notes: [string, string][] = [];
  let exposure = 1, size = '', xyz = false;
  line();
  for (let i = 0; i < 200 && p < b.length; i++) {
    const s = line();
    if (!s) { size = line(); break; }
    if (/^EXPOSURE=/i.test(s)) exposure *= parseFloat(s.slice(9)) || 1;
    else if (/^FORMAT=.*xyze/i.test(s)) xyz = true;
    else if (!/^(FORMAT|GAMMA|PRIMARIES)=/i.test(s) && notes.length < 6) notes.push(['Comment', s.replace(/^#\s*/, '')]);
  }
  const m = /^([-+])([XY])\s+(\d+)\s+([-+])([XY])\s+(\d+)/.exec(size);
  if (!m) throw new Plain('The header of this picture is damaged.');
  const rows = +m[3]!, cols = +m[6]!, tall = m[2] === 'Y';
  const w = tall ? cols : rows, h = tall ? rows : cols, n = area(w, h);
  if (n > 90_000_000) throw new Plain(`This picture is ${w} × ${h} pixels, which is more than this view can hold.`);
  const light = new Float32Array(n * 3), scan = new Uint8Array(cols * 4);
  let y = 0;
  for (; y < rows && p + 4 <= b.length; y++) {
    if (b[p] === 2 && b[p + 1] === 2 && ((b[p + 2]! << 8) | b[p + 3]!) === cols && cols >= 8 && cols < 32768) {
      p += 4;
      for (let c = 0; c < 4; c++) for (let x = 0; x < cols;) {
        if (p >= b.length) { x = cols; break; }
        let k = b[p++]!;
        if (k > 128) { k -= 128; const v = b[p++]!; while (k-- && x < cols) scan[x++ * 4 + c] = v; } else { if (!k) throw new Plain('The picture data in this file is damaged.'); while (k-- && x < cols) scan[x++ * 4 + c] = b[p++]!; }
      }
    } else {
      for (let x = 0, shift = 0; x < cols && p + 4 <= b.length; p += 4) {
        if (b[p] === 1 && b[p + 1] === 1 && b[p + 2] === 1 && x) { let k = b[p + 3]! << shift; shift += 8; while (k-- > 0 && x < cols) { scan.copyWithin(x * 4, x * 4 - 4, x * 4); x++; } if (shift > 24) shift = 0; } else { scan.set(b.subarray(p, p + 4), x * 4); x++; shift = 0; }
      }
    }
    for (let x = 0; x < cols; x++) {
      const e = scan[x * 4 + 3]!;
      if (!e) continue;
      const f = 2 ** (e - 136) / exposure;
      const a = m[1] === '-' ? y : rows - 1 - y, c = m[4] === '+' ? x : cols - 1 - x;
      const o = (tall ? a * w + c : (h - 1 - c) * w + a) * 3;
      let R = (scan[x * 4]! + 0.5) * f, G = (scan[x * 4 + 1]! + 0.5) * f, B = (scan[x * 4 + 2]! + 0.5) * f;
      if (xyz) [R, G, B] = [3.2406 * R - 1.5372 * G - 0.4986 * B, -0.9689 * R + 1.8758 * G + 0.0415 * B, 0.0557 * R - 0.204 * G + 1.057 * B];
      light[o] = R; light[o + 1] = G; light[o + 2] = B;
    }
  }
  if (!y) throw new Plain('The picture data is missing from this file.');
  return { kind: 'Radiance HDR', width: w, height: h, light, cut: y < rows, colour: 'High dynamic range colour', notes };
}

/** Brings real brightness down to what a screen can show. `stops` doubles or halves the light. */
export function develop(light: Float32Array, stops: number, out?: Uint8Array): Uint8Array {
  const n = light.length / 3, rgba = out ?? new Uint8Array(n * 4), k = 2 ** stops;
  const lut = new Uint8Array(4097);
  for (let i = 0; i <= 4096; i++) { const v = i / 4096; lut[i] = Math.round(255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055)); }
  for (let i = 0; i < n; i++) {
    for (let c = 0; c < 3; c++) { const v = light[i * 3 + c]! * k; rgba[i * 4 + c] = v >= 1 ? 255 : v > 0 ? lut[(v * 4096) | 0]! : 0; }
    rgba[i * 4 + 3] = 255;
  }
  return rgba;
}

/** The exposure that puts the average of the scene at middle grey. */
export function meter(light: Float32Array): number {
  let s = 0, n = 0;
  const step = Math.max(3, Math.floor(light.length / 3 / 100_000) * 3);
  for (let i = 0; i + 2 < light.length; i += step) { const y = 0.2126 * light[i]! + 0.7152 * light[i + 1]! + 0.0722 * light[i + 2]!; if (y > 0 && Number.isFinite(y)) { s += Math.log2(y); n++; } }
  return n ? Math.max(-12, Math.min(12, Math.round((Math.log2(0.18) - s / n) * 4) / 4)) : 0;
}
