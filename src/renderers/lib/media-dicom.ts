import type { DataSet, Element as Tag } from 'dicom-parser';
import { Plain } from './media-plain';
import { numbers, type Num } from './media-volume';

/** Plain names for the tags people meet most. VR is given where implicit files need it to read a number. */
const NAMES = `00020002 Kind of object|00020010 Transfer syntax|00020012 Software class|00020013 Written by software|00020016 Written by|00080005 Character set|00080008 Image type|00080012 Created on|00080013 Created at|00080016 Kind of object|00080018 Object ID|00080020 Study date|00080021 Series date|00080022 Acquisition date|00080023 Image date|00080030 Study time|00080031 Series time|00080032 Acquisition time|00080033 Image time|00080050 Accession number|00080060 Modality|00080064 Conversion type|00080070 Manufacturer|00080080 Hospital|00080081 Hospital address|00080090 Referring doctor|00081010 Station|00081030 Study|00081032 Procedure code|0008103e Series|00081040 Department|00081048 Doctors of record|00081050 Performing doctor|00081060 Reading doctor|00081070 Operator|00081090 Machine model|00081110 Referenced study|00081111 Referenced procedure|00081140 Referenced images|00082111 How it was derived|00100010 Patient name|00100020 Patient ID|00100021 Issuer of patient ID|00100030 Date of birth|00100032 Time of birth|00100040 Sex|00101000 Other patient IDs|00101001 Other patient names|00101010 Age|00101020 Height (m)|00101030 Weight (kg)|00101040 Patient address|00102154 Patient phone|00102160 Ethnic group|00102180 Occupation|001021b0 Medical history|00104000 Patient comments|00120062 Identity removed|00120063 How identity was removed|00180010 Contrast agent|00180015 Body part|00180020 Scanning sequence|00180021 Sequence variant|00180022 Scan options|00180023 Acquisition type|00180024 Sequence name|00180050 Slice thickness (mm)|00180060 Tube voltage (kV)|00180080 Repetition time (ms)|00180081 Echo time (ms)|00180082 Inversion time (ms)|00180083 Averages|00180084 Imaging frequency (MHz)|00180087 Field strength (T)|00180088 Slice spacing (mm)|00180091 Echo train length|00181000 Machine serial number|00181020 Software version|00181030 Protocol|00181040 Contrast route|00181063 Frame time (ms)|00181100 Reconstruction diameter (mm)|00181120 Gantry tilt|00181140 Rotation direction|00181150 Exposure time (ms)|00181151 Tube current (mA)|00181152 Exposure (mAs)|00181160 Filter|00181164 Detector spacing (mm)|00181210 Kernel|00181314 Flip angle|00185100 Patient position|00185101 View|0020000d Study ID, unique|0020000e Series ID, unique|00200010 Study ID|00200011 Series number|00200012 Acquisition number|00200013 Image number|00200020 Orientation|00200032 Position (mm)|00200037 Orientation (cosines)|00200052 Frame of reference|00200060 Side of body|00201041 Slice location (mm)|00204000 Image comments|00280002 Samples per pixel US|00280004 Colour type|00280006 Planar layout US|00280008 Number of frames|00280010 Rows US|00280011 Columns US|00280030 Pixel spacing (mm)|00280034 Pixel shape|00280100 Bits allocated US|00280101 Bits stored US|00280102 High bit US|00280103 Signed pixels US|00280106 Smallest value US|00280107 Largest value US|00280120 Padding value US|00280301 Text burned in|00281050 Window centre|00281051 Window width|00281052 Rescale intercept|00281053 Rescale slope|00281054 Rescale type|00281055 Window name|00281101 Red palette layout US|00281102 Green palette layout US|00281103 Blue palette layout US|00281201 Red palette|00281202 Green palette|00281203 Blue palette|00282110 Lossy compression|00282112 Lossy ratio|00321032 Requesting doctor|00321060 Requested procedure|00400244 Procedure date|00400245 Procedure time|00400254 Procedure|00400275 Request|00401001 Requested procedure ID|00880140 Storage group|7fe00010 Pixel data`;
export const TAGS = new Map(NAMES.split('|').map((s) => [s.slice(0, 8), s.slice(9).replace(/ US$/, '')]));
const SHORTS = new Set(NAMES.split('|').filter((s) => s.endsWith(' US')).map((s) => s.slice(0, 8)));

