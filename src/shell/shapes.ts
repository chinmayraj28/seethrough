// Solids for the belt, as flat lists of triangle corners. Every solid is
// closed, because the renderer measures how much material a ray passes through.

export type Tri = number[];
type P2 = [number, number];
type P3 = [number, number, number];

/** Flips a solid if it was built inside out. */
function outward(t: Tri): Tri {
  let v = 0;
  for (let i = 0; i < t.length; i += 9) {
    const [ax, ay, az, bx, by, bz, cx, cy, cz] = t.slice(i, i + 9) as [number, number, number, number, number, number, number, number, number];
    v += ax * (by * cz - bz * cy) + ay * (bz * cx - bx * cz) + az * (bx * cy - by * cx);
  }
  if (v < 0) for (let i = 0; i < t.length; i += 9) for (let k = 0; k < 3; k++) { const s = t[i + 3 + k]!; t[i + 3 + k] = t[i + 6 + k]!; t[i + 6 + k] = s; }
  return t;
}
const quad = (t: Tri, a: P3, b: P3, c: P3, d: P3) => t.push(...a, ...b, ...c, ...a, ...c, ...d);

export const circle = (r: number, n = 40, x = 0, y = 0): P2[] => Array.from({ length: n }, (_, i) => [x + r * Math.cos((i / n) * Math.PI * 2), y + r * Math.sin((i / n) * Math.PI * 2)]);
export const rect = (w: number, h: number, r = 0, x = 0, y = 0): P2[] => {
  if (!r) return [[x - w / 2, y - h / 2], [x + w / 2, y - h / 2], [x + w / 2, y + h / 2], [x - w / 2, y + h / 2]];
  const out: P2[] = [];
  ([[1, -1, -0.5], [1, 1, 0], [-1, 1, 0.5], [-1, -1, 1]] as const).forEach(([sx, sy, a]) => {
    for (let i = 0; i <= 6; i++) { const q = (a + i / 12) * Math.PI; out.push([x + sx * (w / 2 - r) + r * Math.cos(q), y + sy * (h / 2 - r) + r * Math.sin(q)]); }
  });
  return out;
};

const area = (c: P2[]) => c.reduce((s, p, i) => { const q = c[(i + 1) % c.length]!; return s + p[0] * q[1] - q[0] * p[1]; }, 0);

/**
 * Pushes outlines along z. The first outline is the body, the rest are holes.
 * Caps are plain fans: where a fan overlaps itself the front and back
 * contributions cancel, so any outline works without triangulating it.
 */
export function extrude(outlines: P2[][], depth: number): Tri {
  const t: Tri = [];
  const f = depth / 2;
  outlines.forEach((raw, k) => {
    const c = (area(raw) > 0) === (k === 0) ? raw : [...raw].reverse();
    const o = c[0]!;
    for (let i = 0; i < c.length; i++) {
      const a = c[i]!, b = c[(i + 1) % c.length]!;
      t.push(o[0], o[1], f, a[0], a[1], f, b[0], b[1], f);
      t.push(o[0], o[1], -f, b[0], b[1], -f, a[0], a[1], -f);
      quad(t, [a[0], a[1], -f], [b[0], b[1], -f], [b[0], b[1], f], [a[0], a[1], f]);
    }
  });
  return t;
}
export const box = (w: number, h: number, d: number, r = 0) => extrude([rect(w, h, r)], d);

/** Runs a smooth curve through the given points. */
export function curve<T extends number[]>(p: T[], steps = 24): T[] {
  return Array.from({ length: steps + 1 }, (_, i) => {
    const u = (i / steps) * (p.length - 1), k = Math.min(p.length - 2, Math.floor(u)), f = u - k;
    const a = p[Math.max(0, k - 1)]!, b = p[k]!, c = p[k + 1]!, d = p[Math.min(p.length - 1, k + 2)]!;
    return b.map((_, q) => 0.5 * (2 * b[q]! + (c[q]! - a[q]!) * f + (2 * a[q]! - 5 * b[q]! + 4 * c[q]! - d[q]!) * f * f + (3 * b[q]! - a[q]! - 3 * c[q]! + d[q]!) * f ** 3)) as T;
  });
}

