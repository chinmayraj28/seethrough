// Reads printer and router paths into line segments, layer by layer.

export interface GcodePath {
  /** Six numbers a segment. */
  extrude: Float32Array;
  travel: Float32Array;
  /** For every layer: its height and where its segments end in each list. */
  layers: { z: number; extrude: number; travel: number }[];
  /** Total lengths in mm. */
  extrudeLength: number;
  travelLength: number;
  /** Filament pushed, mm. */
  filament: number;
  /** Seconds from distance and feed rate alone, without acceleration. */
  seconds: number;
  /** True when nothing extrudes, as in a milling program: cutting moves are in `extrude`. */
  milling: boolean;
  moves: number;
  /** True when the path was too long and the end is missing. */
  cut: boolean;
  facts: [string, string][];
  min: [number, number, number];
  max: [number, number, number];
}

class Floats {
  a = new Float32Array(1 << 14);
  n = 0;
  seg(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number) {
    if (this.n + 6 > this.a.length) { const b = new Float32Array(this.a.length * 2); b.set(this.a); this.a = b; }
    const { a, n } = this;
    a[n] = x0; a[n + 1] = y0; a[n + 2] = z0; a[n + 3] = x1; a[n + 4] = y1; a[n + 5] = z1;
    this.n = n + 6;
  }
}

const MAX = 6_000_000; // segments

