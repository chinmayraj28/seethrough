import { ascii, indexOf, startsWith } from '../../core/bytes';
import { carve, type Found } from './media-carve';
import { be32 } from './media-read';
import { directories, num, str, sub, type Ifd } from './media-tiff';

export interface Raw {
  preview?: Found;
  orientation: number;
  make: string;
  model: string;
  /** Sensor size in pixels, when the file states it. */
  sensor?: [number, number];
  exif?: Ifd;
  /** Bytes exifr can read, with the maker's odd file signature put right. */
  tiff?: Uint8Array;
  /** The file points to data past its own end. */
  cut?: boolean;
  where?: [number, number];
}

const degrees = (v: unknown, ref: string) => {
  const p = v as [number, number][] | undefined;
  if (!Array.isArray(p) || p.length < 3) return NaN;
  const [d, m, s] = p.map((x) => (x[1] ? x[0] / x[1] : 0)) as [number, number, number];
  return (d + m / 60 + s / 3600) * (/^[SW]/.test(ref) ? -1 : 1);
};

/** Camera raw files differ by maker, but all of them keep a finished JPEG for the camera's own screen. */
export function readRaw(b: Uint8Array): Raw {
  const r: Raw = { orientation: 1, make: '', model: '' };
  r.preview = carve(b)[0];
  const basics = (d: Ifd) => {
    r.orientation = num(d, 274, r.orientation) || 1;
    r.make ||= str(d, 271);
    r.model ||= str(d, 272);
  };
  if (startsWith(b, 'ftypcrx', 4)) { // Canon CR3: small TIFFs inside boxes
    const box = (id: string) => { const p = indexOf(b, id, 0, 1 << 20); const n = p > 4 ? be32(b, p - 4) : 0; return n > 16 && p + n < b.length ? b.slice(p + 4, p - 4 + n) : null; };
    const read = (id: string) => { const x = box(id); try { return x && directories(x).pages[0]; } catch { return null; } };
    const a = read('CMT1'), e = read('CMT2'), g = read('CMT4');
    if (a) basics(a);
    for (let p = 0, i = 0; p + 8 <= b.length && i < 100; i++) { const n = be32(b, p); if (n === 1 || n < 8) break; p += n; r.cut = p > b.length; }
    if (e) { r.exif = e; if (num(e, 40962)) r.sensor = [num(e, 40962), num(e, 40963)]; }
    if (g) { const lat = degrees(g.t2, str(g, 1)), lon = degrees(g.t4, str(g, 3)); if (lat || lon) r.where = [lat, lon]; }
    return r;
  }
  if (startsWith(b, 'FUJIFILMCCD-RAW')) {
    r.make = 'FUJIFILM';
    r.model = ascii(b, 28, 60).replace(/\0[\s\S]*$/, '').trim();
    r.cut = be32(b, 84) + be32(b, 88) > b.length;
    r.orientation = 1; // its preview carries its own
    return r;
  }
  if (!startsWith(b, 'II') && !startsWith(b, 'MM')) return r;
  r.tiff = b;
  if (startsWith(b, 'IIRO') || startsWith(b, 'IIRS') || startsWith(b, 'IIU\0')) { r.tiff = b.slice(); r.tiff[2] = 42; r.tiff[3] = 0; }
  try {
    const { pages } = directories(r.tiff);
    for (const p of pages.slice(0, 1)) basics(p);
    let best = 0;
    const consider = (d: Ifd | null) => { if (d && num(d, 256) * num(d, 257) > best) { best = num(d, 256) * num(d, 257); r.sensor = [num(d, 256), num(d, 257)]; } };
    for (const p of pages.slice(0, 8)) { consider(p); for (const at of ((p.t330 as number[] | undefined) ?? []).slice(0, 8)) consider(sub(r.tiff, at)); }
    const e = pages[0] && sub(r.tiff, num(pages[0], 34665));
    if (e) r.exif = e;
    r.cut = pages.some((p) => [[273, 279], [513, 514], [324, 325]].some(([o, n]) => num(p, o!) + num(p, n!) > b.length));
  } catch { /* the preview can still be shown */ }
  return r;
}
