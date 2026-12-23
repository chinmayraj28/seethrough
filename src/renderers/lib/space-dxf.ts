// Reads DXF drawings into plain polylines, fills and texts. DXF is a list of
// (number, value) pairs, one per line, or the same in a binary form.

export type M = [number, number, number, number, number, number]; // a b c d e f, as in canvas
export interface Run { layer: number; color: string; dash: number[]; pts: Float32Array; ends: Uint32Array; fill: 0 | 1 | 2 }
export interface Label { layer: number; color: string; m: M; lines: string[]; height: number; ax: 0 | 0.5 | 1; ay: 0 | 0.5 | 1 | 2; width: number; wrap: number }
export interface Layer { name: string; color: string; on: boolean; count: number }
export interface Drawing {
  runs: Run[]; labels: Label[]; layers: Layer[];
  min: [number, number]; max: [number, number]; origin: [number, number];
  unit: number; version: string; savedBy: string; entities: number; blocks: number; kinds: Map<string, number>; skipped: Map<string, number>; paper: boolean; cut: boolean;
}

/** Colour names used until drawing: '' is the ink colour, 'layer' and 'block' are looked up. */
const LIMIT_POINTS = 6_000_000;
const LIMIT_INSERTS = 200_000;
type Pair = [code: number, value: string];
interface Ent { type: string; g: Pair[]; kids?: Ent[] }

const sentence = (s: string) => new Error(s);

export function pairsOf(b: Uint8Array): Pair[] {
  const head = new TextDecoder('latin1').decode(b.subarray(0, 22));
  if (head.startsWith('AutoCAD Binary DXF')) return binaryPairs(b);
  let text = new TextDecoder('latin1').decode(b);
  const ver = /\$ACADVER\s+1\s+AC(\d+)/.exec(text.slice(0, 20_000))?.[1];
  // Drawings since 2007 are UTF-8. Older ones use the code page in the header.
  if (!ver || +ver >= 1021) { const t = new TextDecoder().decode(b); if (!t.includes('\ufffd')) text = t; }
  else {
    const page = /\$DWGCODEPAGE\s+3\s+ansi_(\d+)/i.exec(text.slice(0, 20_000))?.[1];
    const name = page === '932' ? 'shift_jis' : page === '936' ? 'gbk' : page === '949' ? 'euc-kr' : page === '950' ? 'big5' : page && /^125\d$/.test(page) ? `windows-${page}` : '';
    if (name && name !== 'windows-1252') text = new TextDecoder(name).decode(b);
  }
  const out: Pair[] = [];
  let at = 0;
  const line = () => {
    let e = text.indexOf('\n', at);
    if (e < 0) e = text.length;
    const s = text.slice(at, text[e - 1] === '\r' ? e - 1 : e);
    at = e + 1;
    return s;
  };
  while (at < text.length) {
    const c = line();
    const code = Number(c);
    if (!c.trim() && at >= text.length) break;
    if (!Number.isInteger(code) || !c.trim()) throw sentence('This drawing is damaged. A line that should hold a number does not.');
    if (at > text.length) break;
    out.push([code, line()]);
    if (code === 0 && out.at(-1)![1].trim() === 'EOF') return out;
  }
  if (!out.length || out[0]![1].trim() !== 'SECTION' && !out.some((p) => p[0] === 0 && p[1].trim() === 'SECTION')) throw sentence('This is not a DXF drawing.');
  throw sentence('The file ends too early. The closing line of the drawing is missing.');
}

