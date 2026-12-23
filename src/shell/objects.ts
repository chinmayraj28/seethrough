import { ball, box, circle, curve, disc, extrude, gear, lathe, move, rect, ring, spring, tube, turn, type Tri } from './shapes';

/** What a part is made of: 0 organic (orange), 1 mixed (green), 2 metal (blue). */
export interface Part { mat: 0 | 1 | 2; d: number; tri: Tri }
export interface Thing { file: string; label: string; parts: () => Part[]; tilt: [number, number, number]; y: number; w: number }

const O = (d: number, tri: Tri): Part => ({ mat: 0, d, tri });
const G = (d: number, tri: Tri): Part => ({ mat: 1, d, tri });
const B = (d: number, tri: Tri): Part => ({ mat: 2, d, tri });
/** A hollow solid: the outside, minus the space within. */
const shell = (f: typeof O, d: number, out: Tri, inside: Tri): Part[] => [f(d, out), f(-d, inside)];
const screw = (x: number, y: number, z = 0) => B(2.2, move(disc(0.075, 0.34), x, y, z));
const arc = (r: number, a: number, b: number, n = 24, x = 0, y = 0): [number, number][] => Array.from({ length: n + 1 }, (_, i) => { const q = a + ((b - a) * i) / n; return [x + r * Math.cos(q), y + r * Math.sin(q)]; });

function cassette(): Part[] {
  const reel = (x: number, tape: number) => [
    O(1.5, move(disc(tape, 0.17, 0.5), x, 0.18)),
    G(1.6, move(extrude([circle(0.5), gear(0.3, 6, -0.09)], 0.24), x, 0.18)),
  ];
  return [
    ...shell(O, 1.1, box(4.3, 2.72, 0.46, 0.14), box(4.14, 2.56, 0.34, 0.1)),
    O(0.9, move(extrude([[[-1.55, -1.36], [1.55, -1.36], [1.36, -0.82], [-1.36, -0.82]]], 0.58), 0, 0)),
    O(0.5, move(extrude([rect(3.7, 1.62, 0.1), rect(1.05, 0.5, 0.06)], 0.5), 0, 0.3)),
    ...reel(-0.92, 0.98), ...reel(0.92, 0.66),
    // the tape itself, running past the head
    O(3, tube([[-1.78, 0.18, 0], [-1.84, -0.7, 0], [-1.7, -1.13, 0], [0, -1.18, 0], [1.7, -1.13, 0], [1.84, -0.7, 0], [1.5, 0.34, 0]], 0.028, false, 6)),
    G(1.4, move(disc(0.13, 0.3, 0.05), -1.78, -1.05)), G(1.4, move(disc(0.13, 0.3, 0.05), 1.78, -1.05)),
    B(2.4, move(box(0.62, 0.035, 0.24), 0, -1.02)), O(1.8, move(box(0.26, 0.09, 0.2), 0, -1.09)),
    B(1.7, move(disc(0.08, 0.4), -0.75, -1.05)), B(1.7, move(disc(0.08, 0.4), 0.75, -1.05)),
    screw(-1.98, 1.19), screw(1.98, 1.19), screw(-1.98, -1.19), screw(1.98, -1.19), screw(0, -0.68),
  ];
}

function teapot(): Part[] {
  const body = (k: number): [number, number][] => [[0.72 - k, -1.18 + k], [1.02 - k, -1.1 + k], [1.36 - k, -0.72], [1.5 - k, -0.2], [1.42 - k, 0.34], [1.12 - k, 0.76], [0.8 - k, 0.94 - k * 0.2]];
  const spout: [number, number, number][] = [[1.2, -0.5, 0], [1.62, -0.36, 0], [1.94, 0.02, 0], [2.14, 0.46, 0], [2.4, 0.78, 0]];
  const round = (p: [number, number][]) => lathe(curve(p, 30), false, 72);
  return [
    ...shell(G, 1.5, round(body(0)), round(body(0.11))),
    // half full of tea
    O(0.3, round([[0.61, -1.06], [0.91, -0.98], [1.25, -0.7], [1.388, -0.2], [1.37, 0.08]])),
    ...shell(G, 1.6, round([[0.84, 0.93], [0.8, 1.02], [0.56, 1.18], [0.02, 1.28]]), round([[0.74, 0.94], [0.7, 0.99], [0.48, 1.1], [0.02, 1.19]])),
    G(1.6, move(ball(0.2, 0.9), 0, 1.44)),
    ...shell(G, 1.6, tube(curve(spout), (t) => 0.34 - 0.18 * t), tube(curve(spout), (t) => 0.25 - 0.155 * t)),
    G(1.5, tube(curve([[-1.3, 0.5, 0], [-1.86, 0.62, 0], [-2.22, 0.24, 0], [-2.02, -0.42, 0], [-1.36, -0.72, 0]]), 0.13)),
    // a metal strainer
    ...Array.from({ length: 7 }, (_, i) => B(1.1, move(turn(ring(0.52 - Math.abs(i - 3) * 0.035, 0.017), Math.PI / 2), 0, -0.36 + i * 0.17))),
    ...Array.from({ length: 10 }, (_, i) => { const a = (i / 10) * Math.PI * 2; return B(1.1, tube([[0.5 * Math.cos(a), 0.86, 0.5 * Math.sin(a)], [0.5 * Math.cos(a), -0.4, 0.5 * Math.sin(a)]], 0.014, false, 5)); }),
    B(1.2, move(turn(disc(0.5, 0.03), Math.PI / 2), 0, -0.42)),
  ];
}

