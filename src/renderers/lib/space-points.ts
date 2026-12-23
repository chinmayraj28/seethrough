// Reads point clouds: LAS, PCD, PTS and plain lists of X Y Z.

export interface Cloud {
  n: number; total: number;
  pos: Float32Array; origin: [number, number, number];
  rgb: Uint8Array | null; intensity: Float32Array | null; kind: Uint8Array | null;
  min: [number, number, number]; max: [number, number, number];
  facts: [string, string][];
}
export const KEEP = 3_000_000;
const bad = (s: string) => new Error(s);
const MISSING = 'The file ends too early. Some of its points are missing.';

/** Collects at most KEEP points, moving them near zero before they lose precision. */
class Sink {
  pos: Float32Array; rgb: Uint8Array | null; intensity: Float32Array | null; kind: Uint8Array | null;
  n = 0; origin: [number, number, number] | null = null;
  min: [number, number, number] = [Infinity, Infinity, Infinity]; max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  step: number;
  constructor(public total: number, has: { rgb?: boolean; intensity?: boolean; kind?: boolean }) {
    this.step = Math.max(1, Math.ceil(total / KEEP));
    const n = Math.ceil(total / this.step);
    this.pos = new Float32Array(n * 3);
    this.rgb = has.rgb ? new Uint8Array(n * 3) : null;
    this.intensity = has.intensity ? new Float32Array(n) : null;
    this.kind = has.kind ? new Uint8Array(n) : null;
  }
  /** False when the point has no position. */
  add(x: number, y: number, z: number): boolean {
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z) || this.n * 3 >= this.pos.length) return false;
    const o = (this.origin ??= [x, y, z]);
    const p = this.n * 3;
    this.pos[p] = x - o[0]; this.pos[p + 1] = y - o[1]; this.pos[p + 2] = z - o[2];
    const { min, max } = this;
    if (x < min[0]) min[0] = x; if (y < min[1]) min[1] = y; if (z < min[2]) min[2] = z;
    if (x > max[0]) max[0] = x; if (y > max[1]) max[1] = y; if (z > max[2]) max[2] = z;
    this.n++;
    return true;
  }
  done(facts: [string, string][]): Cloud {
    if (!this.n) throw bad('There are no points with a position in this file.');
    const { n } = this;
    const flat = (a: ArrayLike<number> | null) => { if (!a) return true; for (let i = 1; i < a.length && i < n; i++) if (a[i] !== a[0]) return false; return true; };
    return { n, total: this.total, pos: this.pos.subarray(0, n * 3), origin: this.origin!, rgb: this.rgb && this.rgb.some(Boolean) ? this.rgb.subarray(0, n * 3) : null, intensity: flat(this.intensity) ? null : this.intensity!.subarray(0, n), kind: flat(this.kind) ? null : this.kind!.subarray(0, n), min: this.min, max: this.max, facts };
  }
}

