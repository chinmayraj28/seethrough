import type { Renderer } from '../frame/contract';
import { MB, startsWith } from '../core/bytes';
import { h } from '../core/dom';
import { inflate } from './lib/unpack';
import { middle } from './lib/media-tiff';
import { readNifti, volume } from './lib/media-volume';
import { layout, Plain, slider, span, type Slider } from './lib/media-ui';
import './nifti.css';

const LETTERS = [['L', 'R'], ['P', 'A'], ['I', 'S']] as const;
const PLANES = [
  { name: 'From the side', across: 1, up: 2, through: 0 },
  { name: 'From the front', across: 0, up: 2, through: 1 },
  { name: 'From above', across: 0, up: 1, through: 2 },
] as const;

/** Three cuts through a volume that meet at one point. Drag in any of them to move the other two. */
const render: Renderer = async (ctx) => {
  let b = await ctx.bytes(1024 * MB);
  if (startsWith(b, [0x1f, 0x8b])) b = await inflate(b, 'gzip', 1536 * MB);
  if (b.length < 348) throw new Plain('This scan is cut off before its header ends.');
  const n = readNifti(b);
  let v = volume(b, n, 0);
  const real = (x: number) => x * n.slope + n.shift;
  const [lo0, hi0] = n.range[1] > n.range[0] ? n.range : middle(v, 0.02, 0.995).map(real).sort((x, y) => x - y) as [number, number];
  ctx.facts([
    ['Dimensions', `${n.dim.join(' × ')} voxels`], ['Voxel size', `${n.mm.map((x) => Number(x.toFixed(3))).join(' × ')} mm`],
    ...(n.volumes > 1 ? [['Volumes', `${n.volumes}${n.every ? `, one every ${span(n.every)}` : ''}`] as [string, string]] : []),
    ['Numbers', n.type], ['Format', `NIfTI-${n.version}`], ['Description', n.about], ['Intent', n.intent],
    ['Which way is up', n.placed ? 'Stored in the file' : 'Not stored, so left and right may be swapped'],
  ]);
  const each = n.dim[0] * n.dim[1] * n.dim[2] * (n.colour || 1) * ({ u8: 1, i8: 1, i16: 2, u16: 2, i32: 4, u32: 4, i64: 8, u64: 8, f32: 4, f64: 8 }[n.kind]);
  if (n.at + each * n.volumes > b.length) ctx.finding('warn', `The picture data is cut off. ${Math.floor((b.length - n.at) / each)} of ${n.volumes} volumes are complete.`);

  const size = n.axes.map((a) => n.dim[a.axis]), mm = n.axes.map((a) => n.mm[a.axis]);
  const jump = [1, n.dim[0], n.dim[0] * n.dim[1]], at = size.map((s) => Math.floor(s / 2));
  const stored = (axis: number, i: number) => (n.axes[axis]!.flip ? size[axis]! - 1 - i : i) * jump[n.axes[axis]!.axis]!;
  let lo = lo0, hi = hi0;
  const value = h('span', { class: 'mono dim', 'aria-live': 'polite' });

  const views = PLANES.map((p) => {
    const w = size[p.across]!, ht = size[p.up]!;
    const c = h('canvas', { width: w, height: ht, role: 'img', 'aria-label': p.name });
    const g = c.getContext('2d')!, img = new ImageData(w, ht);
    const vert = h('i', { class: 'cross' }), hori = h('i', { class: 'cross' });
    const sides = n.placed ? [LETTERS[p.across]![0], LETTERS[p.across]![1], LETTERS[p.up]![1], LETTERS[p.up]![0]].map((t) => h('span', { class: 'side' }, t)) : [];
    const plane = h('div', { class: 'plane' }, c, vert, hori, ...sides);
    const s: Slider = slider('Slice', { min: 1, max: size[p.through]!, value: at[p.through]! + 1, show: (x) => `${x} of ${size[p.through]}` }, (x) => { at[p.through] = x - 1; paint(); });
    const draw = () => {
      const base = stored(p.through, at[p.through]!), k = 255 / (hi - lo || 1), d = img.data;
      for (let y = 0; y < ht; y++) {
        const row = base + stored(p.up, ht - 1 - y);
        for (let x = 0; x < w; x++) {
          const i = row + stored(p.across, x), o = (y * w + x) * 4;
          if (n.colour) { d[o] = v[i * n.colour]!; d[o + 1] = v[i * n.colour + 1]!; d[o + 2] = v[i * n.colour + 2]!; } else d[o] = d[o + 1] = d[o + 2] = (real(v[i]!) - lo) * k;
          d[o + 3] = 255;
        }
      }
      g.putImageData(img, 0, 0);
    };
    let box = { x: 0, y: 0, w: 1, h: 1 };
    const fit = () => {
      const W = w * mm[p.across]!, H = ht * mm[p.up]!, k = Math.min(plane.clientWidth / W, plane.clientHeight / H);
      box = { w: W * k, h: H * k, x: (plane.clientWidth - W * k) / 2, y: (plane.clientHeight - H * k) / 2 };
      c.style.cssText = `left:${box.x}px;top:${box.y}px;width:${box.w}px;height:${box.h}px;image-rendering:${k * mm[p.across]! > 3 ? 'pixelated' : 'auto'}`;
      const spot = [[box.x - 14, box.y + box.h / 2 - 6], [box.x + box.w + 5, box.y + box.h / 2 - 6], [box.x + box.w / 2 - 4, box.y - 15], [box.x + box.w / 2 - 4, box.y + box.h + 4]];
      sides.forEach((e, i) => { e.style.left = `${spot[i]![0]}px`; e.style.top = `${spot[i]![1]}px`; });
      mark();
    };
    const mark = () => {
      const x = box.x + ((at[p.across]! + 0.5) / w) * box.w, y = box.y + (1 - (at[p.up]! + 0.5) / ht) * box.h;
      vert.style.cssText = `left:${x}px;top:${box.y}px;width:1px;height:${box.h}px`;
      hori.style.cssText = `left:${box.x}px;top:${y}px;height:1px;width:${box.w}px`;
    };
    const move = (e: PointerEvent) => {
      const r = plane.getBoundingClientRect();
      const cap = (q: number, m: number) => Math.max(0, Math.min(m - 1, Math.floor(q)));
      at[p.across] = cap(((e.clientX - r.left - box.x) / box.w) * w, w);
      at[p.up] = cap((1 - (e.clientY - r.top - box.y) / box.h) * ht, ht);
      paint();
    };
    plane.addEventListener('pointerdown', (e) => { plane.setPointerCapture(e.pointerId); move(e); });
    plane.addEventListener('pointermove', (e) => { if (plane.hasPointerCapture(e.pointerId)) move(e); });
    plane.addEventListener('wheel', (e) => { e.preventDefault(); at[p.through] = Math.max(0, Math.min(size[p.through]! - 1, at[p.through]! + Math.sign(e.deltaY))); paint(); }, { passive: false });
    const ro = new ResizeObserver(fit);
    ro.observe(plane);
    ctx.signal.addEventListener('abort', () => ro.disconnect());
    return { el: h('section', { 'aria-label': p.name }, h('h2', null, p.name), plane, s.el), draw, mark, sync: () => s.set(at[p.through]! + 1) };
  });
  let queued = false;
  const paint = () => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => {
      queued = false;
      for (const x of views) { x.draw(); x.mark(); x.sync(); }
      const i = stored(0, at[0]!) + stored(1, at[1]!) + stored(2, at[2]!);
      value.textContent = `Value here ${n.colour ? Array.from(v.subarray(i * n.colour, (i + 1) * n.colour)).join(', ') : Number(real(v[i]!).toPrecision(5))}`;
    });
  };
  const show = (x: number) => String(Number(x.toPrecision(4)));
  const reach = hi0 - lo0 || 1, wide = n.colour ? null : { min: lo0 - reach * 0.5, max: hi0 + reach, step: reach / 200 };
  const vol = n.volumes > 1 ? slider('Volume', { min: 1, max: n.volumes, value: 1, show: (x) => `${x} of ${n.volumes}` }, (x) => { v = volume(b, n, x - 1); paint(); }) : null;
  const { body } = layout(ctx, vol?.el,
    wide && slider('Black at', { ...wide, value: lo0, show }, (x) => { lo = Math.min(x, hi - wide.step); paint(); }).el,
    wide && slider('White at', { ...wide, value: hi0, show }, (x) => { hi = Math.max(x, lo + wide.step); paint(); }).el, value);
  body.classList.add('slices-body');
  body.append(h('div', { class: 'slices' }, ...views.map((x) => x.el)));
  paint();
};
export default render;
