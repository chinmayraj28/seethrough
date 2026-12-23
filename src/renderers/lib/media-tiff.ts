import { fax, lzw } from './media-fax';
import { Plain } from './media-plain';
import { Reader } from './media-read';

/** Tag values in the shape utif2 expects: "t256": [width]. Building it here keeps every count and offset checked. */
export type Ifd = Record<string, unknown> & { width?: number; height?: number; data?: Uint8Array; isLE?: boolean };
const SIZE = [0, 1, 1, 2, 4, 8, 1, 1, 2, 4, 8, 4, 8, 4, 0, 0, 8, 8, 8];

export const num = (d: Ifd, tag: number, or = 0): number => { const v = d[`t${tag}`] as ArrayLike<unknown> | undefined; const x = v?.[0]; return typeof x === 'number' ? x : Array.isArray(x) && x[1] ? x[0] / x[1] : or; };
export const nums = (d: Ifd, tag: number): number[] => { const v = d[`t${tag}`] as ArrayLike<number> | undefined; return v && typeof v[0] === 'number' ? Array.from(v) : []; };
export const str = (d: Ifd, tag: number): string => { const v = d[`t${tag}`] as unknown[] | undefined; return typeof v?.[0] === 'string' ? v[0].replace(/\0+$/, '').trim() : ''; };

/** Reads the chain of image directories in a TIFF, BigTIFF or anything built like one. */
export function directories(b: Uint8Array, start = -1): { pages: Ifd[]; le: boolean } {
  const le = b[0] === 0x49;
  const r = new Reader(b, 2, le);
  const big = r.u16() === 43;
  if (big) r.skip(4);
  let at = start >= 0 ? start : big ? r.u64() : r.u32();
  const pages: Ifd[] = [];
  const seen = new Set<number>();
  let budget = 40_000_000;
  const read = (from: number): { d: Ifd; next: number } => {
    r.at = from;
    const n = big ? r.u64() : r.u16();
    if (n > 5000) throw new Plain('The index of this picture is damaged.');
    const d: Ifd = {};
    for (let i = 0; i < n; i++) {
      r.at = from + (big ? 8 + i * 20 : 2 + i * 12);
      const tag = r.u16(), type = r.u16(), count = big ? r.u64() : r.u32();
      const w = SIZE[type] ?? 0, total = w * count;
      if (!w || !count) continue;
      const at = total <= (big ? 8 : 4) ? r.at : big ? r.u64() : r.u32();
      if (at + total > b.length || (budget -= count) < 0) continue;
      r.at = at;
      if (type === 1 || type === 7 || type === 6) { d[`t${tag}`] = b.slice(at, at + count); continue; }
      if (type === 2) { d[`t${tag}`] = [r.str(Math.min(count, 100_000)).replace(/\0[\s\S]*$/, '')]; continue; }
      const v: unknown[] = new Array(count);
      for (let k = 0; k < count; k++) v[k] =
        type === 3 ? r.u16() : type === 8 ? r.i16() : type === 9 ? r.i32() : type === 11 ? r.f32() : type === 12 ? r.f64()
          : type === 5 ? [r.u32(), r.u32()] : type === 10 ? [r.i32(), r.i32()] : type === 17 ? r.i64() : w === 8 ? r.u64() : r.u32();
      d[`t${tag}`] = v;
    }
    r.at = from + (big ? 8 + n * 20 : 2 + n * 12);
    return { d, next: r.left >= (big ? 8 : 4) ? (big ? r.u64() : r.u32()) : 0 };
  };
  while (at && !seen.has(at) && pages.length < 5000) {
    seen.add(at);
    if (at + 2 > b.length) break;
    let one;
    try { one = read(at); } catch (e) { if (pages.length) break; throw e; }
    pages.push(one.d);
    at = one.next;
  }
  return { pages, le };
}

/** Reads one directory pointed to by a tag, e.g. the EXIF block. */
export const sub = (b: Uint8Array, at: number): Ifd | null => { try { return at ? directories(b, at).pages[0] ?? null : null; } catch { return null; } };

export const COMPRESSION: Record<number, string> = {
  1: 'none', 2: 'fax (CCITT RLE)', 3: 'fax (Group 3)', 4: 'fax (Group 4)', 5: 'LZW', 6: 'old-style JPEG', 7: 'JPEG', 8: 'Deflate', 32773: 'PackBits', 32946: 'Deflate', 32809: 'ThunderScan', 34676: 'LogLuv',
  34712: 'JPEG 2000', 34887: 'LERC', 34925: 'LZMA', 50000: 'Zstandard', 50001: 'WebP', 50002: 'JPEG XL', 34892: 'lossy JPEG',
};
const CAN = new Set([1, 2, 3, 4, 5, 6, 7, 8, 32773, 32946, 32809, 34676, 34892]);
const INK: Record<number, string> = { 0: 'greyscale', 1: 'greyscale', 2: 'RGB', 3: 'palette', 4: 'mask', 5: 'CMYK', 6: 'YCbCr', 8: 'Lab', 32803: 'sensor data', 32844: 'LogL', 32845: 'LogLuv' };