function camera(): Part[] {
  const glass = (y: number, r: number, bulge: number) => G(0.62, turn(lathe([...arc(r, -Math.PI / 2, 0, 8).map(([a, b]) => [a, y + b * bulge] as [number, number]), ...arc(r, 0, Math.PI / 2, 8).map(([a, b]) => [a, y + b * bulge] as [number, number])]), Math.PI / 2));
  const cyl = (r: number, h: number, x: number, y: number, z = 0) => move(lathe([[r, -h / 2], [r, h / 2]]), x, y, z);
  return [
    ...shell(O, 1.0, box(4.4, 2.6, 1.0, 0.28), box(4.16, 2.36, 0.8, 0.2)),
    ...shell(G, 1.0, move(extrude([[[-0.95, 0], [0.95, 0], [0.55, 0.62], [-0.55, 0.62]]], 0.95), 0.1, 1.22), move(extrude([[[-0.78, 0], [0.78, 0], [0.46, 0.5], [-0.46, 0.5]]], 0.75), 0.1, 1.24)),
    G(1.5, move(extrude([[[-0.44, 0.02], [0.44, 0.02], [0.3, 0.42], [-0.3, 0.42]]], 0.5), 0.1, 1.24)),
    // lens
    ...shell(B, 0.95, move(disc(1.12, 1.3), 0.1, -0.06, 0.8), move(disc(1.0, 1.34), 0.1, -0.06, 0.8)),
    ...shell(B, 0.9, move(extrude([gear(1.17, 36, 0.035)], 0.4), 0.1, -0.06, 1), move(disc(1.1, 0.42), 0.1, -0.06, 1)),
    ...[[0.4, 0.92, 0.2], [0.75, 0.74, 0.26], [1.05, 0.56, 0.2], [1.3, 0.86, 0.14]].map(([y, r, b]) => ({ ...glass(y!, r!, b!), tri: move(glass(y!, r!, b!).tri, 0.1, -0.06) })),
    // iris blades
    ...Array.from({ length: 7 }, (_, i) => B(2.6, move(turn(move(extrude([[[-0.36, 0], [0.5, 0.05], [0.34, 0.42], [-0.2, 0.34]]], 0.05), 0, 0.36), 0, 0, (i / 7) * Math.PI * 2), 0.1, -0.06, 0.9))),
    // film can and take-up spool
    ...shell(B, 1.0, cyl(0.42, 1.7, -1.66, -0.05), cyl(0.375, 1.62, -1.66, -0.05)),
    O(1.6, cyl(0.3, 1.56, -1.66, -0.05)), G(1.5, cyl(0.09, 2.0, -1.66, -0.05)),
    G(1.3, cyl(0.24, 1.8, 1.78, -0.05)), O(1.5, move(box(3.1, 1.5, 0.03), 0.06, -0.05, -0.36)),
    ...Array.from({ length: 13 }, (_, i) => B(0.7, move(box(0.09, 0.12, 0.06), -1.1 + i * 0.2, -0.82, -0.36))),
    // battery, flash capacitor, shutter spring, dials
    B(1.6, turn(cyl(0.2, 0.95, 1.1, 0.0, -0.1), 0, 0, 0)), B(1.2, cyl(0.15, 0.8, 1.42, 0.55, 0.2)),
    B(1.8, move(spring(0.12, 0.8, 9, 0.022), -0.9, 1.0, 0.1)),
    B(1.1, cyl(0.3, 0.22, -1.4, 1.42)), B(1.1, cyl(0.24, 0.24, 1.5, 1.42)), B(1.6, cyl(0.09, 0.3, 1.02, 1.42)),
    B(1.5, move(turn(ring(0.14, 0.03), 0, Math.PI / 2.4), -2.3, 0.82)), B(1.5, move(turn(ring(0.14, 0.03), 0, Math.PI / 2.4), 2.3, 0.82)),
    ...[[-1.98, -1.1], [1.98, -1.1], [-1.98, 1.02], [1.98, 1.02]].map(([x, y]) => B(2, move(disc(0.06, 0.9), x!, y!))),
  ];
}