// ---- LAS
const LAS_SIZE = [20, 28, 26, 34, 57, 63, 30, 36, 38];
const RGB_AT: Record<number, number> = { 2: 20, 3: 28, 5: 28, 7: 30, 8: 30 };
export async function parseLas(size: number, read: (from: number, to: number) => Promise<Uint8Array>, stop: () => boolean): Promise<Cloud> {
  const b = await read(0, Math.min(size, 375));
  if (b.length < 227) throw bad(MISSING);
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const text = (at: number, n: number) => new TextDecoder('latin1').decode(b.subarray(at, at + n)).replace(/\0[\s\S]*$/, '').trim();
  const minor = b[25]!;
  const raw = b[104]!;
  const start = v.getUint32(96, true), len = v.getUint16(105, true);
  if (raw & 0x80 || raw & 0x40) throw bad('The points in this file are compressed (LAZ), which cannot be read here. Convert it to plain LAS first.');
  const format = raw & 0x3f;
  if (b[24] !== 1 || format > 10) throw bad('This LAS file uses a version that is not known.');
  if (format > 8) throw bad('This LAS file stores full waveforms with its points (format 9 or 10), which cannot be read here.');
  let total = v.getUint32(107, true);
  if (minor >= 4 && b.length >= 255) { const big = Number(v.getBigUint64(247, true)); if (big) total = big; }
  if (len < LAS_SIZE[format]! || start < 227) throw bad('The header of this LAS file is damaged.');
  if (start + total * len > size) throw bad(MISSING);
  if (!total) throw bad('This LAS file has no points in it.');
  const scale = [0, 8, 16].map((o) => v.getFloat64(131 + o, true)), offset = [0, 8, 16].map((o) => v.getFloat64(155 + o, true));
  const sink = new Sink(total, { rgb: format in RGB_AT, intensity: true, kind: true });
  const rgbAt = RGB_AT[format] ?? 0, kindAt = format >= 6 ? 16 : 15;
  const wide = sink.rgb ? new Uint16Array(sink.rgb.length) : null;
  let peak = 0;
  const block = Math.max(1, Math.floor((8 << 20) / len));
  for (let i = 0; i < total; i += block) {
    if (stop()) break;
    const m = Math.min(block, total - i);
    const part = await read(start + i * len, start + (i + m) * len);
    const d = new DataView(part.buffer, part.byteOffset, part.byteLength);
    for (let k = (sink.step - (i % sink.step)) % sink.step; k < m; k += sink.step) {
      const at = k * len, n = sink.n;
      if (!sink.add(d.getInt32(at, true) * scale[0]! + offset[0]!, d.getInt32(at + 4, true) * scale[1]! + offset[1]!, d.getInt32(at + 8, true) * scale[2]! + offset[2]!)) continue;
      sink.intensity![n] = d.getUint16(at + 12, true);
      sink.kind![n] = format >= 6 ? part[at + kindAt]! : part[at + kindAt]! & 31;
      if (wide) for (let c = 0; c < 3; c++) { const q = d.getUint16(at + rgbAt + c * 2, true); wide[n * 3 + c] = q; if (q > peak) peak = q; }
    }
  }
  // Colours should use 16 bits. Many programs only fill the lower 8.
  if (wide) for (let i = 0; i < wide.length; i++) sink.rgb![i] = peak > 255 ? wide[i]! >> 8 : wide[i]!;
  const facts: [string, string][] = [['Version', `LAS 1.${minor}, point format ${format}`]];
  const sys = text(26, 32), soft = text(58, 32), day = v.getUint16(90, true), year = v.getUint16(92, true);
  if (soft) facts.push(['Made with', soft]);
  if (sys && !/^(OTHER|unknown)$/i.test(sys)) facts.push(['System', sys]);
  if (year > 1980 && year < 2200 && day > 0 && day < 367) facts.push(['Created', new Date(Date.UTC(year, 0, day)).toISOString().slice(0, 10)]);
  return sink.done(facts);
}
export const CLASSES: Record<number, string> = { 0: 'Never classified', 1: 'Unclassified', 2: 'Ground', 3: 'Low vegetation', 4: 'Medium vegetation', 5: 'High vegetation', 6: 'Building', 7: 'Low noise', 8: 'Key point', 9: 'Water', 10: 'Rail', 11: 'Road', 12: 'Overlap', 13: 'Wire guard', 14: 'Wire', 15: 'Tower', 16: 'Wire connector', 17: 'Bridge', 18: 'High noise' };

// ---- PCD
/** LZF, the small compressor PCD uses. Every read and write is checked. */
export function lzf(src: Uint8Array, size: number): Uint8Array {
  const out = new Uint8Array(size);
  const broken = () => bad('The compressed points in this file are damaged.');
  let i = 0, o = 0;
  while (i < src.length) {
    const c = src[i++]!;
    if (c < 32) {
      const n = c + 1;
      if (i + n > src.length || o + n > size) throw broken();
      out.set(src.subarray(i, i + n), o);
      i += n; o += n;
    } else {
      let n = c >> 5;
      if (n === 7) n += src[i++] ?? 0;
      let from = o - ((c & 31) << 8) - 1;
      from -= src[i++] ?? 0;
      n += 2;
      if (from < 0 || o + n > size) throw broken();
      for (; n > 0; n--) out[o++] = out[from++]!;
    }
  }
  if (o !== size) throw broken();
  return out;
}