export const SYNTAX: Record<string, string> = {
  '1.2.840.10008.1.2': 'Uncompressed, implicit', '1.2.840.10008.1.2.1': 'Uncompressed', '1.2.840.10008.1.2.1.99': 'Deflated', '1.2.840.10008.1.2.2': 'Uncompressed, big-endian', '1.2.840.10008.1.2.5': 'Run-length packed',
  '1.2.840.10008.1.2.4.50': 'JPEG', '1.2.840.10008.1.2.4.51': '12-bit JPEG', '1.2.840.10008.1.2.4.57': 'Lossless JPEG', '1.2.840.10008.1.2.4.70': 'Lossless JPEG', '1.2.840.10008.1.2.4.80': 'JPEG-LS', '1.2.840.10008.1.2.4.81': 'JPEG-LS, near lossless',
  '1.2.840.10008.1.2.4.90': 'JPEG 2000, lossless', '1.2.840.10008.1.2.4.91': 'JPEG 2000', '1.2.840.10008.1.2.4.100': 'MPEG-2 video', '1.2.840.10008.1.2.4.102': 'H.264 video', '1.2.840.10008.1.2.4.103': 'H.264 video', '1.2.840.10008.1.2.4.107': 'HEVC video',
  '1.2.840.10008.1.2.4.201': 'High-throughput JPEG 2000', '1.2.840.10008.1.2.4.202': 'High-throughput JPEG 2000', '1.2.840.10008.1.2.4.203': 'High-throughput JPEG 2000', '1.2.840.10008.1.2.4.110': 'JPEG XL', '1.2.840.10008.1.2.4.112': 'JPEG XL',
};

const SETS: Record<string, string> = { 'ISO_IR 192': 'utf-8', 'ISO_IR 101': 'iso-8859-2', 'ISO_IR 109': 'iso-8859-3', 'ISO_IR 110': 'iso-8859-4', 'ISO_IR 144': 'iso-8859-5', 'ISO_IR 127': 'iso-8859-6', 'ISO_IR 126': 'iso-8859-7', 'ISO_IR 138': 'iso-8859-8', 'ISO_IR 148': 'windows-1254', 'ISO_IR 13': 'shift_jis', 'ISO_IR 166': 'windows-874', GB18030: 'gb18030', GBK: 'gbk', 'ISO 2022 IR 87': 'iso-2022-jp', 'ISO 2022 IR 149': 'euc-kr' };

/** Text in the character set the file declares. */
export function words(ds: DataSet, tag: string | Tag): string {
  const e = typeof tag === 'string' ? ds.elements[tag] : tag;
  if (!e || e.length <= 0 || e.dataOffset + e.length > ds.byteArray.length) return '';
  const set = (ds.string('x00080005') ?? '').split('\\').map((s) => s.trim()).filter(Boolean).at(-1) ?? '';
  const raw = (ds.byteArray as Uint8Array).subarray(e.dataOffset, e.dataOffset + Math.min(e.length, 4000));
  return new TextDecoder(SETS[set] ?? 'windows-1252').decode(raw).replace(/\0/g, '').trim();
}
export const person = (s: string) => s.split('=')[0]!.split('^').map((x) => x.trim()).filter(Boolean).join(' ');
export const day = (s: string) => s.replace(/^(\d{4})(\d\d)(\d\d)$/, '$1-$2-$3');

/** Every tag as rows for a table. Sequences are opened and indented. */
export function tagRows(ds: DataSet, out: string[][] = [], depth = 0): string[][] {
  for (const key of Object.keys(ds.elements).sort()) {
    if (out.length > 20_000) break;
    const e = ds.elements[key]!, id = key.slice(1), vr = e.vr ?? '';
    const name = '  '.repeat(depth) + (TAGS.get(id) ?? (parseInt(id.slice(3, 4), 16) & 1 ? 'Private' : id.endsWith('0000') ? 'Group length' : ''));
    out.push([`${id.slice(0, 4)},${id.slice(4)}`, vr, name, e.items ? `${e.items.length} ${e.items.length === 1 ? 'item' : 'items'}` : value(ds, e, id)]);
    if (e.items && depth < 8) for (const i of e.items) if (i.dataSet) tagRows(i.dataSet, out, depth + 1);
  }
  return out;
}