function keys(): Part[] {
  const cut = (bits: number[]): [number, number][] => [[0.62, 0.2], [3.0, 0.2], [3.2, 0.02], ...bits.flatMap((b, i): [number, number][] => [[3.04 - i * 0.25, -0.04 - b], [2.9 - i * 0.25, -0.04 - b]]), [1.3, -0.22], [0.62, -0.22]];
  const one = (bits: number[], bow: [number, number][], d = 1.7) => [
    B(d, extrude([bow, circle(0.17, 24, -0.36, 0)], 0.17)),
    B(d, extrude([cut(bits)], 0.15)),
    B(-0.7, move(box(2.1, 0.07, 0.05), 1.95, 0.07, 0.06)),
  ];
  const put = (ps: Part[], a: number, z: number) => ps.map((p) => ({ ...p, tri: move(turn(move(p.tri, 0.36), 0, 0.06, a), -1.3, 0.56, z) }));
  return [
    ...put(one([0.02, 0.16, 0.08, 0.22, 0.05, 0.18], gear(0.7, 5, 0.07)), -0.34, 0.12),
    ...put(one([0.14, 0.04, 0.2, 0.1, 0.16, 0.02], rect(1.35, 1.3, 0.4)), -1.12, -0.12),
    B(1.8, move(ring(0.62, 0.055), -1.58, 0.98)), B(1.8, move(ring(0.6, 0.05), -1.56, 0.96, 0.1)),
    // a leather fob with a rivet
    O(1.7, move(turn(extrude([rect(0.86, 1.9, 0.4), circle(0.1, 20, 0, 0.66)], 0.2), 0.1, 0, 2.5), -2.2, 1.5, 0)),
    B(1.5, move(disc(0.12, 0.3, 0.06), -1.86, 1.1)),
  ];
}

function book(): Part[] {
  const page = Array.from({ length: 9 }, (_, i) => O(0.5, move(box(2.68, 3.72, 0.012), 0.06, 0, -0.32 + i * 0.08)));
  return [
    O(0.62, move(box(2.7, 3.76, 0.72), 0.06, 0)), ...page,
    G(1.3, move(box(2.96, 4.04, 0.07, 0.04), 0.1, 0, 0.41)), G(1.3, move(box(2.96, 4.04, 0.07, 0.04), 0.1, 0, -0.41)),
    G(1.3, move(turn(extrude([[...arc(0.47, Math.PI / 2, Math.PI * 1.5, 14), ...arc(0.4, Math.PI * 1.5, Math.PI / 2, 14)]], 4.04), Math.PI / 2), -1.36, 0)),
    // foil lettering, metal corners, a ribbon and something pressed between the pages
    B(0.8, move(extrude([rect(1.7, 0.09)], 0.03), 0.15, 1.2, 0.46)), B(0.8, move(extrude([rect(1.1, 0.09)], 0.03), 0.15, 0.96, 0.46)),
    B(0.7, move(extrude([circle(0.62), circle(0.56)], 0.03), 0.15, -0.4, 0.46)),
    ...([[1, 1], [1, -1]] as const).map(([x, y]) => B(1.0, move(extrude([[[0, 0], [-0.5 * x, 0], [0, -0.5 * y]]], 0.95), 1.58 * x, 2.02 * y))),
    O(1.6, tube([[-0.7, 1.9, 0.06], [-0.6, 0, 0.06], [-0.66, -1.9, 0.06], [-0.5, -2.5, 0.1]], 0.035, false, 6)),
    ...Array.from({ length: 6 }, (_, i) => G(1.4, move(turn(move(turn(ball(0.27, 0.5), 0, 0, Math.PI / 2), 0, 0.33), 0, 0, (i / 6) * Math.PI * 2), 0.15, -0.4))),
    G(1.6, move(disc(0.13, 0.12), 0.15, -0.4)), G(1.4, tube([[0.15, -0.5, 0], [0.3, -1.0, 0], [0.26, -1.6, 0]], 0.03, false, 6)),
  ];
}