export function parsePcd(b: Uint8Array): Cloud {
  const head = new TextDecoder('latin1').decode(b.subarray(0, 8192));
  const m = /^DATA[ \t]+(\w+)[ \t]*\r?\n/m.exec(head);
  const get = (k: string) => new RegExp(`^${k}[ \\t]+(.+?)\\s*$`, 'm').exec(head)?.[1]?.split(/\s+/) ?? [];
  const fields = get('FIELDS').map((s) => s.toLowerCase());
  if (!m || !fields.length) throw bad('The start of this PCD file is damaged or missing.');
  const size = get('SIZE').map(Number), type = get('TYPE'), cnt = get('COUNT').map(Number);
  const w = +(get('WIDTH')[0] ?? 0), ht = +(get('HEIGHT')[0] ?? 1);
  const total = +(get('POINTS')[0] ?? w * ht);
  const at: number[] = [];
  let len = 0;
  fields.forEach((_, i) => { at.push(len); len += (size[i] ?? 4) * (cnt[i] ?? 1); });
  if (!Number.isInteger(total) || total < 0 || !(len > 0 && len < 65_536) || size.some((s) => ![1, 2, 4, 8].includes(s))) throw bad('The start of this PCD file is damaged.');
  if (!total) throw bad('This PCD file has no points in it.');
  const F = (k: string) => fields.indexOf(k);
  const [x, y, z, rgb, ity] = [F('x'), F('y'), F('z'), F('rgb') >= 0 ? F('rgb') : F('rgba'), F('intensity') >= 0 ? F('intensity') : F('i')];
  if (x < 0 || y < 0 || z < 0) throw bad('The points in this file have no X, Y and Z.');
  const body = m.index + m[0].length;
  const sort = m[1]!.toLowerCase();
  const facts: [string, string][] = [['Stored as', { ascii: 'Text', binary: 'Binary', binary_compressed: 'Compressed binary' }[sort] ?? sort], ['Fields', fields.filter((f) => f !== '_').join(', ')]];
  if (ht > 1) facts.push(['Arranged as', `${w} × ${ht} grid`]);

  if (sort === 'ascii') {
    if (total > b.length) throw bad(MISSING);
    const col: number[] = [];
    let c = 0;
    fields.forEach((_, i) => { col.push(c); c += cnt[i] ?? 1; });
    const sink = new Sink(total, { rgb: rgb >= 0, intensity: ity >= 0 });
    const f4 = new DataView(new ArrayBuffer(4));
    let row = 0;
    for (const s of rows(b.subarray(body))) {
      if (row >= total) break;
      if (row++ % sink.step) continue;
      const q = s.split(/\s+/), n = sink.n;
      if (q.length < c) { if (row < total) continue; throw bad(MISSING); }
      if (!sink.add(+q[col[x]!]!, +q[col[y]!]!, +q[col[z]!]!)) continue;
      if (sink.rgb) { const t = q[col[rgb]!]!; let p = +t; if (type[rgb] === 'F') { f4.setFloat32(0, p); p = f4.getUint32(0); } sink.rgb.set([(p >> 16) & 255, (p >> 8) & 255, p & 255], n * 3); }
      if (sink.intensity) sink.intensity[n] = +q[col[ity]!]!;
    }
    if (row < total) throw bad(MISSING);
    return sink.done(facts);
  }
  let data: Uint8Array;
  let stride = len;
  const base = [...at];
  if (sort === 'binary') {
    if (body + total * len > b.length) throw bad(MISSING);
    data = b.subarray(body, body + total * len);
  } else if (sort === 'binary_compressed') {
    if (body + 8 > b.length) throw bad(MISSING);
    const v = new DataView(b.buffer, b.byteOffset + body);
    const packed = v.getUint32(0, true), full = v.getUint32(4, true);
    if (body + 8 + packed > b.length) throw bad(MISSING);
    if (full !== total * len || full > 1.5e9) throw bad('The start of this PCD file is damaged.');
    data = lzf(b.subarray(body + 8, body + 8 + packed), full);
    // Compressed files keep each field together instead of each point.
    stride = 0;
    at.forEach((o, i) => { base[i] = o * total; });
  } else throw bad('This PCD file stores its points in a way that is not known.');
  const v = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const value = (i: number, r: number) => {
    const p = base[i]! + r * (stride || size[i]! * (cnt[i] ?? 1)), s = size[i]!, t = type[i];
    if (t === 'F') return s === 8 ? v.getFloat64(p, true) : v.getFloat32(p, true);
    if (s === 8) return Number(t === 'U' ? v.getBigUint64(p, true) : v.getBigInt64(p, true));
    if (t === 'U') return s === 1 ? v.getUint8(p) : s === 2 ? v.getUint16(p, true) : v.getUint32(p, true);
    return s === 1 ? v.getInt8(p) : s === 2 ? v.getInt16(p, true) : v.getInt32(p, true);
  };
  const sink = new Sink(total, { rgb: rgb >= 0 && size[rgb] === 4, intensity: ity >= 0 });
  for (let r = 0; r < total; r += sink.step) {
    const n = sink.n;
    if (!sink.add(value(x, r), value(y, r), value(z, r))) continue;
    if (sink.rgb) { const p = base[rgb]! + r * (stride || 4); sink.rgb[n * 3] = data[p + 2]!; sink.rgb[n * 3 + 1] = data[p + 1]!; sink.rgb[n * 3 + 2] = data[p]!; }
    if (sink.intensity) sink.intensity[n] = value(ity, r);
  }
  return sink.done(facts);
}

