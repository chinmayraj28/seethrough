import type { Renderer } from '../frame/contract';
import { h } from '../core/dom';
import { note } from '../frame/kit';
import { readDxf, type Label, type Run } from './lib/space-dxf';
import { homeFolder } from './lib/space-mesh';
import { checklist, count, cssVar, guarded, len, nice, num, painted, spaceUi, type Unit } from './lib/space-ui';

const UNITS: Record<number, Unit> = { 1: 'in', 2: 'ft', 4: 'mm', 5: 'cm', 6: 'm' };
const YEARS: Record<string, string> = { AC1006: 'R10', AC1009: 'R12', AC1012: 'R13', AC1014: 'R14', AC1015: '2000', AC1018: '2004', AC1021: '2007', AC1024: '2010', AC1027: '2013', AC1032: '2018' };
const KINDS: Record<string, string> = { LINE: 'lines', LWPOLYLINE: 'polylines', POLYLINE: 'polylines', CIRCLE: 'circles', ARC: 'arcs', TEXT: 'texts', MTEXT: 'texts', INSERT: 'block copies', HATCH: 'hatches', DIMENSION: 'dimensions', SPLINE: 'splines', ELLIPSE: 'ellipses', SOLID: 'fills', POINT: 'points', LEADER: 'leaders', '3DFACE': '3D faces' };