function floppy(): Part[] {
  const out: [number, number][] = [[-1.7, -1.76], [1.7, -1.76], [1.7, 1.56], [1.5, 1.76], [-1.7, 1.76]];
  return [
    ...shell(O, 1.3, extrude([out], 0.3), box(3.24, 3.36, 0.2)),
    O(0.6, move(extrude([rect(2.7, 1.5, 0.05)], 0.31), 0, -0.98)),
    G(1.7, move(disc(1.56, 0.05, 0.2), 0, -0.12)), ...[0.7, 0.95, 1.2, 1.45].map((r) => G(0.7, move(disc(r, 0.055, r - 0.03), 0, -0.12))),
    B(1.8, move(extrude([circle(0.46), rect(0.16, 0.16)], 0.12), 0, -0.12)), B(1.8, move(box(0.13, 0.22, 0.14), 0.26, -0.12)),
    B(1.3, move(extrude([rect(1.8, 1.06, 0.04), rect(0.42, 0.78, 0.03, 0.46, -0.02)], 0.09), 0.18, 1.22, 0.16)), B(1.3, move(extrude([rect(1.8, 1.06, 0.04), rect(0.42, 0.78, 0.03, 0.46, -0.02)], 0.09), 0.18, 1.22, -0.16)),
    B(2, move(spring(0.055, 1.0, 12, 0.016), -1.05, 1.56)),
    O(-1.2, move(box(0.2, 0.22, 0.3), -1.46, -1.5)), O(-1.2, move(box(0.2, 0.22, 0.3), 1.46, -1.5)),
  ];
}

function compass(): Part[] {
  const needle: [number, number][] = [[0, 1.22], [0.17, 0], [0, -1.22], [-0.17, 0]];
  return [
    ...shell(B, 0.62, turn(lathe([[1.5, -0.26], [1.72, -0.2], [1.78, 0], [1.72, 0.2], [1.6, 0.27]]), Math.PI / 2), turn(lathe([[1.42, -0.18], [1.58, -0.12], [1.62, 0], [1.58, 0.12], [1.5, 0.3]]), Math.PI / 2)),
    G(0.8, move(disc(1.55, 0.09), 0, 0, 0.2)), O(0.7, move(disc(1.5, 0.05), 0, 0, -0.1)),
    ...Array.from({ length: 72 }, (_, i) => B(1.2, turn(move(box(i % 18 ? (i % 6 ? 0.014 : 0.03) : 0.06, i % 6 ? 0.13 : 0.26, 0.05), 0, i % 6 ? 1.36 : 1.3, -0.06), 0, 0, (i / 72) * Math.PI * 2))),
    ...Array.from({ length: 8 }, (_, i) => G(i % 2 ? 0.8 : 1.4, turn(move(extrude([[[0, i % 2 ? 0.72 : 0.98], [0.12, 0.14], [-0.12, 0.14]]], 0.05), 0, 0, -0.06), 0, 0, (i / 8) * Math.PI * 2))),
    B(1.9, move(turn(extrude([needle, circle(0.05, 12)], 0.09), 0, 0, -0.6), 0, 0, 0.04)), B(2.2, disc(0.11, 0.3)),
    B(1.1, move(ring(0.27, 0.05), 0, 2.14)), B(1.3, move(turn(lathe([[0.13, -0.16], [0.13, 0.16]]), 0), 0, 1.84)),
    // chain
    ...Array.from({ length: 9 }, (_, i) => { const a = 1.5 - i * 0.2; return B(1.5, move(turn(tube(arc(0.13, 0, Math.PI * 2 * 0.94, 14).map(([x, y]) => [x * 1.35, y, 0] as [number, number, number]), 0.028, true, 6), i % 2 ? 1.1 : 0.15, 0, a - 1.2), 0.2 + i * 0.22, 2.36 + Math.sin(i * 0.42) * 0.42)); }),
  ];
}