/** Non-empty lines, without turning the whole file into text at once. */
function* rows(b: Uint8Array): Generator<string> {
  const td = new TextDecoder('latin1');
  let rest = '';
  for (let at = 0; at < b.length; at += 1 << 20) {
    const part = (rest + td.decode(b.subarray(at, at + (1 << 20)))).split('\n');
    rest = part.pop()!;
    if (rest.length > 100_000) throw bad('The lines in this file are far too long to be points.');
    for (const s of part) { const t = s.trim(); if (t) yield t; }
  }
  if (rest.trim()) yield rest.trim();
}

/** PTS and XYZ: a line for each point, X Y Z, then intensity and colour when there are more columns. */
export function parsePts(b: Uint8Array): Cloud {
  let lines = 0;
  for (let i = 0; i < b.length; i++) if (b[i] === 10) lines++;
  if (b.length && b.at(-1) !== 10) lines++;
  let sink: Sink | null = null;
  let want = 0, seen = 0, wrong = 0, cols = 0, colourAt = -1, unit = false;
  for (const s of rows(b)) {
    if (/^(#|\/\/)/.test(s)) continue;
    const q = s.split(/[\s,;]+/).map(Number);
    if (q.length === 1 && Number.isInteger(q[0]) && (!seen || !want)) { want += q[0]!; continue; }
    if (q.length < 3 || q.some((v, i) => i < 3 && Number.isNaN(v))) { if (seen || ++wrong > 20) { wrong++; if (wrong > 20 && wrong > seen / 10) throw bad('This is not a readable list of points. Each line should start with three numbers.'); } continue; }
    if (!sink) {
      cols = q.length;
      colourAt = cols >= 7 ? 4 : cols === 6 ? 3 : -1;
      // Six columns can also be normals, which are small and often negative.
      if (cols === 6 && q.slice(3).some((v) => v < 0)) colourAt = -1;
      unit = colourAt >= 0 && q.slice(colourAt, colourAt + 3).some((v) => v % 1 !== 0);
      sink = new Sink(Math.max(1, lines), { rgb: colourAt >= 0, intensity: cols === 4 || cols >= 7 });
    }
    if (seen++ % sink.step) continue;
    const n = sink.n;
    if (!sink.add(q[0]!, q[1]!, q[2]!)) continue;
    if (sink.rgb) for (let c = 0; c < 3; c++) sink.rgb[n * 3 + c] = Math.min(255, Math.max(0, (q[colourAt + c] || 0) * (unit ? 255 : 1)));
    if (sink.intensity) sink.intensity[n] = q[3] || 0;
  }
  if (!sink) throw bad('This is not a readable list of points. Each line should start with three numbers.');
  if (want > seen) throw bad(MISSING);
  sink.total = seen;
  return sink.done([['Columns', cols === 3 ? 'X, Y, Z' : cols === 4 ? 'X, Y, Z, intensity' : cols >= 7 ? 'X, Y, Z, intensity, red, green, blue' : colourAt >= 0 ? 'X, Y, Z, red, green, blue' : `X, Y, Z and ${cols - 3} more`]]);
}
