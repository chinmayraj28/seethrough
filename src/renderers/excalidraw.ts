import type { Renderer } from '../frame/contract';
import { MB } from '../core/bytes';
import { svg } from '../core/dom';
import { bounds, num, paint, path, ring, rounded, stroke, wobble, type Pt, type Shape } from './lib/media-sketch';
import { layout, place, Plain, plural } from './lib/media-ui';

const HAND = '"Excalifont", "Virgil", "Segoe Print", "Bradley Hand", "Chilanka", "Comic Sans MS", cursive';
const FONTS: Record<number, string> = { 1: HAND, 2: 'Helvetica, Arial, sans-serif', 3: '"Cascadia Code", Menlo, Consolas, monospace', 5: HAND, 6: 'Nunito, "Segoe UI", sans-serif', 7: '"Lilita One", Impact, sans-serif', 8: '"Comic Shanns", Menlo, monospace', 9: '"Liberation Sans", Arial, sans-serif' };
const IMAGE = /^data:image\/(png|jpe?g|gif|webp|svg\+xml|bmp|avif|x-icon)[;,]/i;

/** Draws Excalidraw scenes as SVG built from nothing but shapes, text and embedded pictures. */
const render: Renderer = async (ctx) => {
  let doc: { elements?: Shape[]; files?: Record<string, { dataURL?: string }>; appState?: { viewBackgroundColor?: string }; source?: string };
  try { doc = JSON.parse(await ctx.text(256 * MB)); } catch { throw new Plain('This drawing is not valid JSON. It is cut off or damaged.'); }
  if (!doc || !Array.isArray(doc.elements)) throw new Plain('This file does not hold an Excalidraw drawing.');
  const all = doc.elements.filter((e) => e && typeof e === 'object' && typeof e.type === 'string');
  const gone = all.filter((e) => e.isDeleted), live = all.filter((e) => !e.isDeleted);
  if (live.length > 50_000) throw new Plain(`This drawing has ${live.length.toLocaleString('en')} shapes, which is more than can be drawn here.`);
  if (!live.length) throw new Plain('This drawing is empty.');
  const pad = 24, [x0, y0, x1, y1] = bounds(live), w = Math.min(1e6, x1 - x0 + pad * 2), ht = Math.min(1e6, y1 - y0 + pad * 2);
  const back = paint(doc.appState?.viewBackgroundColor, '#ffffff');
  const defs = svg('defs');
  const root = svg('svg', { xmlns: 'http://www.w3.org/2000/svg', viewBox: `${x0 - pad} ${y0 - pad} ${w} ${ht}` }, defs, svg('rect', { x: x0 - pad, y: y0 - pad, width: w, height: ht, fill: back }));
  let missing = 0, ids = 0;

  /** Excalidraw's sketchy fills are lines, so they are drawn as a repeating pattern. */
  const fill = (e: Shape): string => {
    const c = paint(e.backgroundColor, 'transparent');
    if (c === 'transparent' || !e.fillStyle || e.fillStyle === 'solid') return c === 'transparent' ? 'none' : c;
    const id = `fill${ids++}`, gap = Math.max(4, num(e.strokeWidth, 1) * 4), sw = Math.max(0.5, num(e.strokeWidth, 1) / 2);
    const p = svg('pattern', { id, width: gap, height: gap, patternUnits: 'userSpaceOnUse', patternTransform: 'rotate(-41)' }, svg('line', { x1: 0, y1: gap / 2, x2: gap, y2: gap / 2, stroke: c, 'stroke-width': sw }));
    if (e.fillStyle === 'cross-hatch') p.append(svg('line', { x1: gap / 2, y1: 0, x2: gap / 2, y2: gap, stroke: c, 'stroke-width': sw }));
    defs.append(p);
    return `url(#${id})`;
  };
  const line = (e: Shape) => {
    const sw = num(e.strokeWidth, 1);
    return { fill: 'none', stroke: paint(e.strokeColor, '#1e1e1e'), 'stroke-width': sw, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'stroke-dasharray': e.strokeStyle === 'dashed' ? `${8} ${8 + sw}` : e.strokeStyle === 'dotted' ? `1.5 ${6 + sw}` : undefined };
  };
  const shape = (e: Shape, outline: string, d: string) => {
    const g: Node[] = [], f = fill(e);
    if (f !== 'none') g.push(svg('path', { d: outline, fill: f, stroke: 'none' }));
    if (paint(e.strokeColor, '#1e1e1e') !== 'transparent') g.push(svg('path', { d, ...line(e) }));
    return g;
  };
  const head = (kind: string, tip: Pt, from: Pt, e: Shape): SVGElement => {
    const a = Math.atan2(tip[1] - from[1], tip[0] - from[0]), len = Math.min(kind === 'arrow' ? 30 : 15, Math.hypot(tip[0] - from[0], tip[1] - from[1]) / 2 || 15), st = { ...line(e), 'stroke-dasharray': undefined };
    const at = (d: number, turn: number): Pt => [tip[0] - Math.cos(a + turn) * d, tip[1] - Math.sin(a + turn) * d];
    const wide = kind === 'arrow' ? 0.35 : 0.44, solid = !kind.endsWith('_outline');
    if (kind === 'bar') { const p = [Math.cos(a + Math.PI / 2) * len * 0.6, Math.sin(a + Math.PI / 2) * len * 0.6] as Pt; return svg('path', { ...st, d: path([[tip[0] - p[0], tip[1] - p[1]], [tip[0] + p[0], tip[1] + p[1]]], false) }); }
    if (/^(dot|circle)/.test(kind)) { const c = at(len / 3, 0); return svg('circle', { ...st, cx: c[0], cy: c[1], r: len / 3, fill: solid ? st.stroke : back }); }
    if (/^triangle/.test(kind)) return svg('path', { ...st, d: path([tip, at(len, wide), at(len, -wide)], false, true), fill: solid ? st.stroke : back });
    if (/^diamond/.test(kind)) return svg('path', { ...st, d: path([tip, at(len * 0.6, 0.45), at(len * 1.1, 0), at(len * 0.6, -0.45)], false, true), fill: solid ? st.stroke : back });
    if (/^crowfoot/.test(kind)) { const b = at(len, 0), n = [Math.cos(a + Math.PI / 2) * len * 0.5, Math.sin(a + Math.PI / 2) * len * 0.5] as Pt; return svg('path', { ...st, d: path([[tip[0] + n[0], tip[1] + n[1]], b, [tip[0] - n[0], tip[1] - n[1]]], false) }); }
    return svg('path', { ...st, d: path([at(len, wide), tip, at(len, -wide)], false) });
  };

  for (const e of live) {
    const W = num(e.width), H = num(e.height), r = num(e.roughness, 1), seed = num(e.seed, 1), round = !!e.roundness || e.strokeSharpness === 'round';
    const pts = (Array.isArray(e.points) ? e.points : []).slice(0, 100_000).map((p): Pt => [num(p?.[0]), num(p?.[1])]);
    let kids: Node[] = [];
    if (e.type === 'rectangle' || e.type === 'embeddable' || e.type === 'iframe') {
      const box: Pt[] = [[0, 0], [W, 0], [W, H], [0, H]], rad = Math.min(32, Math.min(W, H) * 0.25);
      kids = round ? shape(e, rounded(W, H, rad), rounded(W, H, rad)) : shape(e, path(box, false, true), wobble(box, false, true, r, seed));
      if (e.type !== 'rectangle' && e.link) { const t = svg('text', { x: W / 2, y: H / 2, 'text-anchor': 'middle', 'font-family': FONTS[2], 'font-size': 14, fill: '#1e1e1e' }); t.textContent = String(e.link).slice(0, 120); kids.push(t); }
    } else if (e.type === 'diamond') { const d: Pt[] = [[W / 2, 0], [W, H / 2], [W / 2, H], [0, H / 2]]; kids = shape(e, path(d, false, true), wobble(d, false, true, r, seed)); }
    else if (e.type === 'ellipse') { const o = ring(W, H); kids = shape(e, path(o, true, true), wobble(o, true, true, r, seed)); }
    else if ((e.type === 'line' || e.type === 'arrow') && pts.length > 1) {
      const a = pts[0]!, z = pts.at(-1)!, closed = e.type === 'line' && pts.length > 2 && Math.hypot(a[0] - z[0], a[1] - z[1]) < 8, smooth = round && !e.elbowed;
      kids = shape(closed ? e : { ...e, backgroundColor: 'transparent' }, path(pts, smooth, closed), wobble(pts, smooth, false, r, seed));
      const end = e.endArrowhead === undefined && e.type === 'arrow' ? 'arrow' : e.endArrowhead;
      if (typeof end === 'string') kids.push(head(end, z, pts.at(-2)!, e));
      if (typeof e.startArrowhead === 'string') kids.push(head(e.startArrowhead, a, pts[1]!, e));
    } else if (e.type === 'freedraw' || e.type === 'draw') kids = [svg('path', { d: stroke(pts, num(e.strokeWidth, 1) * 4.25, e.simulatePressure === false ? e.pressures : undefined), fill: paint(e.strokeColor, '#1e1e1e') })];
    else if (e.type === 'text') {
      const size = Math.max(1, num(e.fontSize, 20)), step = size * num(e.lineHeight, 1.25), lines = String(e.text ?? '').split(/\r?\n/).slice(0, 5000), side = e.textAlign === 'center' ? 'middle' : e.textAlign === 'right' ? 'end' : 'start';
      const t = svg('text', { 'font-family': FONTS[num(e.fontFamily, 1)] ?? HAND, 'font-size': size, fill: paint(e.strokeColor, '#1e1e1e'), 'text-anchor': side, 'xml:space': 'preserve' });
      t.style.whiteSpace = 'pre';
      lines.forEach((s, i) => { const q = svg('tspan', { x: side === 'middle' ? W / 2 : side === 'end' ? W : 0, y: i * step + step / 2 + size * 0.34 }); q.textContent = s; t.append(q); });
      kids = [t];
    } else if (e.type === 'image') {
      const src = e.fileId ? doc.files?.[e.fileId]?.dataURL : undefined;
      if (typeof src === 'string' && IMAGE.test(src)) { const [sx, sy] = [num(e.scale?.[0], 1), num(e.scale?.[1], 1)]; kids = [svg('image', { href: src, width: W, height: H, preserveAspectRatio: 'none', transform: sx < 0 || sy < 0 ? `translate(${sx < 0 ? W : 0} ${sy < 0 ? H : 0}) scale(${sx < 0 ? -1 : 1} ${sy < 0 ? -1 : 1})` : undefined })]; }
      else { missing++; kids = [svg('rect', { width: W, height: H, fill: '#e9ecef', stroke: '#adb5bd' })]; }
    } else if (e.type === 'frame' || e.type === 'magicframe') {
      const t = svg('text', { x: 0, y: -8, 'font-family': FONTS[2], 'font-size': 14, fill: '#868e96' });
      t.textContent = e.name || 'Frame';
      kids = [svg('rect', { width: W, height: H, rx: 8, fill: 'none', stroke: '#bbbbbb', 'stroke-width': 2 }), t];
    }
    if (!kids.length) continue;
    let cx = W / 2, cy = H / 2;
    if (pts.length) { const [a, b, c, d] = bounds([{ ...e, x: 0, y: 0, angle: 0, strokeWidth: 0 }]); cx = (a + c) / 2; cy = (b + d) / 2; }
    root.append(svg('g', { transform: `translate(${num(e.x)} ${num(e.y)})${num(e.angle) ? ` rotate(${(num(e.angle) * 180) / Math.PI} ${cx} ${cy})` : ''}`, opacity: e.opacity === undefined || num(e.opacity, 100) >= 100 ? undefined : num(e.opacity, 100) / 100 }, ...kids));
  }
  const kinds = new Map<string, number>();
  for (const e of live) kinds.set(e.type, (kinds.get(e.type) ?? 0) + 1);
  const links = live.filter((e) => typeof e.link === 'string' && e.link);
  ctx.facts([['Shapes', live.length.toLocaleString('en')], ['Made of', [...kinds].sort((a, b) => b[1] - a[1]).map(([k, n]) => `${n} ${k}`).join(', ')], ['Dimensions', `${Math.round(x1 - x0)} × ${Math.round(y1 - y0)}`], ['Made with', typeof doc.source === 'string' ? doc.source : ''], ['Links', links.slice(0, 20).map((e) => e.link).join('\n')], ['Text', live.filter((e) => e.type === 'text').map((e) => String(e.text ?? '').replace(/\s+/g, ' ')).join('\n').slice(0, 1500)]]);
  const words = gone.filter((e) => e.type === 'text' && e.text).map((e) => String(e.text).replace(/\s+/g, ' ').slice(0, 60));
  if (gone.length) ctx.finding('info', `${plural(gone.length, 'deleted shape is', 'deleted shapes are')} still stored in this file${words.length ? `, including the text "${words.slice(0, 3).join('", "')}"` : ''}.`);
  if (missing) ctx.finding('info', `${plural(missing, 'picture is', 'pictures are')} not stored in this file, so a grey box is shown instead.`);
  const { body } = layout(ctx);
  place(body, root as unknown as HTMLElement, w, ht, ctx.signal, 'Drawing');
};
export default render;