function parcel(): Part[] {
  const crate = (w: number, h: number, d: number, k: number, den: number) => shell(O, den, box(w, h, d), box(w - k, h - k, d - k));
  const spun = (ps: Part[], a: number, b: number, x: number, y: number) => ps.map((p) => ({ ...p, tri: move(turn(p.tri, 0.1, a, b), x, y) }));
  return [
    ...crate(4.2, 3.3, 2.4, 0.16, 0.8), O(0.8, move(box(4.24, 0.42, 0.03), 0, 0.1, 1.22)), O(0.8, move(box(4.24, 0.42, 0.03), 0, 0.1, -1.22)),
    ...spun([
      ...crate(2.2, 1.7, 1.3, 0.12, 1.3),
      ...spun([...crate(1.2, 0.95, 0.8, 0.1, 1.7), B(1.9, turn(ring(0.24, 0.05), 0.5, 0.4)), G(2.2, move(ball(0.09), 0.1, 0.25, 0.05))], 0.5, 0.5, 0.18, -0.06),
    ], 0.3, -0.22, -0.78, -0.42),
    // a toy drum, some springs and packing
    ...shell(B, 1.7, move(turn(lathe([[0.62, -0.5], [0.62, 0.5]]), 0.3, 0, 0.25), 1.2, 0.5), move(turn(lathe([[0.57, -0.44], [0.57, 0.44]]), 0.3, 0, 0.25), 1.2, 0.5)),
    B(1.1, move(turn(extrude([gear(0.4, 12, 0.08), circle(0.1, 16)], 0.12), 0.3, 0.3), 1.2, -0.85)), B(1.1, move(turn(extrude([gear(0.24, 8, 0.07), circle(0.06, 12)], 0.12), 0.3, 0.3), 1.72, -0.5)),
    B(1.6, move(turn(spring(0.14, 1.1, 9, 0.026), 0, 0.2, 0.7), 0.1, 1.02)),
    ...Array.from({ length: 26 }, (_, i) => O(0.55, move(turn(tube(arc(0.17, 0, 2.6, 8).map(([x, y]) => [x, y, 0] as [number, number, number]), 0.075, false, 8), i * 1.3, i * 2.1, i), ((i * 0.618) % 1) * 3.6 - 1.8, ((i * 0.377 + 0.2) % 1) * 2.7 - 1.35, ((i * 0.733) % 1) * 1.8 - 0.9))),
  ];
}

function scissors(): Part[] {
  const blade: [number, number][] = [[-0.16, -0.5], [0.2, -0.42], [0.26, 0.2], [0.05, 2.5], [-0.04, 2.52], [-0.22, 0.3]];
  const handle = [...arc(0.66, 0, Math.PI * 2, 32)].map(([x, y]) => [x * 0.86 + 0.52, y * 1.12 - 1.72, 0] as [number, number, number]);
  const half = (s: 1 | -1): Part[] => {
    const tri = (t: Tri) => turn(s > 0 ? t : turn(t, 0, Math.PI), 0, 0, 0.27 * s);
    return [
      B(1.9, tri(move(extrude([blade], 0.12), 0, 0, 0.07))), B(1.4, tri(tube([[0, -0.4, 0.07], [0.12, -0.9, 0.07], [0.1, -1.4, 0.05]], 0.1))),
      G(1.5, tri(tube(handle.slice(0, -1), (t) => 0.17 + 0.05 * Math.sin(t * Math.PI), true))), G(1.5, tri(tube([[0.02, -0.7, 0.05], [0.12, -1.0, 0.04], [0.12, -1.34, 0]], 0.17))),
    ];
  };
  return [...half(1), ...half(-1), B(2.4, disc(0.17, 0.36)), B(-1.4, move(box(0.26, 0.05, 0.08), 0, 0, 0.16))];
}

export const things: Thing[] = [
  { file: 'tape.mid', label: 'a song', parts: cassette, tilt: [0.18, -0.3, -0.16], y: 0.1, w: 5.1 },
  { file: 'teapot.stl', label: 'a 3D model', parts: teapot, tilt: [0.12, 0.35, 0.1], y: -0.35, w: 5.2 },
  { file: 'key.pem', label: 'a private key', parts: keys, tilt: [0.1, 0.2, 0.12], y: 0.55, w: 4.6 },
  { file: 'photo.jpg', label: 'a photo', parts: camera, tilt: [-0.2, 0.42, 0.07], y: -0.1, w: 5.4 },
  { file: 'xrays.epub', label: 'a book', parts: book, tilt: [0.16, -0.42, 0.24], y: 0.2, w: 4.5 },
  { file: 'holiday.jpg', label: 'not really a photo', parts: scissors, tilt: [0.1, 0.24, -1.15], y: -0.4, w: 5.0 },
  { file: 'airports.sqlite', label: 'a database', parts: floppy, tilt: [0.3, 0.34, -0.2], y: 0.3, w: 4.5 },
  { file: 'walk.gpx', label: 'a route', parts: compass, tilt: [-0.3, 0.2, 0.25], y: -0.45, w: 4.7 },
  { file: 'parcel.zip', label: 'an archive', parts: parcel, tilt: [0.3, 0.42, 0.06], y: 0.05, w: 5.4 },
];