function value(ds: DataSet, e: Tag, id: string): string {
  const vr = e.vr ?? (SHORTS.has(id) ? 'US' : '');
  const w = { US: 2, SS: 2, UL: 4, SL: 4, FL: 4, FD: 8 }[vr];
  if (id === '7fe00010') return `${Math.max(0, e.length).toLocaleString('en')} bytes`;
  if (w) {
    const get = { US: ds.uint16, SS: ds.int16, UL: ds.uint32, SL: ds.int32, FL: ds.float, FD: ds.double }[vr]!;
    return Array.from({ length: Math.min(16, Math.floor(e.length / w)) }, (_, i) => get.call(ds, e.tag, i)).join(', ');
  }
  if (vr === 'AT') return ds.attributeTag(e.tag) ?? '';
  if (/^(OB|OW|OF|OD|OL|UN)$/.test(vr) && e.length > 64) return `${e.length.toLocaleString('en')} bytes`;
  const t = words(ds, e);
  if (/[\x01-\x08\x0e-\x1a\x1c-\x1f\ufffd]/.test(t)) return `${e.length.toLocaleString('en')} bytes`;
  return vr === 'UI' && SYNTAX[t] ? `${t} (${SYNTAX[t]})` : t;
}

export interface Scan {
  rows: number; cols: number; frames: number; samples: number; bits: number; stored: number; signed: boolean;
  planar: boolean; photo: string; slope: number; shift: number; syntax: string; windows: { name: string; at: number; width: number }[];
  /** Milliseconds per frame when the file says so. */
  pace: number;
}

export function readScan(ds: DataSet): Scan | null {
  const rows = ds.uint16('x00280010') ?? 0, cols = ds.uint16('x00280011') ?? 0;
  if (!rows || !cols || !ds.elements.x7fe00010) return null;
  const bits = ds.uint16('x00280100') ?? 8, stored = Math.min(ds.uint16('x00280101') ?? bits, bits);
  const at = (ds.string('x00281050') ?? '').split('\\').map(parseFloat), wide = (ds.string('x00281051') ?? '').split('\\').map(parseFloat), names = words(ds, 'x00281055').split('\\');
  const windows = at.map((v, i) => ({ name: names[i]?.trim() || `Saved view ${i + 1}`, at: v, width: wide[i] ?? NaN })).filter((x) => Number.isFinite(x.at) && x.width > 0).slice(0, 12);
  return { rows, cols, bits, stored, windows, frames: Math.max(1, Math.min(100_000, ds.intString('x00280008') || 1)), samples: ds.uint16('x00280002') ?? 1, signed: ds.uint16('x00280103') === 1, planar: ds.uint16('x00280006') === 1,
    photo: (ds.string('x00280004') ?? 'MONOCHROME2').trim(), slope: ds.floatString('x00281053') || 1, shift: ds.floatString('x00281052') || 0, syntax: (ds.string('x00020010') ?? '').trim(), pace: ds.floatString('x00181063') || 0 };
}

/** Unpacks one run-length frame into samples in little-endian order, colours kept apart. */
export function unpackRle(f: Uint8Array, count: number, samples: number, bytes: number): Uint8Array {
  const v = new DataView(f.buffer, f.byteOffset, f.byteLength);
  if (f.length < 64) throw new Plain('The picture data in this scan is damaged.');
  const n = v.getUint32(0, true), out = new Uint8Array(count * samples * bytes);
  if (n < 1 || n > 15) throw new Plain('The picture data in this scan is damaged.');
  for (let s = 0; s < Math.min(n, samples * bytes); s++) {
    let p = v.getUint32(4 + s * 4, true);
    const end = s + 1 < n ? Math.min(f.length, v.getUint32(8 + s * 4, true)) : f.length;
    // Segments run from the most significant byte down.
    let o = Math.floor(s / bytes) * count * bytes + (bytes - 1 - (s % bytes));
    const stop = (Math.floor(s / bytes) + 1) * count * bytes;
    while (p < end && o < stop) {
      const c = f[p++]!;
      if (c < 128) for (let k = 0; k <= c && o < stop && p < end; k++, o += bytes) out[o] = f[p++]!;
      else if (c > 128) { const x = f[p++] ?? 0; for (let k = 0; k < 257 - c && o < stop; k++, o += bytes) out[o] = x; }
    }
  }
  return out;
}