const render: Renderer = async (ctx) => {
  const bytes = await ctx.bytes(300 * 1024 * 1024);
  if (bytes.length > 4_000_000) { const n = note('Reading the drawing', 'This is a large file and can take a few seconds.'); ctx.root.append(n); await painted(); n.remove(); }
  const d = readDxf(bytes);
  if (ctx.signal.aborted) return;
  const unit: Unit = UNITS[d.unit] ?? '';
  const W = d.max[0] - d.min[0], H = d.max[1] - d.min[1];
  const tally = new Map<string, number>();
  for (const [k, n] of d.kinds) if (!d.skipped.has(k)) tally.set(KINDS[k] ?? k.toLowerCase(), (tally.get(KINDS[k] ?? k.toLowerCase()) ?? 0) + n);
  ctx.facts([
    ['Drawing size', `${num(W)} × ${num(H)}${unit ? ` ${unit}` : ''}`],
    ...(unit ? [] : [['Unit', 'Not stored in the file'] as [string, string]]),
    ['Contents', [...tally].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([k, n]) => `${count(n)} ${n === 1 && k.endsWith('s') ? (k === 'block copies' ? 'block copy' : k.replace(/(hatch|ellips)es$/, (_, x: string) => (x === 'hatch' ? 'hatch' : 'ellipse')).replace(/s$/, '')) : k}`).join(', ')],
    ['Layers', count(d.layers.length)],
    ...(d.blocks ? [['Blocks', count(d.blocks)] as [string, string]] : []),
    ...(d.version ? [['Version', `AutoCAD ${YEARS[d.version] ?? d.version}`] as [string, string]] : []),
    ...(d.savedBy ? [['Last saved by', d.savedBy] as [string, string]] : []),
    ...(d.skipped.size ? [['Not drawn', [...d.skipped].slice(0, 10).map(([k, n]) => `${count(n)} ${k}`).join(', ')] as [string, string]] : []),
    ...(d.paper ? [['Shown', 'The paper layout, because the model space is empty'] as [string, string]] : []),
  ]);
  if (d.cut) ctx.finding('info', 'This drawing is very large. Only the first 6 million points are drawn.');
  const home = homeFolder(bytes);
  if (home) ctx.finding('info', `The file records a folder on somebody's computer: ${home}`);

  // ---- paths in drawing units, y up, near zero
  const paths = d.runs.map((r) => {
    const p = new Path2D();
    const box = [Infinity, Infinity, -Infinity, -Infinity];
    const dots: number[] = [];
    let from = 0;
    for (const end of r.ends) {
      if (end - from === 2 && r.pts[from * 2] === r.pts[from * 2 + 2] && r.pts[from * 2 + 1] === r.pts[from * 2 + 3]) dots.push(r.pts[from * 2]!, r.pts[from * 2 + 1]!);
      for (let i = from; i < end; i++) {
        const x = r.pts[i * 2]!, y = r.pts[i * 2 + 1]!;
        if (i === from) p.moveTo(x, y); else p.lineTo(x, y);
        if (x < box[0]!) box[0] = x; if (y < box[1]!) box[1] = y; if (x > box[2]!) box[2] = x; if (y > box[3]!) box[3] = y;
      }
      from = end;
    }
    return { r, p, box, dots };
  });
  // Fills first, so that lines stay visible on top.
  paths.sort((a, b) => (b.r.fill ? 1 : 0) - (a.r.fill ? 1 : 0));
  const on = d.layers.map((l) => l.on);

  // ---- view
  const ui = spaceUi(ctx.root, 'Drawing. Arrow keys move it, plus and minus zoom, 0 fits it to the window.');
  const canvas = h('canvas');
  ui.view.append(canvas);
  const g = canvas.getContext('2d')!;
  const cx = (d.min[0] + d.max[0]) / 2 - d.origin[0], cy = (d.min[1] + d.max[1]) / 2 - d.origin[1];
  let scale = 1, x0 = 0, y0 = 0, dpr = 1, fitScale = 1, touched = false, queued = 0;
  const paint = () => { if (!queued) queued = requestAnimationFrame(() => { queued = 0; if (!ctx.signal.aborted) draw(); }); };
  const fit = () => {
    const w = ui.view.clientWidth, ht = ui.view.clientHeight, pad = Math.min(48, w * 0.08);
    fitScale = scale = Math.min((w - pad * 2) / Math.max(W, 1e-9), (ht - pad * 2 - 16) / Math.max(H, 1e-9), 1e9);
    x0 = w / 2 - cx * scale;
    y0 = ht / 2 - 8 + cy * scale;
    touched = false;
    paint();
  };
  const zoom = (k: number, px = ui.view.clientWidth / 2, py = ui.view.clientHeight / 2) => {
    const s = Math.min(Math.max(scale * k, fitScale * 0.1), fitScale * 1e5);
    x0 = px - ((px - x0) * s) / scale;
    y0 = py - ((py - y0) * s) / scale;
    scale = s;
    touched = true;
    paint();
  };

  let ink = '', paper = '';
  const shades = new Map<string, string>();
  const shade = (c: string) => { let s = shades.get(c); if (!s) shades.set(c, (s = c ? readable(c, paper) : ink)); return s; };
  const theme = () => {
    ink = cssVar('--ink');
    paper = cssVar('--paper');
    shades.clear();
    swatches.forEach((s, i) => { if (s) s.style.background = shade(d.layers[order[i]!]!.color); });
    paint();
  };

  const draw = () => {
    const w = ui.view.clientWidth, ht = ui.view.clientHeight;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.fillStyle = paper;
    g.fillRect(0, 0, canvas.width, canvas.height);
    const view = [(0 - x0) / scale, (y0 - ht) / scale, (w - x0) / scale, y0 / scale];
    g.lineJoin = g.lineCap = 'round';
    g.setTransform(scale * dpr, 0, 0, -scale * dpr, x0 * dpr, y0 * dpr);
    const width = 1.15 / scale;
    for (const { r, p, box, dots } of paths) {
      if (!on[r.layer] || box[0]! > view[2]! || box[2]! < view[0]! || box[1]! > view[3]! || box[3]! < view[1]!) continue;
      g.strokeStyle = g.fillStyle = shade(r.color);
      if (r.fill) { g.globalAlpha = r.fill === 1 ? 0.28 : 0.09; g.fill(p, 'evenodd'); g.globalAlpha = r.fill === 1 ? 0.5 : 0.35; }
      const period = r.dash.reduce((a, b) => a + b, 0) * scale;
      g.setLineDash(period > 5 && period < 4000 ? r.dash.map((v) => Math.max(v, 1.2 / scale)) : []);
      g.lineWidth = width;
      g.stroke(p);
      g.globalAlpha = 1;
      for (let i = 0; i < dots.length; i += 2) { g.beginPath(); g.arc(dots[i]!, dots[i + 1]!, 1.8 / scale, 0, 7); g.fill(); }
    }
    g.setLineDash([]);
    const font = getComputedStyle(ui.view).fontFamily;
    for (const l of d.labels) if (on[l.layer]) label(l, w, ht, font);
    // Scale bar
    const unitLen = nice(90 / scale);
    ui.legend.textContent = len(unitLen, unit) + (unit ? '' : unitLen === 1 ? ' unit' : ' units');
    ui.legend.style.borderTop = `2px solid ${ink}`;
    ui.legend.style.minWidth = `${unitLen * scale}px`;
  };
  const wrapped = new WeakMap<Label, string[]>();
  const label = (l: Label, w: number, ht: number, font: string) => {
    const px = Math.hypot(l.m[2], l.m[3]) * l.height * scale;
    if (px < 1.6) return;
    const X = l.m[4] * scale + x0, Y = y0 - l.m[5] * scale;
    const reach = px * 200;
    if (X < -reach || X > w + reach || Y < -reach || Y > ht + reach) return;
    const size = 100; // set once at a fixed size, then scaled
    const k = (l.height / size) * scale * dpr;
    g.setTransform(l.m[0] * k * l.width, -l.m[1] * k * l.width, -l.m[2] * k, l.m[3] * k, X * dpr, Y * dpr);
    g.font = `${size * 1.38}px ${font}`;
    g.fillStyle = shade(l.color);
    g.textAlign = l.ax === 0 ? 'left' : l.ax === 1 ? 'right' : 'center';
    let lines = wrapped.get(l);
    if (!lines) {
      lines = l.lines;
      if (l.wrap > 0) { const max = (l.wrap / l.height) * size; lines = lines.flatMap((s) => { const out: string[] = []; let cur = ''; for (const word of s.split(' ')) { const t = cur ? `${cur} ${word}` : word; if (cur && g.measureText(t).width > max * 1.02) { out.push(cur); cur = word; } else cur = t; } return [...out, cur]; }); }
      wrapped.set(l, lines);
    }
    const gap = size * 1.66, block = (lines.length - 1) * gap;
    // 0 baseline, 1 top, 0.5 middle, 2 bottom of the block
    const top = l.ay === 1 ? size : l.ay === 0.5 ? size / 2 - block / 2 : l.ay === 2 ? -block : 0;
    lines.forEach((s, i) => g.fillText(s, 0, top + i * gap));
  };

  // ---- layers
  const order = d.layers.map((_, i) => i).filter((i) => d.layers[i]!.count || d.runs.some((r) => r.layer === i) || d.labels.some((l) => l.layer === i)).sort((a, b) => d.layers[a]!.name.localeCompare(d.layers[b]!.name, undefined, { numeric: true })).slice(0, 2000);
  const list = checklist(order.map((i) => ({ label: d.layers[i]!.name, note: count(d.layers[i]!.count), swatch: 'transparent', on: on[i]!, change: (v) => { on[i] = v; paint(); } })));
  const swatches = list.swatches;
  const every = (v: boolean) => { order.forEach((i, k) => { on[i] = v; list.boxes[k]!.checked = v; }); paint(); };
  ui.tools.append(h('button', { class: 'btn', title: 'Show all of it again', onclick: fit }, 'Fit'), h('button', { class: 'btn', 'aria-label': 'Zoom in', onclick: () => zoom(1.5) }, '+'), h('button', { class: 'btn', 'aria-label': 'Zoom out', onclick: () => zoom(1 / 1.5) }, '\u2212'));
  ui.side('Layers', h('div', null, h('div', { class: 'space-all' }, h('button', { class: 'btn', onclick: () => every(true) }, 'All'), h('button', { class: 'btn', onclick: () => every(false) }, 'None')), list.el));
  const where = h('span', { class: 'mono dim push space-where' });
  ui.tools.append(where);

  // ---- input
  const fingers = new Map<number, [number, number]>();
  const at = (e: PointerEvent | WheelEvent): [number, number] => { const b = ui.view.getBoundingClientRect(); return [e.clientX - b.left, e.clientY - b.top]; };
  ui.view.addEventListener('pointerdown', (e) => { fingers.set(e.pointerId, at(e)); try { ui.view.setPointerCapture(e.pointerId); } catch { /* the pointer is already gone */ } });
  ui.view.addEventListener('pointermove', (e) => {
    const p = at(e), old = fingers.get(e.pointerId);
    if (e.pointerType === 'mouse') where.textContent = `${coord((p[0] - x0) / scale + d.origin[0], scale)}, ${coord((y0 - p[1]) / scale + d.origin[1], scale)}`;
    if (!old) return;
    const other = [...fingers].find(([id]) => id !== e.pointerId)?.[1];
    fingers.set(e.pointerId, p);
    if (other) {
      const k = Math.hypot(p[0] - other[0], p[1] - other[1]) / Math.max(1, Math.hypot(old[0] - other[0], old[1] - other[1]));
      zoom(k, (p[0] + other[0]) / 2, (p[1] + other[1]) / 2);
      x0 += (p[0] - old[0]) / 2; y0 += (p[1] - old[1]) / 2;
    } else { x0 += p[0] - old[0]; y0 += p[1] - old[1]; }
    touched = true;
    paint();
  });
  for (const t of ['pointerup', 'pointercancel'] as const) ui.view.addEventListener(t, (e) => { fingers.delete(e.pointerId); });
  ui.view.addEventListener('wheel', (e) => { e.preventDefault(); zoom(Math.exp(-Math.max(-60, Math.min(60, e.deltaY * (e.deltaMode ? 16 : 1))) * (e.ctrlKey ? 0.012 : 0.004)), ...at(e)); }, { passive: false });
  ui.view.addEventListener('keydown', (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const by = (x: number, y: number) => { x0 += x; y0 += y; touched = true; paint(); };
    const go: Record<string, () => void> = { ArrowLeft: () => by(60, 0), ArrowRight: () => by(-60, 0), ArrowUp: () => by(0, 60), ArrowDown: () => by(0, -60), '+': () => zoom(1.25), '=': () => zoom(1.25), '-': () => zoom(0.8), '0': fit, Home: fit };
    if (go[e.key]) { e.preventDefault(); go[e.key]!(); }
  });
  const ro = new ResizeObserver(() => {
    const w = ui.view.clientWidth, ht = ui.view.clientHeight;
    if (!w || !ht) return;
    dpr = Math.min(3, devicePixelRatio || 1);
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(ht * dpr);
    if (!touched) fit();
    draw();
  });
  window.addEventListener('themechange', theme, { signal: ctx.signal });
  ctx.signal.addEventListener('abort', () => { ro.disconnect(); cancelAnimationFrame(queued); canvas.width = canvas.height = 0; });
  theme();
  ro.observe(ui.view);
  void document.fonts?.ready.then(paint);
};