export async function parseGcode(text: string, rest?: () => Promise<void>, stop?: () => boolean): Promise<GcodePath> {
  const ex = new Floats();
  const tr = new Floats();
  const layers: GcodePath['layers'] = [];
  let x = 0, y = 0, z = 0, e = 0, feed = 1500;
  let abs = true, absE = true, scale = 1;
  let mode = -1; // last G0 to G3, which milling programs leave out on later lines
  let extrudeLength = 0, travelLength = 0, filament = 0, seconds = 0, moves = 0;
  let layerZ = NaN;
  let named = false;
  let cut = false;
  const min: [number, number, number] = [Infinity, Infinity, Infinity];
  const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  const milling = !/^\s*(?:N\d+\s*)?G[0-3]\b[^;\n]*E-?[\d.]/im.test(text.slice(0, 4_000_000));
  const word: Record<string, number | undefined> = {};
  const close = () => { const l = layers.at(-1); if (l) { l.extrude = ex.n / 6; l.travel = tr.n / 6; } };
  const open = (h: number) => {
    close();
    if (layers.length < 100_000) layers.push({ z: h, extrude: ex.n / 6, travel: tr.n / 6 });
  };
  const line = (nx: number, ny: number, nz: number, work: boolean) => {
    const d = Math.hypot(nx - x, ny - y, nz - z);
    if (d === 0) return;
    if ((ex.n + tr.n) / 6 >= MAX) { cut = true; return; }
    if (work) {
      if (!named && !milling && nz !== layerZ) { layerZ = nz; open(nz); }
      else if (named && Number.isNaN(layers.at(-1)!.z)) layers.at(-1)!.z = nz;
      ex.seg(x, y, z, nx, ny, nz);
      extrudeLength += d;
      min[0] = Math.min(min[0], x, nx); min[1] = Math.min(min[1], y, ny); min[2] = Math.min(min[2], z, nz);
      max[0] = Math.max(max[0], x, nx); max[1] = Math.max(max[1], y, ny); max[2] = Math.max(max[2], z, nz);
    } else {
      tr.seg(x, y, z, nx, ny, nz);
      travelLength += d;
    }
    seconds += d / (Math.max(feed, 1) / 60);
  };

  let at = 0;
  let n = 0;
  while (at < text.length && !cut) {
    let end = text.indexOf('\n', at);
    if (end < 0) end = text.length;
    const raw = text.slice(at, Math.min(end, at + 2000));
    at = end + 1;
    if ((++n & 0x3ffff) === 0 && rest) { await rest(); if (stop?.()) break; }
    const semi = raw.indexOf(';');
    if (semi >= 0) {
      const c = raw.slice(semi + 1).trim();
      if (/^LAYER:\s*-?\d+/i.test(c) || /^(LAYER_CHANGE|CHANGE_LAYER)\b/i.test(c)) {
        if (!layers.length) named = true;
        if (named) open(NaN);
      } else if (named && /^Z:\s*[\d.]+/i.test(c)) layers.at(-1)!.z = parseFloat(c.slice(2));
    }
    const code = (semi >= 0 ? raw.slice(0, semi) : raw).replace(/\([^)]*\)/g, '').toUpperCase();
    if (!code.trim()) continue;
    let g = -1, m = -1;
    for (const k in word) word[k] = undefined;
    const re = /([A-Z])\s*([-+]?(?:\d+\.?\d*|\.\d+))/g;
    let w: RegExpExecArray | null;
    let odd = false;
    while ((w = re.exec(code))) {
      const v = parseFloat(w[2]!);
      if (w[1] === 'G') {
        if (v === 0 || v === 1 || v === 2 || v === 3) g = mode = v;
        else if (v === 90) abs = absE = true;
        else if (v === 91) abs = absE = false;
        else if (v === 20) scale = 25.4;
        else if (v === 21) scale = 1;
        else if (v === 92 || v === 28 || v === 4 || v === 10 || v === 53) { g = v; odd = true; }
      } else if (w[1] === 'M') m = v;
      else word[w[1]!] = v;
    }
    if (m === 82) absE = true;
    else if (m === 83) absE = false;
    if (g === 92) {
      if (word.X !== undefined) x = word.X * scale;
      if (word.Y !== undefined) y = word.Y * scale;
      if (word.Z !== undefined) z = word.Z * scale;
      if (word.E !== undefined) e = word.E * scale;
      continue;
    }
    if (g === 28 || /\bG28\b/.test(code)) {
      const axes = code.replace(/G28/, '');
      const all = !/[XYZ]/.test(axes);
      if (all || axes.includes('X')) x = 0;
      if (all || axes.includes('Y')) y = 0;
      if (all || axes.includes('Z')) z = 0;
      continue;
    }
    if (odd) continue;
    if (g < 0) { if (!milling || mode < 0 || m >= 0) continue; g = mode; }
    if (word.F !== undefined) feed = word.F * scale;
    const nx = word.X === undefined ? x : abs ? word.X * scale : x + word.X * scale;
    const ny = word.Y === undefined ? y : abs ? word.Y * scale : y + word.Y * scale;
    const nz = word.Z === undefined ? z : abs ? word.Z * scale : z + word.Z * scale;
    let push = 0;
    if (word.E !== undefined) { const ne = absE ? word.E * scale : e + word.E * scale; push = ne - e; e = ne; }
    if (!Number.isFinite(nx + ny + nz)) continue;
    if (Number.isFinite(push)) filament += push; // retraction is negative and comes back later
    if (nx === x && ny === y && nz === z && g < 2) continue;
    moves++;
    const work = milling ? g >= 1 : push > 0;
    if (g >= 2 && (word.I !== undefined || word.J !== undefined || word.R !== undefined)) {
      let cx = x + (word.I ?? 0) * scale, cy = y + (word.J ?? 0) * scale;
      if (word.R !== undefined && word.I === undefined && word.J === undefined) {
        const r = word.R * scale, dx = nx - x, dy = ny - y, d = Math.hypot(dx, dy);
        const hgt = Math.sqrt(Math.max(0, r * r - (d * d) / 4)) * ((g === 2) === r > 0 ? -1 : 1);
        if (d > 0) { cx = (x + nx) / 2 - (dy / d) * hgt; cy = (y + ny) / 2 + (dx / d) * hgt; }
      }
      const r = Math.hypot(x - cx, y - cy);
      const a0 = Math.atan2(y - cy, x - cx);
      let sweep = Math.atan2(ny - cy, nx - cx) - a0;
      if (g === 2) { while (sweep >= -1e-9) sweep -= Math.PI * 2; } else while (sweep <= 1e-9) sweep += Math.PI * 2;
      const steps = Math.max(2, Math.ceil((Math.abs(sweep) / (Math.PI * 2)) * Math.min(180, 16 + r * 2)));
      const z0 = z;
      for (let s = 1; s <= steps; s++) {
        const a = a0 + (sweep * s) / steps;
        const px = s === steps ? nx : cx + r * Math.cos(a), py = s === steps ? ny : cy + r * Math.sin(a), pz = z0 + ((nz - z0) * s) / steps;
        line(px, py, pz, work);
        x = px; y = py; z = pz;
      }
    } else line(nx, ny, nz, work);
    x = nx; y = ny; z = nz;
  }
  if (!layers.length) layers.push({ z: Number.isFinite(max[2]) ? max[2] : 0, extrude: 0, travel: 0 });
  close();
  const kept = layers.filter((l, i) => l.extrude > (layers[i - 1]?.extrude ?? 0));
  const result = kept.length ? kept : [layers.at(-1)!];
  let zNow = 0;
  for (const l of result) { if (Number.isNaN(l.z)) l.z = zNow; zNow = l.z; }
  result.at(-1)!.travel = tr.n / 6;
  return { extrude: ex.a.slice(0, ex.n), travel: tr.a.slice(0, tr.n), layers: result, extrudeLength, travelLength, filament: Math.max(0, filament), seconds, milling, moves, cut, facts: commentFacts(text), min, max };
}

