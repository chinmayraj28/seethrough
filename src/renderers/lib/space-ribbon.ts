// Smooth ribbons through the backbone of proteins and nucleic acids.
import type { Mol } from './space-mol';

export interface Ribbon { position: Float32Array; normal: Float32Array; residue: Uint32Array; index: Uint32Array }
type V = [number, number, number];
const sub = (a: V, b: V): V => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: V, b: V): V => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a: V, b: V) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const unit = (a: V): V => { const l = Math.hypot(...a); return l > 1e-6 ? [a[0] / l, a[1] / l, a[2] / l] : [0, 0, 0]; };

/** Stretches of residues that follow each other without a gap. */
export function strands(m: Mol, pos: Float32Array): number[][] {
  const out: number[][] = [];
  let cur: number[] = [];
  const at = (i: number) => { const r = m.residues[i]!; return (r.kind === 'protein' ? r.ca : r.p) * 3; };
  m.residues.forEach((r, i) => {
    if (r.kind !== 'protein' && r.kind !== 'nucleic') return;
    const last = cur.at(-1);
    if (last !== undefined) {
      const q = m.residues[last]!, a = at(last), b = at(i);
      const d = Math.hypot(pos[a]! - pos[b]!, pos[a + 1]! - pos[b + 1]!, pos[a + 2]! - pos[b + 2]!);
      if (q.chain !== r.chain || q.kind !== r.kind || d > (r.kind === 'protein' ? 4.8 : 9)) { out.push(cur); cur = []; }
    }
    cur.push(i);
  });
  if (cur.length) out.push(cur);
  return out.filter((s) => s.length > 2);
}

export function ribbon(m: Mol, pos: Float32Array, show: (chain: number) => boolean): Ribbon {
  const list = strands(m, pos).filter((s) => show(m.residues[s[0]!]!.chain));
  const total = list.reduce((n, s) => n + s.length, 0);
  const steps = total > 20_000 ? 3 : total > 6000 ? 5 : 8;
  const ring = total > 20_000 ? 6 : total > 6000 ? 8 : 14;
  const P: number[] = [], N: number[] = [], R: number[] = [], I: number[] = [];
  const get = (i: number): V => [pos[i * 3]!, pos[i * 3 + 1]!, pos[i * 3 + 2]!];

  for (const s of list) {
    const res = s.map((i) => m.residues[i]!);
    const protein = res[0]!.kind === 'protein';
    const c = res.map((r) => get(protein ? r.ca : r.p));
    // The flat side of the ribbon follows the peptide plane.
    const side: V[] = [];
    let last: V = [0, 0, 0];
    for (let i = 0; i < c.length; i++) {
      const a = sub(c[Math.min(i + 1, c.length - 1)]!, c[Math.max(i - (i === c.length - 1 ? 1 : 0), 0)]!);
      let b: V = protein && res[i]!.o >= 0 && res[i]!.o !== res[i]!.ca ? sub(get(res[i]!.o), get(res[i]!.ca)) : !protein && res[i]!.sugar >= 0 ? sub(get(res[i]!.sugar), c[i]!) : sub(c[Math.max(i - 1, 0)]!, c[Math.min(i + 1, c.length - 1)]!);
      if (!protein || res[i]!.o < 0) b = cross(a, b);
      let d = unit(cross(cross(a, b), a));
      if (!d.some(Boolean)) d = last.some(Boolean) ? last : unit(cross(a, [0.3, 0.9, 0.2]));
      if (dot(d, last) < 0) d = [-d[0], -d[1], -d[2]];
      side.push(d);
      last = d;
    }
    const shape = (i: number): [number, number] => { const q = res[i]!.ss; return !protein ? [1.05, 0.32] : q === 'H' ? [1.35, 0.24] : q === 'E' ? [1.2, 0.24] : [0.3, 0.3]; };
    // A strand ends in an arrow, so its last residue narrows from wide to nothing.
    const head = (i: number) => protein && res[i]!.ss === 'E' && (i === res.length - 1 || res[i + 1]!.ss !== 'E');
    const at = (k: number) => Math.min(Math.max(k, 0), c.length - 1);
    let rings = 0;
    const emit = (i: number, t: number, w: number, h: number) => {
      const t2 = t * t, t3 = t2 * t;
      const f = [(1 - 3 * t + 3 * t2 - t3) / 6, (4 - 6 * t2 + 3 * t3) / 6, (1 + 3 * t + 3 * t2 - 3 * t3) / 6, t3 / 6];
      const g = [(-1 + 2 * t - t2) / 2, (-4 * t + 3 * t2) / 2, (1 + 2 * t - 3 * t2) / 2, t2 / 2];
      const p: V = [0, 0, 0], d: V = [0, 0, 0], u: V = [0, 0, 0];
      for (let k = 0; k < 4; k++) { const q = at(i + k - 1); for (let a = 0; a < 3; a++) { p[a]! += f[k]! * c[q]![a]!; d[a]! += g[k]! * c[q]![a]!; u[a]! += f[k]! * side[q]![a]!; } }
      const dir = unit(d);
      const along = dot(u, dir);
      const wide = unit([u[0] - dir[0] * along, u[1] - dir[1] * along, u[2] - dir[2] * along]);
      const flat = cross(dir, wide);
      const base = P.length / 3;
      const r = s[t < 0.5 ? i : at(i + 1)]!;
      for (let k = 0; k < ring; k++) {
        const a = (k / ring) * Math.PI * 2, x = Math.cos(a), y = Math.sin(a);
        const n = unit([wide[0] * x * h + flat[0] * y * w, wide[1] * x * h + flat[1] * y * w, wide[2] * x * h + flat[2] * y * w]);
        P.push(p[0] + wide[0] * x * w + flat[0] * y * h, p[1] + wide[1] * x * w + flat[1] * y * h, p[2] + wide[2] * x * w + flat[2] * y * h);
        N.push(...n);
        R.push(r);
      }
      if (rings++) for (let k = 0; k < ring; k++) { const q = (k + 1) % ring; I.push(base - ring + k, base - ring + q, base + k, base - ring + q, base + q, base + k); }
      return base;
    };
    const cap = (base: number, back: boolean) => { for (let k = 1; k < ring - 1; k++) I.push(base, base + (back ? k : k + 1), base + (back ? k + 1 : k)); };
    let end = 0;
    for (let i = 0; i < c.length - 1; i++) {
      const [w0, h0] = shape(i), [w1, h1] = shape(i + 1);
      for (let k = 0; k < steps + (i === c.length - 2 ? 1 : 0); k++) {
        const t = k / steps;
        if (head(i)) {
          if (k === 0 && rings) emit(i, 0, 1.2, 0.24);
          end = emit(i, t, 2 * (1 - t) + 0.3 * t, 0.24 * (1 - t) + 0.3 * t);
        } else if (head(i + 1) && i + 1 < c.length - 1) end = emit(i, t, w0, h0);
        else { const e = t * t * (3 - 2 * t); end = emit(i, t, w0 + (w1 - w0) * e, h0 + (h1 - h0) * e); }
        if (rings === 1) cap(end, true);
      }
    }
    cap(end, false);
  }
  return { position: new Float32Array(P), normal: new Float32Array(N), residue: new Uint32Array(R), index: new Uint32Array(I) };
}