const coord = (v: number, scale: number) => v.toFixed(Math.min(6, Math.max(0, Math.ceil(Math.log10(scale) + 0.3))));

/** Moves a drawing colour towards black or white until it can be read on the paper. */
export function readable(color: string, paper: string): string {
  const parse = (s: string) => [1, 3, 5].map((i) => parseInt(s.slice(i, i + 2), 16)) as [number, number, number];
  const lum = (c: number[]) => { const f = c.map((v) => { const x = v / 255; return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }); return 0.2126 * f[0]! + 0.7152 * f[1]! + 0.0722 * f[2]!; };
  if (!/^#[0-9a-f]{6}$/i.test(color)) return color;
  const back = /^#[0-9a-f]{6}$/i.test(paper) ? lum(parse(paper)) : 1;
  const c = parse(color);
  const to = back > 0.4 ? 0 : 255;
  for (let t = 0; t <= 1; t += 0.05) {
    const m = c.map((v) => v + (to - v) * t);
    const l = lum(m);
    if ((Math.max(l, back) + 0.05) / (Math.min(l, back) + 0.05) >= 3.2) return `rgb(${m.map(Math.round).join(' ')})`;
  }
  return to ? '#fff' : '#000';
}
export type { Run };
export default guarded(render, 'This drawing is damaged, so it cannot be shown.');
