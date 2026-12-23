import exifr from 'exifr';
import type { Ctx } from '../../frame/contract';

type Tags = Record<string, unknown>;

/** Metadata values arrive as strings, numbers, dates, lists and {lang, value} pairs. */
export function txt(v: unknown): string {
  if (v === null || v === undefined) return '';
  if (v instanceof Date) return Number.isNaN(+v) ? '' : stamp(v);
  if (Array.isArray(v)) return v.map(txt).filter(Boolean).join(', ');
  if (v instanceof Uint8Array) return v.length < 200 ? new TextDecoder().decode(v).replace(/\0+$/, '').trim() : '';
  if (typeof v === 'object') return txt((v as Tags).value);
  return String(v).replace(/\0/g, '').trim();
}
const two = (n: number) => String(n).padStart(2, '0');
/** Camera clocks have no zone, so the numbers are shown as written. */
const stamp = (d: Date) => `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}`;

export function position(lat: number, lon: number): string {
  return `${Math.abs(lat).toFixed(5)}° ${lat < 0 ? 'S' : 'N'}, ${Math.abs(lon).toFixed(5)}° ${lon < 0 ? 'W' : 'E'}`;
}

export function shutter(s: number): string {
  if (!(s > 0)) return '';
  return s >= 0.3 ? `${Number(s.toFixed(1))} s` : `1/${Math.round(1 / s)} s`;
}

export function exposure(o: { time?: unknown; f?: unknown; iso?: unknown; focal?: unknown; focal35?: unknown }): string {
  const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0);
  return [
    shutter(n(o.time)),
    n(o.f) && `f/${Number(n(o.f).toFixed(1))}`,
    n(o.iso) && `ISO ${n(o.iso)}`,
    n(o.focal) && `${Number(n(o.focal).toFixed(1))} mm${n(o.focal35) && Math.round(n(o.focal35)) !== Math.round(n(o.focal)) ? ` (like ${n(o.focal35)} mm on full frame)` : ''}`,
  ].filter(Boolean).join(', ');
}

/**
 * Reads EXIF, XMP, IPTC and the colour profile name, and fills the details panel.
 * Damaged metadata never stops the picture from being shown. Returns the raw tags.
 */
export async function photo(ctx: Ctx, data: Uint8Array | null, kind = 'photo'): Promise<Tags> {
  if (!data?.length) return {};
  let t: Tags = {};
  try {
    // exifr reads the whole underlying buffer, so hand it one that holds only this picture.
    const own = data.byteLength === data.buffer.byteLength ? data : data.slice();
    t = (await exifr.parse(own, { tiff: true, ifd0: {}, exif: true, gps: true, xmp: true, iptc: true, icc: true, jfif: false, ihdr: false, mergeOutput: true })) ?? {};
  } catch { return {}; }
  report(ctx, t, kind);
  return t;
}

export function report(ctx: Ctx, t: Tags, kind = 'photo') {
  const s = (...keys: string[]) => { for (const k of keys) { const v = txt(t[k]); if (v) return v.slice(0, 600); } return ''; };
  const make = s('Make'), model = s('Model');
  const camera = model.toLowerCase().startsWith(make.toLowerCase().split(' ')[0] || '\0') ? model : `${make} ${model}`.trim();
  const zone = s('OffsetTimeOriginal', 'OffsetTime');
  const taken = s('DateTimeOriginal', 'CreateDate', 'DateCreated');
  const owner = s('OwnerName', 'CameraOwnerName');
  const tool = s('CreatorTool', 'Software');
  ctx.facts([
    ['Title', s('title', 'Title', 'ObjectName', 'Headline')],
    ['Description', s('ImageDescription', 'description', 'Caption', 'UserComment')],
    ['Taken', taken && zone ? `${taken} ${zone}` : taken],
    ['Camera', camera],
    ['Lens', s('LensModel', 'Lens', 'LensInfo')],
    ['Exposure', exposure({ time: t.ExposureTime, f: t.FNumber, iso: Array.isArray(t.ISO) ? t.ISO[0] : t.ISO, focal: t.FocalLength, focal35: t.FocalLengthIn35mmFormat })],
    ['Made with', tool],
    ['By', s('Artist', 'creator', 'Byline')],
    ['Copyright', s('Copyright', 'rights', 'CopyrightNotice')],
    ['Keywords', s('subject', 'Keywords')],
    ['Place', [s('Location', 'Sublocation'), s('City'), s('State'), s('Country')].filter(Boolean).join(', ')],
    ['Camera serial number', s('SerialNumber', 'BodySerialNumber')],
    ['Camera owner', owner],
    ['Colour profile', s('ProfileDescription')],
  ]);
  const lat = t.latitude, lon = t.longitude;
  if (typeof lat === 'number' && typeof lon === 'number' && Math.abs(lat) <= 90 && Math.abs(lon) <= 180 && (lat || lon)) {
    const where = position(lat, lon);
    const up = typeof t.GPSAltitude === 'number' ? `, ${Math.round(t.GPSAltitude)} m` : '';
    ctx.facts([['Position', where + up]]);
    ctx.finding('warn', `This ${kind} stores where it was taken: ${where}.`);
  }
  if (owner) ctx.finding('info', `This ${kind} names the camera's owner: ${owner}.`);
  if (/trainedAlgorithmicMedia/i.test(s('DigitalSourceType', 'digitalSourceType'))) ctx.finding('info', `The ${kind} is labelled as made by a generative AI model.`);
}