function binaryPairs(b: Uint8Array): Pair[] {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const out: Pair[] = [];
  let at = 22;
  // Release 12 and older use one byte for the code. The second pair tells which it is.
  const wide = b[at + 1] === 0 && b[at + 2] === 0x53;
  const td = new TextDecoder();
  try {
    for (;;) {
      let c: number;
      if (wide) { c = v.getInt16(at, true); at += 2; } else { c = v.getUint8(at++); if (c === 255) { c = v.getInt16(at, true); at += 2; } }
      let s: string;
      if ((c >= 10 && c <= 59) || (c >= 110 && c <= 149) || (c >= 210 && c <= 239) || (c >= 460 && c <= 469) || (c >= 1010 && c <= 1059)) { s = String(v.getFloat64(at, true)); at += 8; }
      else if ((c >= 60 && c <= 79) || (c >= 170 && c <= 179) || (c >= 270 && c <= 289) || (c >= 370 && c <= 389) || (c >= 400 && c <= 409) || (c >= 1060 && c <= 1070)) { s = String(v.getInt16(at, true)); at += 2; }
      else if ((c >= 90 && c <= 99) || (c >= 420 && c <= 429) || (c >= 440 && c <= 459) || c === 1071) { s = String(v.getInt32(at, true)); at += 4; }
      else if (c >= 160 && c <= 169) { s = String(v.getBigInt64(at, true)); at += 8; }
      else if (c >= 290 && c <= 299) { s = String(v.getUint8(at)); at += 1; }
      else if ((c >= 310 && c <= 319) || c === 1004) { at += 1 + v.getUint8(at); s = ''; }
      else { const e = b.indexOf(0, at); if (e < 0) throw 0; s = td.decode(b.subarray(at, e)); at = e + 1; }
      out.push([c, s]);
      if (c === 0 && s === 'EOF') return out;
    }
  } catch { throw sentence('The file ends too early. The closing line of the drawing is missing.'); }
}

export function aci(i: number): string {
  const fixed: Record<number, string> = { 0: '', 7: '', 1: '#ff0000', 2: '#ffff00', 3: '#00ff00', 4: '#00ffff', 5: '#0000ff', 6: '#ff00ff', 8: '#808080', 9: '#c0c0c0', 250: '#333333', 251: '#505050', 252: '#696969', 253: '#828282', 254: '#bebebe', 255: '' };
  if (i in fixed) return fixed[i]!;
  if (i < 10 || i > 249) return '';
  const hue = (Math.floor(i / 10) - 1) * 15;
  const d = i % 10;
  const val = [1, 0.65, 0.5, 0.3, 0.15][d >> 1]!;
  const sat = d % 2 ? 0.5 : 1;
  const f = (n: number) => { const k = (n + hue / 60) % 6; return Math.round(255 * val * (1 - sat * Math.max(0, Math.min(k, 4 - k, 1)))); };
  return `#${[f(5), f(3), f(1)].map((x) => x.toString(16).padStart(2, '0')).join('')}`;
}

const mul = (m: M, n: M): M => [m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3], m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]];
const ONE: M = [1, 0, 0, 1, 0, 0];
const FLIP: M = [-1, 0, 0, 1, 0, 0];

const val = (e: Ent, c: number, or = 0): number => { for (const p of e.g) if (p[0] === c) { const n = parseFloat(p[1]); return Number.isFinite(n) ? n : or; } return or; };
const has = (e: Ent, c: number) => e.g.some((p) => p[0] === c);
const str = (e: Ent, c: number): string => e.g.find((p) => p[0] === c)?.[1].trim() ?? '';

/** Points from repeated groups such as 10, 20. */
function points(e: Ent, cx: number, cy: number): number[] {
  const out: number[] = [];
  for (const [c, v] of e.g) { if (c === cx) out.push(parseFloat(v), 0); else if (c === cy && out.length) out[out.length - 1] = parseFloat(v); }
  return out;
}

/** Where an arc from `a` to `z` ends, going forwards and at most once round. No loop, because a file may ask for an angle of any size. */
export const turnEnd = (a: number, z: number): number => {
  const T = 2 * Math.PI, d = z - a;
  return a + (d > T ? T : d > 0 ? d : (d % T) + T);
};