export const colourOf = (d: Ifd) => `${num(d, 258, 1)}-bit ${INK[num(d, 262, 1)] ?? 'colour'}${num(d, 338, -1) > 0 ? ' with transparency' : ''}`;

export interface Page { width: number; height: number; rgba: Uint8Array; range?: [number, number]; cut?: boolean }

/** Decodes one page to RGBA. Deep greyscale is spread over its own range, because it is usually a measurement. */
export async function decodePage(b: Uint8Array, d: Ifd, le: boolean): Promise<Page> {
  const width = num(d, 256), height = num(d, 257), spp = num(d, 277, 1), bps = num(d, 258, 1), how = num(d, 259, 1);
  if (!width || !height) throw new Plain('This page has no picture in it.');
  if (width * height > 268_000_000 || (width * height * spp * bps) / 8 > 1.6e9) throw new Plain(`This picture is ${width} × ${height} pixels, which is more than a browser can draw.`);
  if (!CAN.has(how)) throw new Plain(`This TIFF uses ${COMPRESSION[how] ?? `compression number ${how}`}, which cannot be decoded here.`);
  const predictor = num(d, 317, 1);
  if (predictor === 3 || (predictor === 2 && bps > 16)) throw new Plain('This TIFF stores its numbers in a floating-point difference code that cannot be decoded here.');
  const offsets = nums(d, d.t322 ? 324 : 273);
  if (!offsets.length || offsets[0]! >= b.length) throw new Plain('The picture data is missing from this file. It is probably cut off.');
  if (d.t322) {
    const tw = num(d, 322), th = num(d, 323);
    if (!tw || !th || tw * th > 1 << 28 || Math.ceil(width / tw) * Math.ceil(height / th) > offsets.length * (num(d, 284, 1) === 2 ? 1 / spp : 1)) throw new Plain('The tile index of this picture is damaged.');
  }
  // Lengths are trimmed to the file, so a wrong one cannot send a decoder off the end.
  const at = d.t322 ? 324 : 273, lengths = nums(d, at === 324 ? 325 : 279);
  if (!lengths.length && offsets.length === 1) lengths.push(b.length - offsets[0]!);
  if (lengths.length < offsets.length) throw new Plain('The index of this picture is damaged.');
  const cut = offsets.some((o, i) => o + lengths[i]! > b.length);
  d = { ...d, [`t${at}`]: offsets.map((o) => Math.min(o, b.length)), [`t${at === 324 ? 325 : 279}`]: offsets.map((o, i) => Math.max(0, Math.min(lengths[i]!, b.length - o))) };
  if ([1, 5, 8, 32773, 32946].includes(how) && (width * height * spp * bps) / 8 > b.length * 1500 + 1e6) throw new Plain('The size this picture claims does not fit its data. The file is damaged.');
  const page = await decode(b, d, le, how);
  return cut ? { ...page, cut } : page;
}

async function decode(b: Uint8Array, d: Ifd, le: boolean, how: number): Promise<Page> {
  const width = num(d, 256), height = num(d, 257), spp = num(d, 277, 1), bps = num(d, 258, 1);
  const { default: UTIF } = await import('utif2');
  const own = UTIF.decode, lens = own._lens as [Record<string, number>, Record<string, number>];
  const rows = (d.t322 ? num(d, 323) : num(d, 278)) || height;
  for (const kind of [2, 3, 4] as const) own[`_decodeG${kind}`] = (x: Uint8Array, off: number, len: number, out: Uint8Array, to: number, w: number, order: number, twoD?: boolean) => fax(lens, kind, x, off, len, out, to, w, order === 2, !!twoD, rows);
  own._decodeLZW = (x: Uint8Array, off: number, len: number, out: Uint8Array, to: number) => lzw(x, off, len, out, to);
  const buf = b.byteLength === b.buffer.byteLength ? b.buffer as ArrayBuffer : b.slice().buffer as ArrayBuffer;
  const run = (x: Ifd) => {
    if (!x.t262) x.t262 = [bps === 1 ? 0 : spp >= 3 ? 2 : 1];
    try { UTIF.decodeImage(buf, x as never, [x] as never); } catch { throw new Plain('The picture data in this file is damaged.'); }
    if (!x.data?.length) throw new Plain('The picture data in this file is damaged.');
    x.isLE = le;
    return x;
  };
  let x: Ifd;
  if (num(d, 284, 1) === 2 && spp > 1) {
    // Each colour is stored on its own. Decode them one by one and weave them together.
    const per = nums(d, d.t322 ? 324 : 273).length / spp, step = bps >> 3;
    if (!Number.isInteger(per) || !step) throw new Plain('This TIFF keeps its colours apart in a way that cannot be decoded here.');
    const data = new Uint8Array(width * height * spp * step);
    for (let c = 0; c < spp; c++) {
      const cut = (t: number) => (d[`t${t}`] ? { [`t${t}`]: nums(d, t).slice(c * per, (c + 1) * per) } : {});
      const one = run({ ...d, ...cut(273), ...cut(279), ...cut(324), ...cut(325), t277: [1], t258: [bps], t284: [1], t262: [1] }).data!;
      for (let i = 0, n = width * height; i < n; i++) for (let k = 0; k < step; k++) data[(i * spp + c) * step + k] = one[i * step + k]!;
    }
    x = { ...d, width, height, data, isLE: le };
  } else x = run({ ...d });
  const ink = num(x, 262, 1);
  if (ink <= 1 && spp <= 2 && bps >= 16) return deep(x, width, height, spp, bps, num(d, 339, 1), ink === 0, le);
  if (ink === 8 && bps === 8 && spp >= 3) return { width, height, rgba: lab(x.data!, width * height, spp) };
  let rgba: Uint8Array;
  try { rgba = UTIF.toRGBA8(x as never); } catch { throw new Plain(`This TIFF holds ${colourOf(d)} samples, which cannot be drawn here.`); }
  const extra = num(d, 338, 0);
  if (spp >= 4 && ink === 2) {
    if (extra === 0) for (let i = 3; i < rgba.length; i += 4) rgba[i] = 255;
    if (extra === 1) for (let i = 0; i < rgba.length; i += 4) { const a = rgba[i + 3]!; if (a && a < 255) for (let k = 0; k < 3; k++) rgba[i + k] = Math.min(255, (rgba[i + k]! * 255) / a); }
  }
  return { width, height, rgba };
}

