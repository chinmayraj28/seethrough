export interface Shape {
  id?: string; type: string; x: number; y: number; width: number; height: number; angle?: number; strokeColor?: string; backgroundColor?: string; fillStyle?: string; strokeWidth?: number; strokeStyle?: string;
  roughness?: number; opacity?: number; seed?: number; points?: [number, number][]; roundness?: { type: number } | null; strokeSharpness?: string; isDeleted?: boolean; text?: string; fontSize?: number; fontFamily?: number;
  textAlign?: string; verticalAlign?: string; lineHeight?: number; fileId?: string; startArrowhead?: string | null; endArrowhead?: string | null; link?: string | null; name?: string | null; containerId?: string | null; simulatePressure?: boolean; pressures?: number[]; scale?: [number, number]; elbowed?: boolean;
}
export type Pt = [number, number];

export const num = (v: unknown, or = 0) => (typeof v === 'number' && Number.isFinite(v) && Math.abs(v) < 1e7 ? v : or);
/** Colours go into attributes, so only things that look like colours get through. */
export const paint = (v: unknown, or: string) => (typeof v === 'string' && /^(#[0-9a-f]{3,8}|[a-z]{3,24}|(rgb|hsl)a?\([\d\s.,%/]+\))$/i.test(v.trim()) ? v.trim() : or);

/** Repeatable noise, so a drawing looks the same each time it is opened. */
export function dice(seed: number) {
  let s = (seed | 0) || 1;
  return () => { s = Math.imul(48271, s) & 0x7fffffff; return s / 0x7fffffff; };
}

const f = (n: number) => String(Math.round(n * 100) / 100);

/** A smooth path through points, or straight pieces. */
export function path(p: Pt[], smooth: boolean, closed = false): string {
  if (!p.length) return '';
  let d = `M${f(p[0]![0])} ${f(p[0]![1])}`;
  if (!smooth || p.length < 3) for (const q of p.slice(1)) d += `L${f(q[0])} ${f(q[1])}`;
  else for (let i = 0; i < p.length - (closed ? 0 : 1); i++) {
    const at = (k: number) => (closed ? p[(k + p.length) % p.length]! : p[Math.max(0, Math.min(p.length - 1, k))]!);
    const a = at(i - 1), b = at(i), c = at(i + 1), e = at(i + 2);
    d += `C${f(b[0] + (c[0] - a[0]) / 6)} ${f(b[1] + (c[1] - a[1]) / 6)} ${f(c[0] - (e[0] - b[0]) / 6)} ${f(c[1] - (e[1] - b[1]) / 6)} ${f(c[0])} ${f(c[1])}`;
  }
  return closed ? `${d}Z` : d;
}

/** Two slightly different passes of the same outline, the way a pen goes over a line twice. */
export function wobble(p: Pt[], smooth: boolean, closed: boolean, rough: number, seed: number): string {
  if (rough <= 0) return path(p, smooth, closed);
  const r = dice(seed);
  let out = '';
  for (let pass = 0; pass < 2; pass++) {
    const amp = Math.min(3, rough) * (pass ? 1.1 : 0.7);
    const j = (q: Pt): Pt => [q[0] + (r() - 0.5) * 2 * amp, q[1] + (r() - 0.5) * 2 * amp];
    if (smooth) { out += path(p.map(j), true, closed); continue; }
    for (let i = 0; i < p.length - (closed ? 0 : 1); i++) {
      const a = p[i]!, b = p[(i + 1) % p.length]!, len = Math.hypot(b[0] - a[0], b[1] - a[1]), bow = Math.min(len / 100, 2) * rough;
      const s = j(a), t = j(b), m: Pt = [(a[0] + b[0]) / 2 + (r() - 0.5) * 2 * bow, (a[1] + b[1]) / 2 + (r() - 0.5) * 2 * bow];
      out += `M${f(s[0])} ${f(s[1])}Q${f(m[0])} ${f(m[1])} ${f(t[0])} ${f(t[1])}`;
    }
  }
  return out;
}

export function rounded(w: number, h: number, r: number): string {
  r = Math.min(r, w / 2, h / 2);
  return `M${f(r)} 0H${f(w - r)}Q${f(w)} 0 ${f(w)} ${f(r)}V${f(h - r)}Q${f(w)} ${f(h)} ${f(w - r)} ${f(h)}H${f(r)}Q0 ${f(h)} 0 ${f(h - r)}V${f(r)}Q0 0 ${f(r)} 0Z`;
}

export function ring(w: number, h: number, n = 24): Pt[] {
  return Array.from({ length: n }, (_, i) => [w / 2 + (Math.cos((i / n) * 2 * Math.PI) * w) / 2, h / 2 + (Math.sin((i / n) * 2 * Math.PI) * h) / 2]);
}

/** The outline of a pen stroke. Width follows the stored pressure, or speed when there is none. */
export function stroke(p: Pt[], width: number, press?: number[]): string {
  if (p.length < 2) { const [x, y] = p[0] ?? [0, 0]; const r = width / 2; return `M${f(x - r)} ${f(y)}a${f(r)} ${f(r)} 0 1 0 ${f(2 * r)} 0a${f(r)} ${f(r)} 0 1 0 ${f(-2 * r)} 0`; }
  const left: Pt[] = [], right: Pt[] = [];
  let pr = 0.5;
  for (let i = 0; i < p.length; i++) {
    const a = p[Math.max(0, i - 1)]!, b = p[Math.min(p.length - 1, i + 1)]!, dx = b[0] - a[0], dy = b[1] - a[1], len = Math.hypot(dx, dy) || 1;
    const want = press?.length === p.length ? num(press[i], 0.5) : Math.max(0.25, 1 - len / 2 / (width * 2.2));
    pr += (want - pr) * 0.35;
    const ends = Math.min(1, (Math.min(i, p.length - 1 - i) + 1) / 3), r = (width / 2) * (0.4 + pr * 0.9) * ends;
    left.push([p[i]![0] - (dy / len) * r, p[i]![1] + (dx / len) * r]);
    right.push([p[i]![0] + (dy / len) * r, p[i]![1] - (dx / len) * r]);
  }
  return path([...left, ...right.reverse()], true, true);
}

/** Corner points of a shape after rotation, for finding the drawing's edges. */
export function bounds(all: Shape[]): [number, number, number, number] {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const e of all) {
    let bx0 = 0, by0 = 0, bx1 = num(e.width), by1 = num(e.height);
    if (Array.isArray(e.points) && e.points.length) { const X = e.points.map((p) => num(p?.[0])), Y = e.points.map((p) => num(p?.[1])); bx0 = X.reduce((a, b) => Math.min(a, b)); bx1 = X.reduce((a, b) => Math.max(a, b)); by0 = Y.reduce((a, b) => Math.min(a, b)); by1 = Y.reduce((a, b) => Math.max(a, b)); }
    const cx = (bx0 + bx1) / 2, cy = (by0 + by1) / 2, s = Math.sin(num(e.angle)), c = Math.cos(num(e.angle)), pad = num(e.strokeWidth, 1) * 2;
    for (const [x, y] of [[bx0, by0], [bx1, by0], [bx0, by1], [bx1, by1]] as Pt[]) {
      const X = num(e.x) + cx + (x - cx) * c - (y - cy) * s, Y = num(e.y) + cy + (x - cx) * s + (y - cy) * c;
      x0 = Math.min(x0, X - pad); x1 = Math.max(x1, X + pad); y0 = Math.min(y0, Y - pad); y1 = Math.max(y1, Y + pad);
    }
  }
  return Number.isFinite(x0) ? [x0, y0, x1, y1] : [0, 0, 1, 1];
}