export function arc(cx: number, cy: number, rx: number, ry: number, tilt: number, a0: number, a1: number, out: number[]): void {
  const n = Math.max(2, Math.min(180, Math.ceil(Math.abs(a1 - a0) / (Math.PI / 72))));
  const c = Math.cos(tilt), s = Math.sin(tilt);
  for (let i = 0; i <= n; i++) {
    const a = a0 + ((a1 - a0) * i) / n;
    const x = Math.cos(a) * rx, y = Math.sin(a) * ry;
    out.push(cx + x * c - y * s, cy + x * s + y * c);
  }
}
/** A bulge is the tangent of a quarter of the arc's angle. */
export function bulge(x0: number, y0: number, x1: number, y1: number, b: number, out: number[]): void {
  const dx = x1 - x0, dy = y1 - y0;
  if (!b || !(dx || dy) || !Number.isFinite(b)) { out.push(x1, y1); return; }
  const k = (1 - b * b) / (4 * b);
  const cx = (x0 + x1) / 2 - dy * k, cy = (y0 + y1) / 2 + dx * k;
  const a = Math.atan2(y0 - cy, x0 - cx);
  const pts: number[] = [];
  arc(cx, cy, Math.hypot(x0 - cx, y0 - cy), Math.hypot(x0 - cx, y0 - cy), 0, a, a + 4 * Math.atan(b), pts);
  for (let i = 2; i < pts.length - 2; i++) out.push(pts[i]!);
  out.push(x1, y1);
}
function chain(p: { x: number; y: number; b: number }[], closed: boolean): number[] {
  if (!p.length) return [];
  const out = [p[0]!.x, p[0]!.y];
  const n = closed ? p.length : p.length - 1;
  for (let i = 0; i < n; i++) { const q = p[(i + 1) % p.length]!; bulge(p[i]!.x, p[i]!.y, q.x, q.y, p[i]!.b, out); }
  return out;
}

export function spline(degree: number, knots: number[], ctrl: number[], weights: number[]): number[] {
  const n = ctrl.length / 2;
  if (n < 2) return ctrl;
  if (degree < 1 || degree > 11 || n <= degree || knots.length < n + degree + 1) return ctrl;
  const out: number[] = [];
  const steps = Math.max(1, Math.min(16, Math.floor(20_000 / n)));
  const dx = new Float64Array(degree + 1), dy = new Float64Array(degree + 1), dw = new Float64Array(degree + 1);
  const at = (u: number, k: number) => {
    for (let j = 0; j <= degree; j++) { const i = j + k - degree; const w = weights[i] || 1; dx[j] = ctrl[i * 2]! * w; dy[j] = ctrl[i * 2 + 1]! * w; dw[j] = w; }
    for (let r = 1; r <= degree; r++) for (let j = degree; j >= r; j--) {
      const lo = knots[j + k - degree]!, hi = knots[j + 1 + k - r]!;
      const t = hi > lo ? (u - lo) / (hi - lo) : 0;
      dx[j] = (1 - t) * dx[j - 1]! + t * dx[j]!; dy[j] = (1 - t) * dy[j - 1]! + t * dy[j]!; dw[j] = (1 - t) * dw[j - 1]! + t * dw[j]!;
    }
    out.push(dx[degree]! / dw[degree]!, dy[degree]! / dw[degree]!);
  };
  for (let k = degree; k < n; k++) {
    const a = knots[k]!, b = knots[k + 1]!;
    if (!(b > a)) continue;
    if (!out.length) at(a, k);
    for (let s = 1; s <= steps; s++) at(a + ((b - a) * s) / steps, k);
  }
  return out.length ? out : ctrl;
}

