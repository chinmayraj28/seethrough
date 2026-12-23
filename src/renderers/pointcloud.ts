import { Box3, BufferAttribute, BufferGeometry, Color, Points, ShaderMaterial, Vector3 } from 'three';
import type { Renderer } from '../frame/contract';
import { h } from '../core/dom';
import { ascii } from '../core/bytes';
import { note } from '../frame/kit';
import { CLASSES, KEEP, parseLas, parsePcd, parsePts, type Cloud } from './lib/space-points';
import { createStage } from './lib/space-stage';
import { checklist, choice, count, cssVar, dims, guarded, num, painted, slider, toggle, type Unit } from './lib/space-ui';

const vert = /* glsl */ `
uniform float uSize;
uniform float uScale;
varying vec3 vColor;
void main() {
  vColor = color;
  vec4 p = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * p;
  gl_PointSize = clamp(uSize * uScale / max(-p.z, 1e-6), 1.0, 40.0);
}`;
const frag = /* glsl */ `
varying vec3 vColor;
void main() {
  vec2 c = gl_PointCoord - 0.5;
  if (dot(c, c) > 0.25) discard;
  gl_FragColor = vec4(vColor, 1.0);
  #include <colorspace_fragment>
}`;

const render: Renderer = async (ctx) => {
  const head = new Uint8Array(await ctx.file.slice(0, 512).arrayBuffer());
  const las = ascii(head, 0, 4) === 'LASF';
  const pcd = /^(#[^\n]*\n|\s)*(VERSION|FIELDS)\b/.test(ascii(head, 0, 512));
  if (!las && !pcd && ctx.ext === 'las') throw new Error('This is not a LAS file. Its first bytes do not match.');
  if (!las && !pcd && ctx.ext === 'pcd') throw new Error('The start of this PCD file is damaged or missing.');
  const wait = note('Reading the points');
  ctx.root.append(wait);
  await painted();
  const slice = async (a: number, b: number) => new Uint8Array(await ctx.file.slice(a, b).arrayBuffer());
  const c: Cloud = las ? await parseLas(ctx.file.size, slice, () => ctx.signal.aborted) : pcd ? parsePcd(await ctx.bytes()) : parsePts(await ctx.bytes());
  if (ctx.signal.aborted) return;
  wait.remove();

  const unit: Unit = las ? 'm' : '';
  const span = [0, 1, 2].map((k) => c.max[k]! - c.min[k]!) as [number, number, number];
  ctx.facts([
    ['Points', count(c.total)], ...(c.n < c.total && c.total > KEEP ? [['Points drawn', count(c.n)] as [string, string]] : []),
    ['Dimensions', dims(...span, '')],
    ...(Math.max(...c.min.map(Math.abs)) > 1000 ? [['Starts at', c.min.map((v) => num(v)).join(', ')] as [string, string]] : []),
    ['Unit', las ? 'Set by the map system, usually metres' : 'Not stored in the file'],
    ...c.facts,
  ]);
  if (c.total > KEEP) ctx.finding('info', `The file has ${count(c.total)} points. Every ${ordinal(Math.ceil(c.total / KEEP))} one is drawn, so that the view stays smooth.`);
  const stage = await createStage(ctx, { label: 'Point cloud', unit: unit === 'm' ? '' : unit, scan: false, wire: false });
  if (!stage) return;

  // ---- colours
  const colours = new Float32Array(c.n * 3);
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(c.pos, 3));
  const attr = new BufferAttribute(colours, 3);
  g.setAttribute('color', attr);
  const mat = new ShaderMaterial({ vertexShader: vert, fragmentShader: frag, vertexColors: true, uniforms: { uSize: { value: 1 }, uScale: { value: 1 } } });
  const range = (at: (i: number) => number): [number, number] => {
    // Leave out the most extreme values, or one stray point decides all the colours.
    const step = Math.max(1, Math.floor(c.n / 50_000)), s: number[] = [];
    for (let i = 0; i < c.n; i += step) s.push(at(i));
    s.sort((a, b) => a - b);
    const lo = s[Math.floor(s.length * 0.01)]!, hi = s[Math.ceil(s.length * 0.99) - 1]!;
    return hi > lo ? [lo, hi] : [lo, lo + 1];
  };
  const up = { axis: 2 };
  let by = c.rgb ? 'rgb' : 'height';
  const kinds = c.kind ? [...new Set(c.kind)].sort((a, b) => a - b) : [];
  const KIND: Record<number, string> = { 2: '#b07b4a', 3: '#9cc168', 4: '#5da84a', 5: '#2c7d3a', 6: '#e07b1f', 7: '#8a8f94', 9: '#2f73d6', 11: '#6b7680', 17: '#9a6fc0' };
  const kindColour = (k: number) => KIND[k] ?? cssVar('--ink-2');
  const paint = () => {
    const t = new Color();
    if (by === 'rgb' && c.rgb) for (let i = 0; i < c.n; i++) t.setRGB(c.rgb[i * 3]! / 255, c.rgb[i * 3 + 1]! / 255, c.rgb[i * 3 + 2]! / 255, 'srgb').toArray(colours, i * 3);
    else if (by === 'kind') { const m = new Map(kinds.map((k) => [k, new Color(kindColour(k))])); for (let i = 0; i < c.n; i++) m.get(c.kind![i]!)!.toArray(colours, i * 3); }
    else {
      const at = by === 'intensity' ? (i: number) => c.intensity![i]! : (i: number) => c.pos[i * 3 + up.axis]!;
      const [lo, hi] = range(at);
      const stops = by === 'intensity' ? [cssVar('--line'), cssVar('--ink-2'), cssVar('--ink')] : [cssVar('--blue'), cssVar('--green'), cssVar('--orange')];
      // A table of 256 mixed colours is much faster than mixing for every point.
      const [a, b, d] = stops.map((s) => new Color(s)) as [Color, Color, Color];
      const table = Array.from({ length: 256 }, (_, i) => { const f = (i / 255) * 2; return f < 1 ? a.clone().lerp(b, f) : b.clone().lerp(d, f - 1); });
      for (let i = 0; i < c.n; i++) table[Math.max(0, Math.min(255, Math.round(((at(i) - lo) / (hi - lo)) * 255)))]!.toArray(colours, i * 3);
    }
    attr.needsUpdate = true;
    stage.invalidate();
  };
  const cloud = new Points(g, mat);
  cloud.frustumCulled = false;
  stage.content.add(cloud);

  // Scanners catch birds and dust. When a few points are very far away, the view fits the others.
  const all = [0, 1, 2].map((k) => {
    const lo = c.min[k]! - c.origin[k]!, hi = c.max[k]! - c.origin[k]!;
    const step = Math.max(1, Math.floor(c.n / 50_000)), s: number[] = [];
    for (let i = k; i < c.n * 3; i += step * 3) s.push(c.pos[i]!);
    s.sort((a, b) => a - b);
    const a = s[Math.floor(s.length * 0.004)]!, b = s[Math.ceil(s.length * 0.996) - 1]!;
    return hi - lo > (b - a) * 12 && b > a ? { lo: a, hi: b, far: true } : { lo, hi, far: false };
  });
  if (all.some((r) => r.far)) ctx.finding('info', 'A few points lie very far from the rest. The view is fitted to the others.');

  // ---- point size: about the gap between points on a surface
  const w = all.map((r) => r.hi - r.lo) as [number, number, number];
  const area = Math.max(w[0] * w[1], w[1] * w[2], w[0] * w[2], 1e-12);
  const gap = Math.sqrt(area / c.n);
  const size = slider('Point size', 1, 20, 6, (v) => `${num(v / 6)}×`, (v) => { mat.uniforms.uSize!.value = (gap * v) / 3.6; stage.invalidate(); });
  mat.uniforms.uSize!.value = (gap * 6) / 3.6;
  stage.onFrame(() => { mat.uniforms.uScale!.value = stage.renderer.domElement.height / (2 * Math.tan((stage.camera.fov * Math.PI) / 360)); });
  const options: [string, string][] = [...(c.rgb ? [['rgb', 'Own colours']] : []), ['height', 'By height'], ...(c.intensity ? [['intensity', 'By intensity']] : []), ...(kinds.length ? [['kind', 'By class']] : [])] as [string, string][];
  if (options.length > 1) stage.ui.tools.append(choice('Colour', options, by, (v) => { by = v; paint(); }));
  const box = () => new Box3(new Vector3(...all.map((r) => r.lo)), new Vector3(...all.map((r) => r.hi)));
  stage.setUp('z');
  if (!las) stage.ui.tools.append(toggle('Z up', true, (on) => { up.axis = on ? 2 : 1; stage.setUp(on ? 'z' : 'y'); stage.place({ box: box() }); paint(); }));
  stage.ui.tools.append(size.el);
  if (kinds.length) {
    const n = new Map<number, number>();
    for (const k of c.kind!) n.set(k, (n.get(k) ?? 0) + 1);
    const list = checklist(kinds.map((k) => ({ label: CLASSES[k] ?? `Class ${k}`, note: share(n.get(k)! / c.n), swatch: '' })));
    stage.onTheme(() => list.swatches.forEach((s, i) => { s!.style.background = kindColour(kinds[i]!); }));
    stage.ui.side('Classes', h('div', null, list.el));
  }
  stage.onTheme(paint);
  stage.place({ box: box() });
  ctx.signal.addEventListener('abort', () => { g.dispose(); mat.dispose(); });
};

const share = (v: number) => (v < 0.0005 ? 'under 0.1%' : `${(v * 100).toFixed(1)}%`);
const ordinal = (n: number) => (n === 1 ? '1st' : n === 2 ? '2nd' : n === 3 ? '3rd' : `${n}th`);

export default guarded(render, 'This point cloud is damaged, so it cannot be drawn.');