/** Spins an outline of [radius, height] around the y axis. */
export function lathe(profile: P2[], loop = false, n = 48): Tri {
  const t: Tri = [];
  const pts = loop ? [...profile, profile[0]!] : [[0, profile[0]![1]] as P2, ...profile, [0, profile.at(-1)![1]] as P2];
  const at = (p: P2, a: number): P3 => [p[0] * Math.cos(a), p[1], p[0] * Math.sin(a)];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2, b = ((i + 1) / n) * Math.PI * 2;
    for (let j = 0; j + 1 < pts.length; j++) quad(t, at(pts[j]!, a), at(pts[j]!, b), at(pts[j + 1]!, b), at(pts[j + 1]!, a));
  }
  return outward(t);
}
/** A cylinder whose round face looks at the viewer. */
export const disc = (r: number, d: number, hole = 0) => extrude(hole ? [circle(r), circle(hole)] : [circle(r)], d);
export const ball = (r: number, squash = 1): Tri => lathe(Array.from({ length: 17 }, (_, i) => { const a = (i / 16 - 0.5) * Math.PI; return [r * Math.cos(a), r * squash * Math.sin(a)] as P2; }));
export const ring = (r: number, thick: number): Tri => turn(lathe(circle(thick, 14, r, 0), true), Math.PI / 2);

/** A pipe along a path. The radius may change on the way. */
export function tube(path: P3[], radius: number | ((t: number) => number), loop = false, n = 12): Tri {
  const t: Tri = [];
  const rings: P3[][] = [];
  let up: P3 = [0.31, 0.11, 0.94];
  const m = path.length;
  for (let i = 0; i < m; i++) {
    const a = path[loop ? (i - 1 + m) % m : Math.max(0, i - 1)]!, b = path[loop ? (i + 1) % m : Math.min(m - 1, i + 1)]!;
    const d = norm([b[0] - a[0], b[1] - a[1], b[2] - a[2]]);
    const s = norm(cross(d, up));
    up = cross(s, d);
    const r = typeof radius === 'number' ? radius : radius(i / (m - 1));
    rings.push(Array.from({ length: n }, (_, k) => {
      const q = (k / n) * Math.PI * 2, c = Math.cos(q) * r, e = Math.sin(q) * r;
      return [path[i]![0] + s[0] * c + up[0] * e, path[i]![1] + s[1] * c + up[1] * e, path[i]![2] + s[2] * c + up[2] * e] as P3;
    }));
  }
  const link = (a: P3[], b: P3[]) => { for (let k = 0; k < n; k++) quad(t, a[k]!, a[(k + 1) % n]!, b[(k + 1) % n]!, b[k]!); };
  for (let i = 0; i + 1 < m; i++) link(rings[i]!, rings[i + 1]!);
  if (loop) link(rings[m - 1]!, rings[0]!);
  else {
    const a = rings[0]!, b = rings[m - 1]!;
    for (let k = 1; k + 1 < n; k++) { t.push(...a[0]!, ...a[k + 1]!, ...a[k]!); t.push(...b[0]!, ...b[k]!, ...b[k + 1]!); }
  }
  return outward(t);
}
const cross = (a: P3, b: P3): P3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a: P3): P3 => { const l = Math.hypot(...a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };

export const spring = (r: number, len: number, turns: number, wire: number): Tri =>
  tube(Array.from({ length: turns * 14 }, (_, i) => { const u = i / (turns * 14 - 1), a = u * turns * Math.PI * 2; return [(u - 0.5) * len, r * Math.cos(a), r * Math.sin(a)] as P3; }), wire, false, 6);

export const move = (t: Tri, x: number, y = 0, z = 0): Tri => t.map((v, i) => v + (i % 3 === 0 ? x : i % 3 === 1 ? y : z));
const spin = (t: Tri, a: number, i: number, j: number): Tri => {
  const o = [...t], c = Math.cos(a), s = Math.sin(a);
  for (let k = 0; k < t.length; k += 3) { o[k + i] = t[k + i]! * c - t[k + j]! * s; o[k + j] = t[k + i]! * s + t[k + j]! * c; }
  return o;
};
/** Turns around x, y and z. */
export const turn = (t: Tri, x = 0, y = 0, z = 0): Tri => spin(spin(spin(t, x, 1, 2), y, 2, 0), z, 0, 1);

export const gear = (r: number, teeth: number, tooth: number): P2[] => Array.from({ length: teeth * 4 }, (_, i) => {
  const a = ((i + 0.5) / (teeth * 4)) * Math.PI * 2, q = r + (i % 4 < 2 ? tooth : 0);
  return [q * Math.cos(a), q * Math.sin(a)] as P2;
});