/** The text of MTEXT without its formatting codes. */
export function mtext(s: string): string[] {
  return plain(s.replace(/\\\\/g, '\u0001').replace(/\\([{}])/g, (_, c: string) => (c === '{' ? '\u0002' : '\u0003'))
    .replace(/\\S([^;]*);/g, (_, f: string) => f.replace(/[#^]\s*/, '/'))
    .replace(/\\[fFHCcTQWAp][^;\\{}]*;/g, '').replace(/\\P|\\N|\\X/g, '\n').replace(/\\~/g, ' ').replace(/\\[LlOoKk]/g, '').replace(/[{}]/g, '')
    .replace(/\u0002/g, '{').replace(/\u0003/g, '}').replace(/\u0001/g, '\\')).split('\n');
}
export function plain(s: string): string {
  return s.replace(/%%c/gi, 'Ø').replace(/%%d/gi, '°').replace(/%%p/gi, '±').replace(/%%[uok]/gi, '').replace(/%%(\d{3})/g, (_, d: string) => String.fromCharCode(+d)).replace(/%%%/g, '%')
    .replace(/\\U\+([0-9A-Fa-f]{4})/g, (_, h: string) => String.fromCharCode(parseInt(h, 16)));
}

export function readDxf(b: Uint8Array): Drawing {
  const pairs = pairsOf(b);
  // ---- split into sections and entities
  const header = new Map<string, Pair[]>();
  const layers = new Map<string, Layer & { i: number }>();
  const dashes = new Map<string, number[]>();
  const blocks = new Map<string, { x: number; y: number; ents: Ent[] }>();
  const drawn: Ent[] = [];
  let i = 0;
  const entity = (): Ent => {
    const e: Ent = { type: pairs[i]![1].trim().toUpperCase(), g: [] };
    for (i++; i < pairs.length && pairs[i]![0] !== 0; i++) e.g.push(pairs[i]!);
    // Vertices and attributes follow their owner until SEQEND.
    if (e.type === 'POLYLINE' || (e.type === 'INSERT' && val(e, 66) === 1)) {
      e.kids = [];
      while (i < pairs.length && /^(VERTEX|ATTRIB)\s*$/.test(pairs[i]![1])) e.kids.push(entity());
      if (pairs[i]?.[1].trim() === 'SEQEND') entity();
    }
    return e;
  };
  while (i < pairs.length) {
    if (pairs[i]![0] !== 0 || pairs[i]![1].trim() !== 'SECTION') { i++; continue; }
    const name = pairs[i + 1]?.[1].trim();
    i += 2;
    if (name === 'HEADER') {
      let cur: Pair[] = [];
      for (; i < pairs.length && pairs[i]![0] !== 0; i++) if (pairs[i]![0] === 9) header.set(pairs[i]![1].trim(), (cur = [])); else cur.push(pairs[i]!);
      continue;
    }
    let block: { x: number; y: number; ents: Ent[] } | null = null;
    while (i < pairs.length && pairs[i]![1].trim() !== 'ENDSEC') {
      const e = entity();
      if (name === 'TABLES') {
        if (e.type === 'LAYER') {
          const c = val(e, 62, 7);
          const key = str(e, 2);
          if (key && layers.size < 20_000) layers.set(key.toUpperCase(), { name: plain(key), color: rgb(e) ?? aci(Math.abs(c)), on: c >= 0 && !(val(e, 70) & 1), count: 0, i: layers.size });
        } else if (e.type === 'LTYPE') dashes.set(str(e, 2).toUpperCase(), e.g.filter((p) => p[0] === 49).map((p) => parseFloat(p[1])).filter(Number.isFinite).slice(0, 24));
      } else if (name === 'BLOCKS') {
        if (e.type === 'BLOCK') blocks.set(str(e, 2).toUpperCase(), (block = { x: val(e, 10), y: val(e, 20), ents: [] }));
        else if (e.type === 'ENDBLK') block = null;
        else block?.ents.push(e);
      } else if (name === 'ENTITIES') drawn.push(e);
    }
  }

  // ---- turn entities into lines
  const runs = new Map<string, { layer: number; color: string; dash: number[]; fill: 0 | 1 | 2; pts: number[]; ends: number[] }>();
  const labels: Label[] = [];
  const kinds = new Map<string, number>(), skipped = new Map<string, number>();
  const lt = parseFloat(header.get('$LTSCALE')?.[0]?.[1] ?? '1') || 1;
  let total = 0, inserts = 0, cut = false;
  let min: [number, number] = [Infinity, Infinity], max: [number, number] = [-Infinity, -Infinity];
  let origin: [number, number] | null = null;
  const layerOf = (name: string) => {
    const k = name.toUpperCase();
    let l = layers.get(k);
    if (!l) layers.set(k, (l = { name: plain(name) || '0', color: '', on: true, count: 0, i: layers.size }));
    return l;
  };
  interface Look { layer: string; color: string; dash: number[] }
  const draw = (e: Ent, m: M, from: Look | null, depth: number): void => {
    if (cut) return;
    const own = str(e, 8) || '0';
    const layer = from && own === '0' ? from.layer : own;
    const l = layerOf(layer);
    const c = val(e, 62, 256);
    const color = rgb(e) ?? (c === 256 ? l.color : c === 0 ? from?.color ?? '' : aci(Math.abs(c)));
    const type = str(e, 6).toUpperCase();
    const dash = type === 'BYBLOCK' ? from?.dash ?? [] : (dashes.get(type) ?? []).map((d) => Math.abs(d) * lt * (val(e, 48, 1) || 1) * Math.hypot(m[0], m[1]));
    if (depth === 0) { l.count++; kinds.set(e.type, (kinds.get(e.type) ?? 0) + 1); }
    const put = (p: number[], fill: 0 | 1 | 2 = 0, k: M = m) => {
      if (p.length < 4 || cut) return;
      total += p.length / 2;
      if (total > LIMIT_POINTS) { cut = true; return; }
      const key = `${l.i}|${color}|${fill}|${dash.map((d) => d.toFixed(3)).join()}`;
      let r = runs.get(key);
      if (!r || r.pts.length > 12_000) {
        if (r) runs.set(`${key}|${runs.size}`, r);
        runs.set(key, (r = { layer: l.i, color, dash, fill, pts: [], ends: [] }));
      }
      const start = r.pts.length;
      for (let q = 0; q < p.length; q += 2) {
        const x = k[0] * p[q]! + k[2] * p[q + 1]! + k[4], y = k[1] * p[q]! + k[3] * p[q + 1]! + k[5];
        if (!Number.isFinite(x) || !Number.isFinite(y) || Math.abs(x) > 1e15 || Math.abs(y) > 1e15) { r.pts.length = start; return; }
        origin ??= [x, y];
        if (x < min[0]) min[0] = x; if (y < min[1]) min[1] = y; if (x > max[0]) max[0] = x; if (y > max[1]) max[1] = y;
        r.pts.push(x - origin[0], y - origin[1]);
      }
      r.ends.push(r.pts.length / 2);
    };
    const text = (lines: string[], x: number, y: number, h: number, rot: number, ax: Label['ax'], ay: Label['ay'], width: number, wrap: number, k: M) => {
      if (!lines.some((s) => s.trim()) || !(h > 0) || labels.length > 300_000) return;
      const t = mul(k, [Math.cos(rot), Math.sin(rot), -Math.sin(rot), Math.cos(rot), x, y]);
      if (!t.every(Number.isFinite)) return;
      origin ??= [t[4], t[5]];
      const long = Math.max(...lines.map((s) => s.length)) * h * 0.7;
      const w = wrap > 0 ? Math.min(wrap, long) : long;
      for (const [px, py] of [[-ax * w, 0], [(1 - ax) * w, h]] as const) { const X = t[0] * px + t[2] * py + t[4], Y = t[1] * px + t[3] * py + t[5]; min = [Math.min(min[0], X), Math.min(min[1], Y)]; max = [Math.max(max[0], X), Math.max(max[1], Y)]; }
      t[4] -= origin[0]; t[5] -= origin[1];
      labels.push({ layer: l.i, color, m: t, lines: lines.slice(0, 500), height: h, ax, ay, width, wrap });
    };
    const flip = has(e, 230) && val(e, 230, 1) < 0;
    const o = flip ? mul(m, FLIP) : m;
    const D = Math.PI / 180;
    const insert = (name: string, k: M) => {
      const bl = blocks.get(name.toUpperCase());
      if (!bl || depth >= 16) return;
      if (++inserts > LIMIT_INSERTS) { cut = true; return; }
      const t = mul(k, [1, 0, 0, 1, -bl.x, -bl.y]);
      for (const x of bl.ents) if (x.type !== 'ATTDEF') draw(x, t, { layer, color, dash }, depth + 1);
    };
    switch (e.type) {
      case 'LINE': put([val(e, 10), val(e, 20), val(e, 11), val(e, 21)]); break;
      case 'LWPOLYLINE': {
        const p: { x: number; y: number; b: number }[] = [];
        for (const [code, v] of e.g) { const n = parseFloat(v); if (code === 10) p.push({ x: n, y: 0, b: 0 }); else if (p.length && code === 20) p.at(-1)!.y = n; else if (p.length && code === 42) p.at(-1)!.b = n; }
        put(chain(p, (val(e, 70) & 1) === 1), 0, o);
        break;
      }
      case 'POLYLINE': {
        const f = val(e, 70);
        const v = e.kids ?? [];
        const at = (x: Ent) => ({ x: val(x, 10), y: val(x, 20), b: val(x, 42) });
        if (f & 64) {
          const spots = v.filter((x) => val(x, 70) & 64).map(at);
          for (const x of v) if (!(val(x, 70) & 64)) { const q = [71, 72, 73, 74].map((k) => Math.abs(val(x, k))).filter((n) => n > 0 && n <= spots.length).map((n) => spots[n - 1]!); if (q.length > 1) put(chain(q.map((z) => ({ ...z, b: 0 })), true)); }
        } else if (f & 16) {
          const mm = val(e, 71), nn = val(e, 72), p = v.map(at);
          if (mm > 0 && nn > 0 && mm * nn <= p.length) { for (let a = 0; a < mm; a++) put(chain(p.slice(a * nn, (a + 1) * nn), (f & 32) > 0)); for (let a = 0; a < nn; a++) put(chain(Array.from({ length: mm }, (_, r) => p[r * nn + a]!), (f & 1) > 0)); }
        } else put(chain(v.filter((x) => !(val(x, 70) & 16)).map(at), (f & 1) === 1), 0, f & 8 ? m : o);
        break;
      }
      case 'CIRCLE': case 'ARC': {
        const r = val(e, 40), a = e.type === 'ARC' ? val(e, 50) * D : 0;
        const z = e.type === 'ARC' ? val(e, 51) * D : 2 * Math.PI;
        const p: number[] = [];
        arc(val(e, 10), val(e, 20), r, r, 0, a, turnEnd(a, z), p);
        put(p, 0, o);
        break;
      }
      case 'ELLIPSE': {
        const x = val(e, 11), y = val(e, 21), r = Math.hypot(x, y), k = val(e, 40, 1) * (flip ? -1 : 1), a = val(e, 41);
        const z = val(e, 42, 2 * Math.PI);
        const p: number[] = [];
        arc(val(e, 10), val(e, 20), r, r * k, Math.atan2(y, x), a, turnEnd(a, z), p);
        put(p);
        break;
      }
      case 'SPLINE': {
        const ctrl = points(e, 10, 20);
        const w = e.g.filter((p) => p[0] === 41).map((p) => parseFloat(p[1]));
        put(ctrl.length ? spline(val(e, 71, 3), e.g.filter((p) => p[0] === 40).map((p) => parseFloat(p[1])), ctrl, w) : points(e, 11, 21));
        break;
      }
      case 'TEXT': case 'ATTRIB': case 'ATTDEF': {
        if (e.type !== 'TEXT' && val(e, 70) & 1) break; // hidden attribute
        const hx = val(e, 72), vy = e.type === 'TEXT' ? val(e, 73) : val(e, 74);
        const second = (hx || vy) && has(e, 11);
        const fit = hx === 3 || hx === 5;
        const x = second && !fit ? val(e, 11) : val(e, 10), y = second && !fit ? val(e, 21) : val(e, 20);
        const ax = fit ? 0 : hx === 1 || hx === 4 ? 0.5 : hx === 2 ? 1 : 0;
        text([plain(str(e, e.type === 'ATTDEF' ? 2 : 1))], x, y, val(e, 40, 1), val(e, 50) * D, ax, hx === 4 ? 0.5 : vy === 3 ? 1 : vy === 2 ? 0.5 : 0, val(e, 41, 1) || 1, 0, o);
        break;
      }
      case 'MTEXT': {
        const s = e.g.filter((p) => p[0] === 3 || p[0] === 1).map((p) => p[1]).join('');
        const at = Math.min(9, Math.max(1, val(e, 71, 1))) - 1;
        const rot = has(e, 11) ? Math.atan2(val(e, 21), val(e, 11)) : val(e, 50) * D;
        text(mtext(s), val(e, 10), val(e, 20), val(e, 40, 1), rot, ([0, 0.5, 1] as const)[at % 3]!, ([1, 0.5, 2] as const)[Math.floor(at / 3)]!, 1, val(e, 41), m);
        break;
      }
      case 'INSERT': {
        const cols = Math.min(1000, Math.max(1, val(e, 70, 1))), rows = Math.min(1000, Math.max(1, val(e, 71, 1)));
        const r = val(e, 50) * D;
        const base = mul(o, [Math.cos(r), Math.sin(r), -Math.sin(r), Math.cos(r), val(e, 10), val(e, 20)]);
        for (let a = 0; a < rows && !cut; a++) for (let q = 0; q < cols && !cut; q++) insert(str(e, 2), mul(base, [val(e, 41, 1) || 1, 0, 0, val(e, 42, 1) || 1, q * val(e, 44), a * val(e, 45)]));
        for (const k of e.kids ?? []) if (k.type === 'ATTRIB') draw(k, m, { layer, color, dash }, depth + 1);
        break;
      }
      case 'DIMENSION': case 'ACAD_TABLE': case 'ARC_DIMENSION': insert(str(e, 2), m); break;
      case 'SOLID': case 'TRACE': {
        const q = [10, 11, 13, 12].filter((k) => has(e, k)).map((k) => ({ x: val(e, k), y: val(e, k + 10), b: 0 }));
        put(chain(q, true), 1, o);
        break;
      }
      case '3DFACE': put(chain([10, 11, 12, 13].filter((k) => has(e, k)).map((k) => ({ x: val(e, k), y: val(e, k + 10), b: 0 })), true)); break;
      case 'LEADER': case 'POINT': {
        const p = points(e, 10, 20);
        if (e.type === 'LEADER') put(p); else if (p.length) put([p[0]!, p[1]!, p[0]!, p[1]!]);
        break;
      }
      case 'MLINE': put(chain(pairUp(points(e, 11, 21)), (val(e, 71) & 2) > 0)); break;
      case 'HATCH': for (const p of hatch(e)) put(p, val(e, 70) ? 1 : 2, o); break;
      case 'VIEWPORT': case 'SEQEND': case 'WIPEOUT': break;
      default: skipped.set(e.type, (skipped.get(e.type) ?? 0) + 1);
    }
  };
  const model = drawn.filter((e) => val(e, 67) !== 1);
  for (const e of model) draw(e, ONE, null, 0);
  const paper = !Number.isFinite(min[0]) && drawn.length > model.length;
  if (paper) for (const e of drawn) if (val(e, 67) === 1) draw(e, ONE, null, 0);
  if (!Number.isFinite(min[0])) throw sentence(skipped.size ? `This drawing only holds things that cannot be drawn here: ${[...skipped.keys()].slice(0, 5).join(', ')}.` : 'This drawing is empty. There is nothing in it to show.');
  return {
    runs: [...runs.values()].filter((r) => r.pts.length).map((r) => ({ ...r, pts: Float32Array.from(r.pts), ends: Uint32Array.from(r.ends) })), labels,
    layers: [...layers.values()], min, max, origin: origin ?? [0, 0],
    unit: parseInt(header.get('$INSUNITS')?.[0]?.[1] ?? '0') || 0, version: header.get('$ACADVER')?.[0]?.[1].trim() ?? '', savedBy: header.get('$LASTSAVEDBY')?.[0]?.[1].trim() ?? '',
    entities: drawn.length, blocks: [...blocks.keys()].filter((k) => !k.startsWith('*')).length, kinds, skipped, paper, cut,
  };
}
const pairUp = (p: number[]) => Array.from({ length: p.length / 2 }, (_, i) => ({ x: p[i * 2]!, y: p[i * 2 + 1]!, b: 0 }));
function rgb(e: Ent): string | null {
  return has(e, 420) ? `#${(val(e, 420) & 0xffffff).toString(16).padStart(6, '0')}` : null;
}

/** The boundary loops of a hatch. */
function hatch(e: Ent): number[][] {
  const g = e.g;
  const out: number[][] = [];
  let i = g.findIndex((p) => p[0] === 91);
  if (i < 0) return out;
  const loops = Math.min(20_000, parseInt(g[i]![1]) || 0);
  i++;
  const next = (c: number): number => { while (i < g.length && g[i]![0] !== c) { if (g[i]![0] === 75 || g[i]![0] === 98) return NaN; i++; } return i < g.length ? parseFloat(g[i++]![1]) : NaN; };
  const peek = (c: number) => g[i]?.[0] === c;
  for (let l = 0; l < loops; l++) {
    const flag = next(92);
    if (Number.isNaN(flag)) break;
    if (flag & 2) {
      next(72);
      const closed = next(73), n = Math.min(next(93), g.length);
      const p: { x: number; y: number; b: number }[] = [];
      for (let k = 0; k < n; k++) { const x = next(10), y = next(20); p.push({ x, y, b: peek(42) ? next(42) : 0 }); }
      out.push(chain(p, closed !== 0));
      continue;
    }
    const n = Math.min(next(93), g.length);
    const loop: number[] = [];
    for (let k = 0; k < n; k++) {
      const type = next(72);
      if (type === 1) { const a = next(10), b = next(20), c = next(11), d = next(21); loop.push(a, b, c, d); }
      else if (type === 2 || type === 3) {
        const x = next(10), y = next(20);
        const mx = type === 3 ? next(11) : 0, my = type === 3 ? next(21) : 0;
        const r = next(40);
        let a = (next(50) * Math.PI) / 180, z = (next(51) * Math.PI) / 180;
        if (next(73) === 0) { a = -a; z = -z; }
        if (Number.isNaN(a + z)) break;
        if (type === 2) arc(x, y, r, r, 0, a, z, loop); else arc(x, y, Math.hypot(mx, my), Math.hypot(mx, my) * r, Math.atan2(my, mx), a, z, loop);
      } else if (type === 4) {
        const deg = next(94), rational = next(73);
        next(74);
        const nk = Math.min(next(95), g.length), nc = Math.min(next(96), g.length);
        const knots: number[] = [], ctrl: number[] = [], w: number[] = [];
        for (let q = 0; q < nk; q++) knots.push(next(40));
        for (let q = 0; q < nc; q++) { ctrl.push(next(10), next(20)); if (rational && peek(42)) w.push(next(42)); }
        for (const q of spline(deg, knots, ctrl, w)) loop.push(q);
      } else break;
    }
    if (loop.length > 2) { loop.push(loop[0]!, loop[1]!); out.push(loop); }
  }
  return out;
}
