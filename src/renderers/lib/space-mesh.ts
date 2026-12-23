// Plain geometry work on triangle soups: joining equal points, finding holes,
// volume, separate shells and smooth normals. No three.js in here.

export interface MeshFacts {
  triangles: number;
  /** Distinct points. */
  points: number;
  /** Edges that do not have a partner running the other way. 0 means closed. */
  openEdges: number;
  /** Signed. Negative when the faces point inwards. */
  volume: number;
  area: number;
  /** For every triangle, which separate shell it belongs to. */
  shell: Uint32Array;
  shells: { triangles: number; area: number; volume: number }[];
  /** For every corner, the number of its distinct point. */
  ids: Uint32Array;
}

const pow2 = (n: number) => { let p = 16; while (p < n) p *= 2; return p; };

/** Gives equal points the same number. `grain` > 0 rounds to that size first. */
export function weld(pos: ArrayLike<number>, grain = 0): { ids: Uint32Array; count: number } {
  const n = Math.floor(pos.length / 3);
  const ids = new Uint32Array(n);
  const cap = pow2(n * 2);
  const table = new Int32Array(cap).fill(-1);
  const at = new Float64Array(n * 3);
  const f = new Float64Array(3);
  const words = new Uint32Array(f.buffer);
  let count = 0;
  for (let i = 0; i < n; i++) {
    // Adding zero turns -0 into 0, so both hash the same. NaN would never match itself.
    for (let k = 0; k < 3; k++) { const v = pos[i * 3 + k]!; f[k] = v === v ? (grain > 0 ? Math.round(v / grain) : v) + 0 : 0; }
    let hash = 2166136261;
    for (let k = 0; k < 6; k++) { hash = Math.imul(hash ^ words[k]!, 16777619); hash ^= hash >>> 15; }
    let s = (hash >>> 0) & (cap - 1);
    for (;;) {
      const j = table[s]!;
      if (j < 0) {
        table[s] = count;
        at[count * 3] = f[0]!; at[count * 3 + 1] = f[1]!; at[count * 3 + 2] = f[2]!;
        ids[i] = count++;
        break;
      }
      if (at[j * 3] === f[0] && at[j * 3 + 1] === f[1] && at[j * 3 + 2] === f[2]) { ids[i] = j; break; }
      s = (s + 1) & (cap - 1);
    }
  }
  return { ids, count };
}

/** Counts edges whose two directions do not cancel out. */
export function openEdges(ids: ArrayLike<number>, points: number): number {
  const m = Math.floor(ids.length / 3) * 3;
  const cap = pow2(m * 2);
  const keys = new Float64Array(cap).fill(-1);
  const sum = new Int32Array(cap);
  for (let t = 0; t < m; t += 3) {
    const v = [ids[t]!, ids[t + 1]!, ids[t + 2]!];
    if (v[0] === v[1] || v[1] === v[2] || v[0] === v[2]) continue;
    for (let e = 0; e < 3; e++) {
      const a = v[e]!, b = v[(e + 1) % 3]!;
      const lo = Math.min(a, b), hi = Math.max(a, b);
      const key = lo * points + hi;
      let s = (Math.imul(lo, 73856093) ^ Math.imul(hi, 19349663)) >>> 0;
      s = (s ^ (s >>> 13)) & (cap - 1);
      while (keys[s] !== -1 && keys[s] !== key) s = (s + 1) & (cap - 1);
      keys[s] = key;
      sum[s]! += a < b ? 1 : -1;
    }
  }
  let open = 0;
  for (let i = 0; i < cap; i++) open += Math.abs(sum[i]!);
  return open;
}

/** Everything about a mesh given as three corners per triangle (nine numbers). */
export function study(pos: ArrayLike<number>): MeshFacts {
  const triangles = Math.floor(pos.length / 9);
  let { ids, count } = weld(pos);
  let open = openEdges(ids, count);
  if (open) {
    // Some exporters write the same point with tiny differences.
    let max = 0;
    for (let i = 0; i < pos.length; i++) { const a = Math.abs(pos[i]!); if (a > max) max = a; }
    if (max > 0 && Number.isFinite(max)) {
      const w = weld(pos, max * 2e-6);
      const o = openEdges(w.ids, w.count);
      if (o < open) { ids = w.ids; count = w.count; open = o; }
    }
  }
  // shells: points joined by triangles
  const up = new Uint32Array(count);
  for (let i = 0; i < count; i++) up[i] = i;
  const find = (x: number) => { while (up[x] !== x) { up[x] = up[up[x]!]!; x = up[x]!; } return x; };
  for (let t = 0; t < triangles; t++) {
    const a = find(ids[t * 3]!), b = find(ids[t * 3 + 1]!);
    if (a !== b) up[b] = a;
    const c = find(ids[t * 3 + 2]!), r = find(a);
    if (c !== r) up[c] = r;
  }
  const number = new Map<number, number>();
  const shell = new Uint32Array(triangles);
  const shells: MeshFacts['shells'] = [];
  const ox = pos[0] ?? 0, oy = pos[1] ?? 0, oz = pos[2] ?? 0;
  let volume = 0, area = 0;
  for (let t = 0; t < triangles; t++) {
    const r = find(ids[t * 3]!);
    let s = number.get(r);
    if (s === undefined) { s = shells.length; number.set(r, s); shells.push({ triangles: 0, area: 0, volume: 0 }); }
    shell[t] = s;
    const o = t * 9;
    const ax = pos[o]! - ox, ay = pos[o + 1]! - oy, az = pos[o + 2]! - oz;
    const bx = pos[o + 3]! - ox, by = pos[o + 4]! - oy, bz = pos[o + 5]! - oz;
    const cx = pos[o + 6]! - ox, cy = pos[o + 7]! - oy, cz = pos[o + 8]! - oz;
    const v = (ax * (by * cz - bz * cy) + ay * (bz * cx - bx * cz) + az * (bx * cy - by * cx)) / 6;
    const ux = bx - ax, uy = by - ay, uz = bz - az, wx = cx - ax, wy = cy - ay, wz = cz - az;
    const a = Math.hypot(uy * wz - uz * wy, uz * wx - ux * wz, ux * wy - uy * wx) / 2;
    const q = shells[s]!;
    q.triangles++;
    if (Number.isFinite(v)) { volume += v; q.volume += v; }
    if (Number.isFinite(a)) { area += a; q.area += a; }
  }
  return { triangles, points: count, openEdges: open, volume, area, shell, shells, ids };
}