export function duration(s: number): string {
  s = Math.round(s);
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60);
  return h ? `${h} h ${m} min` : m ? `${m} min ${s % 60} s` : `${s} s`;
}

/** What the slicer wrote about the print, from the comments at both ends. */
export function commentFacts(text: string): [string, string][] {
  const s = text.length > 400_000 ? `${text.slice(0, 200_000)}\n${text.slice(-200_000)}` : text;
  const get = (re: RegExp, wrap: (v: string) => string = (v) => v) => { const v = re.exec(s)?.[1]?.trim(); return v ? wrap(v) : undefined; };
  const out: [string, string][] = [];
  const add = (k: string, ...v: (string | undefined)[]) => { const f = v.find(Boolean); if (f) out.push([k, f.slice(0, 120)]); };
  add('Print time', get(/^;TIME:(\d+(?:\.\d+)?)/m, (v) => duration(+v)), get(/^;\s*(?:estimated printing time(?: \(normal mode\))?|model printing time|total estimated time|Build time)\s*[=:]\s*([^;\r\n]+)/im));
  add('Filament', get(/^;\s*Filament used\s*:\s*([^\r\n]+)/im), get(/^;\s*(?:total )?filament used \[mm\]\s*=\s*([\d.]+)/im, (v) => `${(+v / 1000).toFixed(2)} m`));
  add('Filament weight', get(/^;\s*(?:total )?filament used \[g\]\s*=\s*([\d.]+)/im, (v) => `${v} g`));
  add('Material', get(/^;\s*filament_type\s*=\s*([^\r\n]+)/im));
  add('Layer height', get(/^;\s*layer[_ ]height\s*[=:]\s*([\d.]+)/im, (v) => `${v} mm`));
  add('Nozzle', get(/^;\s*nozzle_diameter\s*=\s*([\d.]+)/im, (v) => `${v} mm`));
  add('Nozzle temperature', get(/^\s*M10[49]\b[^;\n]*S([1-9]\d+)/m, (v) => `${v} °C`));
  add('Bed temperature', get(/^\s*M1[49]0\b[^;\n]*S([1-9]\d+)/m, (v) => `${v} °C`));
  add('Made with', get(/^;\s*generated (?:by|with)\s+([^\r\n]+?)(?:\s+on\s+[^\r\n]*)?$/im), get(/^;\s*Generated with\s+([^\r\n]+)/im));
  add('Printer', get(/^;\s*(?:printer_model|TARGET_MACHINE\.NAME)\s*[=:]\s*([^\r\n]+)/im));
  return out;
}