/** The values a picture mostly uses, ignoring the brightest and darkest half percent. */
export function middle(v: ArrayLike<number>, low = 0.005, high = 0.995): [number, number] {
  const step = Math.max(1, Math.floor(v.length / 200_000));
  const s: number[] = [];
  for (let i = 0; i < v.length; i += step) if (Number.isFinite(v[i])) s.push(v[i]!);
  if (!s.length) return [0, 1];
  s.sort((a, b) => a - b);
  let lo = s[Math.floor((s.length - 1) * low)]!, hi = s[Math.ceil((s.length - 1) * high)]!;
  if (hi <= lo) { lo = s[0]!; hi = s.at(-1)!; }
  return hi > lo ? [lo, hi] : [lo, lo + 1];
}

function deep(x: Ifd, width: number, height: number, spp: number, bps: number, kind: number, flip: boolean, le: boolean): Page {
  const n = width * height, d = x.data!, v = new DataView(d.buffer, d.byteOffset, d.byteLength), out = new Float32Array(n), step = (bps >> 3) * spp;
  // utif2 has already put 16-bit samples in little-endian order.
  const get = bps === 16 ? (p: number) => (kind === 2 ? v.getInt16(p, true) : v.getUint16(p, true))
    : bps === 32 ? (p: number) => (kind === 3 ? v.getFloat32(p, le) : kind === 2 ? v.getInt32(p, le) : v.getUint32(p, le))
      : bps === 64 && kind === 3 ? (p: number) => v.getFloat64(p, le) : null;
  if (!get) throw new Plain(`This TIFF holds ${bps}-bit numbers, which cannot be drawn here.`);
  for (let i = 0; i < n && (i + 1) * step <= d.length; i++) out[i] = get(i * step);
  // A 16-bit photograph fills its range already. Leave it alone and only spread narrow data.
  let [lo, hi] = middle(out);
  if (bps === 16 && kind !== 2 && hi > 40_000) { lo = 0; hi = 65535; }
  const rgba = new Uint8Array(n * 4), k = 255 / (hi - lo);
  for (let i = 0, p = 0; i < n; i++, p += 4) {
    let g = Math.max(0, Math.min(255, (out[i]! - lo) * k));
    if (flip) g = 255 - g;
    rgba[p] = rgba[p + 1] = rgba[p + 2] = g;
    rgba[p + 3] = 255;
  }
  return { width, height, rgba, range: [lo, hi] };
}

function lab(d: Uint8Array, n: number, spp: number): Uint8Array {
  const out = new Uint8Array(n * 4);
  const f = (t: number) => (t > 6 / 29 ? t ** 3 : (t - 4 / 29) * 3 * (6 / 29) ** 2);
  const g = (v: number) => 255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055);
  for (let i = 0; i < n; i++) {
    const L = (d[i * spp]! * 100) / 255, a = (d[i * spp + 1]! << 24) >> 24, b = (d[i * spp + 2]! << 24) >> 24;
    const y = (L + 16) / 116, X = 0.9642 * f(y + a / 500), Y = f(y), Z = 0.8249 * f(y - b / 200);
    out[i * 4] = Math.max(0, Math.min(255, g(Math.max(0, 3.1339 * X - 1.6169 * Y - 0.4906 * Z))));
    out[i * 4 + 1] = Math.max(0, Math.min(255, g(Math.max(0, -0.9788 * X + 1.9161 * Y + 0.0335 * Z))));
    out[i * 4 + 2] = Math.max(0, Math.min(255, g(Math.max(0, 0.0719 * X - 0.229 * Y + 1.4052 * Z))));
    out[i * 4 + 3] = 255;
  }
  return out;
}