export interface Frame { grey?: Num; rgba?: Uint8Array; jpeg?: Uint8Array }

/** Turns raw samples into one brightness list, or RGBA for colour scans. */
export function arrange(ds: DataSet, s: Scan, raw: Uint8Array, at: number, le: boolean, apart = s.planar): Frame {
  const n = s.rows * s.cols;
  if (s.samples === 1) {
    if (s.bits === 1) { const g = new Uint8Array(n); for (let i = 0; i < n; i++) g[i] = ((raw[at + (i >> 3)] ?? 0) >> (i & 7)) & 1; return { grey: g }; }
    const kind = s.bits <= 8 ? (s.signed ? 'i8' : 'u8') : s.bits <= 16 ? (s.signed ? 'i16' : 'u16') : s.signed ? 'i32' : 'u32';
    const g = numbers(raw, at, n, kind, le);
    // Old scanners hid overlays in the unused top bits.
    if (s.stored < s.bits && s.bits <= 16) { const up = 32 - s.stored; for (let i = 0; i < n; i++) g[i] = s.signed ? (g[i]! << up) >> up : (g[i]! << up) >>> up; }
    return s.photo === 'PALETTE COLOR' ? { rgba: palette(ds, g) } : { grey: g };
  }
  if (s.samples < 3 || s.bits !== 8) throw new Plain(`This scan has ${s.samples} samples of ${s.bits} bits per pixel, which cannot be drawn here.`);
  const o = new Uint8Array(n * 4), half = s.photo === 'YBR_FULL_422' && !apart && raw.length - at < n * 3 * s.frames;
  for (let i = 0; i < n; i++) {
    let a, b, c;
    if (half) { const p = at + (i >> 1) * 4; a = raw[p + (i & 1)]!; b = raw[p + 2]!; c = raw[p + 3]!; }
    else if (apart) { a = raw[at + i]!; b = raw[at + n + i]!; c = raw[at + 2 * n + i]!; }
    else { a = raw[at + i * 3]!; b = raw[at + i * 3 + 1]!; c = raw[at + i * 3 + 2]!; }
    if (s.photo.startsWith('YBR')) { const y = a, u = b - 128, w = c - 128; a = y + 1.402 * w; b = y - 0.344136 * u - 0.714136 * w; c = y + 1.772 * u; }
    o[i * 4] = Math.max(0, Math.min(255, a ?? 0)); o[i * 4 + 1] = Math.max(0, Math.min(255, b ?? 0)); o[i * 4 + 2] = Math.max(0, Math.min(255, c ?? 0)); o[i * 4 + 3] = 255;
  }
  return { rgba: o };
}

function palette(ds: DataSet, g: Num): Uint8Array {
  const o = new Uint8Array(g.length * 4).fill(255);
  for (let c = 0; c < 3; c++) {
    const tag = `x0028120${c + 1}`, e = ds.elements[tag], size = ds.uint16(`x0028110${c + 1}`, 0) || 65536, first = ds.uint16(`x0028110${c + 1}`, 1) ?? 0, bits = ds.uint16(`x0028110${c + 1}`, 2) ?? 16;
    if (!e) throw new Plain('The colour table of this scan is missing.');
    const wide = e.length >= size * 2;
    for (let i = 0; i < g.length; i++) {
      const k = Math.max(0, Math.min(size - 1, g[i]! - first));
      const v = wide ? ds.uint16(tag, k) ?? 0 : (ds.byteArray as Uint8Array)[e.dataOffset + k] ?? 0;
      o[i * 4 + c] = wide && bits > 8 ? v >> 8 : v;
    }
  }
  return o;
}

export const PRESETS = [{ name: 'Soft tissue', at: 40, width: 400 }, { name: 'Lung', at: -600, width: 1500 }, { name: 'Bone', at: 400, width: 1800 }, { name: 'Brain', at: 40, width: 80 }];