/**
 * One normal per corner. Neighbouring faces are averaged unless the surface
 * bends by more than `crease` degrees, so curves are smooth and edges stay sharp.
 */
export function smoothNormals(pos: ArrayLike<number>, ids: ArrayLike<number>, points: number, crease = 38): Float32Array {
  const tris = Math.floor(pos.length / 9);
  const face = new Float32Array(tris * 3); // length is twice the area
  const unit = new Float32Array(tris * 3);
  for (let t = 0; t < tris; t++) {
    const o = t * 9, q = t * 3;
    const ux = pos[o + 3]! - pos[o]!, uy = pos[o + 4]! - pos[o + 1]!, uz = pos[o + 5]! - pos[o + 2]!;
    const wx = pos[o + 6]! - pos[o]!, wy = pos[o + 7]! - pos[o + 1]!, wz = pos[o + 8]! - pos[o + 2]!;
    const x = uy * wz - uz * wy, y = uz * wx - ux * wz, z = ux * wy - uy * wx;
    const l = Math.hypot(x, y, z);
    face[q] = x; face[q + 1] = y; face[q + 2] = z;
    if (l > 0) { unit[q] = x / l; unit[q + 1] = y / l; unit[q + 2] = z / l; }
  }
  // corners grouped by point
  const start = new Uint32Array(points + 1);
  for (let c = 0; c < tris * 3; c++) start[ids[c]! + 1]!++;
  for (let i = 0; i < points; i++) start[i + 1]! += start[i]!;
  const fill = start.slice();
  const corner = new Uint32Array(tris * 3);
  for (let c = 0; c < tris * 3; c++) corner[fill[ids[c]!]!++] = Math.floor(c / 3);
  const limit = Math.cos((crease * Math.PI) / 180);
  const out = new Float32Array(tris * 9);
  for (let c = 0; c < tris * 3; c++) {
    const t = Math.floor(c / 3) * 3;
    const ux = unit[t]!, uy = unit[t + 1]!, uz = unit[t + 2]!;
    const a = start[ids[c]!]!, z = start[ids[c]! + 1]!;
    // A point shared by thousands of faces is sampled, or this would take forever.
    const step = Math.max(1, Math.ceil((z - a) / 96));
    let x = 0, y = 0, w = 0;
    for (let k = a; k < z; k += step) {
      const f = corner[k]! * 3;
      if (unit[f]! * ux + unit[f + 1]! * uy + unit[f + 2]! * uz >= limit) { x += face[f]!; y += face[f + 1]!; w += face[f + 2]!; }
    }
    const l = Math.hypot(x, y, w);
    out[c * 3] = l > 0 ? x / l : ux;
    out[c * 3 + 1] = l > 0 ? y / l : uy;
    out[c * 3 + 2] = l > 0 ? w / l : uz;
  }
  return out;
}

export type Slot = 0 | 1 | 2;
/**
 * Spreads parts over the scanner's three materials: the largest is orange, the
 * next two are blue and green, and it goes round again. Tiny parts are metal.
 */
export function slots(areas: number[]): Slot[] {
  const total = areas.reduce((a, b) => a + b, 0) || 1;
  const order = areas.map((_, i) => i).sort((a, b) => areas[b]! - areas[a]!);
  const cycle: Slot[] = [0, 2, 1];
  const out: Slot[] = new Array(areas.length).fill(2);
  order.forEach((i, rank) => { out[i] = rank > 2 && areas[i]! < total * 0.004 ? 2 : cycle[rank % 3]!; });
  return out;
}

/** The scanner material nearest to a colour (0 to 1, sRGB), or null for greys. */
export function slotOf(r: number, g: number, b: number): Slot | null {
  const hi = Math.max(r, g, b), lo = Math.min(r, g, b);
  const d = hi - lo;
  if (d < 0.09 || d / hi < 0.14) return null;
  const hue = (hi === r ? ((g - b) / d + 6) % 6 : hi === g ? (b - r) / d + 2 : (r - g) / d + 4) * 60;
  return hue < 62 || hue >= 315 ? 0 : hue < 168 ? 1 : 2;
}

/** Looks for a folder on somebody's computer left behind in the file. */
export function homeFolder(b: Uint8Array): string | null {
  const cut = 1_500_000;
  const parts = b.length > cut * 2 ? [b.subarray(0, cut), b.subarray(b.length - cut)] : [b];
  for (const p of parts) {
    const s = new TextDecoder('latin1').decode(p);
    const m = /[A-Za-z]:(\\\\|\\|\/)(?:Users|Documents and Settings)\1[^\\/\0<>"|\r\n]{1,60}/.exec(s) ?? /\/(?:Users|home)\/[^\\/\0<>"|\r\n\s]{1,60}(?=\/)/.exec(s);
    if (m && !/(Public|Shared|Default)$/i.test(m[0])) return m[0].replace(/\\\\/g, '\\');
  }
  return null;
}
