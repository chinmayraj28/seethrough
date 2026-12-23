import { h } from '../../core/dom';
import { merc, metres, round, unmerc, type Feature } from './data-geo';

export interface MapView extends HTMLElement { select(i: number, show?: boolean): void; project(mercator: boolean): void; mark(x: number, y: number): void }

/** A map drawn on a canvas. There are no background tiles, because nothing may be loaded. */
export function map(features: Feature[], o: { degrees: boolean; signal: AbortSignal; onPick: (i: number) => void }): MapView {
  const c = h('canvas', { class: 'dv-map', tabindex: 0, role: 'application', 'aria-label': 'Map. Arrow keys move it, plus and minus zoom.' });
  const tip = h('div', { class: 'dv-tip', hidden: true });
  const btn = (label: string, text: string, f: () => void) => h('button', { class: 'btn', 'aria-label': label, title: label, onclick: f }, text);
  const el = h('div', { class: 'dv-mapbox' }, c, tip, h('div', { class: 'zoom' }, btn('Zoom out', '−', () => zoom(1 / 1.5)), btn('Fit everything', 'Fit', () => fit()), btn('Zoom in', '+', () => zoom(1.5)))) as unknown as MapView;
  const g = c.getContext('2d')!;
  let flat = !o.degrees, W = 0, H = 0, k = 1, cx = 0, cy = 0, on = -1, over = -1, pin: [number, number] | null = null, queued = false, ready = false;
  const Y = (y: number) => (flat ? y : merc(y)), back = (v: number) => (flat ? v : unmerc(v));
  const sx = (x: number) => (x - cx) * k + W / 2, sy = (y: number) => H / 2 - (Y(y) - cy) * k;
  const total = features.reduce((n, f) => n + f.parts.reduce((m, p) => m + p.length / 2, 0), 0);

  const whole = (fs: Feature[]) => { const b = [Infinity, Infinity, -Infinity, -Infinity]; for (const f of fs) { b[0] = Math.min(b[0]!, f.box[0]); b[1] = Math.min(b[1]!, f.box[1]); b[2] = Math.max(b[2]!, f.box[2]); b[3] = Math.max(b[3]!, f.box[3]); } return b as [number, number, number, number]; };
  const fit = (box = whole(features)) => {
    if (!W || !H) return;
    if (!Number.isFinite(box[0])) box = [-180, -80, 180, 80];
    const least = o.degrees ? 0.002 : 1e-9, w = Math.max(box[2] - box[0], least), t = Math.max(Y(box[3]) - Y(box[1]), least);
    k = Math.min((W - 80) / w, (H - 90) / t);
    cx = (box[0] + box[2]) / 2;
    cy = (Y(box[1]) + Y(box[3])) / 2;
    draw();
  };
  const zoom = (z: number, px = W / 2, py = H / 2) => {
    const x = cx + (px - W / 2) / k, y = cy - (py - H / 2) / k;
    k = Math.min(o.degrees ? 3e7 : 1e12, Math.max(o.degrees ? 0.3 : 1e-12, k * z));
    cx = x - (px - W / 2) / k;
    cy = y + (py - H / 2) / k;
    draw();
  };
  const css = (n: string) => getComputedStyle(c).getPropertyValue(n).trim();

  const trace = (f: Feature) => {
    g.beginPath();
    for (const p of f.parts) {
      let lx = NaN, ly = NaN;
      for (let i = 0; i + 1 < p.length; i += 2) {
        const x = sx(p[i]!), y = sy(p[i + 1]!);
        if (Number.isNaN(x + y)) { lx = NaN; continue; }
        // Points closer than half a pixel to the last one cannot be seen.
        if (Math.abs(x - lx) < 0.5 && Math.abs(y - ly) < 0.5 && i + 3 < p.length) continue;
        if (Number.isNaN(lx)) g.moveTo(x, y); else g.lineTo(x, y);
        lx = x; ly = y;
      }
      if (f.kind === 'area') g.closePath();
    }
  };
  const dots = (f: Feature, r: number) => {
    g.beginPath();
    for (const p of f.parts) for (let i = 0; i + 1 < p.length; i += 2) { const x = sx(p[i]!), y = sy(p[i + 1]!); if (x > -9 && y > -9 && x < W + 9 && y < H + 9) { g.moveTo(x + r, y); g.arc(x, y, r, 0, 7); } }
  };
  const paint = () => {
    queued = false;
    if (!W) return;
    const d = devicePixelRatio || 1;
    if (c.width !== Math.round(W * d) || c.height !== Math.round(H * d)) { c.width = Math.round(W * d); c.height = Math.round(H * d); }
    g.setTransform(d, 0, 0, d, 0, 0);
    const ink = css('--ink'), dim = css('--ink-2'), line = css('--line'), blue = css('--blue'), red = css('--red'), card = css('--card');
    g.clearRect(0, 0, W, H);
    g.lineJoin = g.lineCap = 'round';
    g.font = `12px ${css('--sans')}`;
    // The grid of latitudes and longitudes.
    const x0 = cx - W / 2 / k, x1 = cx + W / 2 / k, v0 = cy - H / 2 / k, v1 = cy + H / 2 / k;
    let step = round((x1 - x0) / 4);
    if (o.degrees) step = [30, 15, 10, 5, 2, 1, 0.5, 0.2, 0.1, 0.05, 0.02, 0.01, 0.005, 0.002, 0.001, 0.0005, 0.0002, 0.0001].find((s) => s <= (x1 - x0) / 3) ?? step;
    const ys = o.degrees ? [Math.max(-90, back(v0)), Math.min(90, back(v1))] : [v0, v1], xs = o.degrees ? [Math.max(-180, x0), Math.min(180, x1)] : [x0, x1];
    const places = Math.max(0, Math.ceil(-Math.log10(step) - 1e-9)) + (o.degrees && [0.5, 0.05, 0.005, 0.0005].includes(step) ? 0 : 0);
    const deg = (v: number, a: string, b: string) => (o.degrees ? `${Math.abs(v).toFixed(places)}°${Math.abs(v) < 1e-9 ? '' : v < 0 ? b : a}` : v.toLocaleString('en', { maximumFractionDigits: places }));
    g.strokeStyle = line;
    g.lineWidth = 1;
    const labels: [string, number, number][] = [];
    g.beginPath();
    for (let i = Math.ceil(xs[0]! / step - 1e-9); i * step <= xs[1]! + 1e-9 && labels.length < 100; i++) { const x = Math.round(sx(i * step)) + 0.5; g.moveTo(x, Math.max(0, sy(ys[1]!))); g.lineTo(x, Math.min(H, sy(ys[0]!))); labels.push([deg(i * step, 'E', 'W'), x + 4, 14]); }
    for (let i = Math.ceil(ys[0]! / step - 1e-9); i * step <= ys[1]! + 1e-9 && labels.length < 200; i++) { const y = Math.round(sy(i * step)) + 0.5; g.moveTo(Math.max(0, sx(xs[0]!)), y); g.lineTo(Math.min(W, sx(xs[1]!)), y); if (y > 30 && y < H - 44) labels.push([deg(i * step, 'N', 'S'), 6, y - 4]); }
    g.stroke();
    const seen = (f: Feature) => f.box[2] >= x0 && f.box[0] <= x1 && Y(f.box[3]) >= v0 && Y(f.box[1]) <= v1;
    const order: Feature['kind'][] = ['area', 'line', 'point'];
    for (const kind of order) for (const f of features) {
      if (f.kind !== kind || !seen(f)) continue;
      if (kind === 'point') { dots(f, total > 5000 ? 2 : 4); g.fillStyle = blue; g.fill(); if (total <= 5000) { g.strokeStyle = card; g.lineWidth = 1; g.stroke(); } continue; }
      // A shape smaller than a pixel is a dot.
      if ((f.box[2] - f.box[0]) * k < 1 && (Y(f.box[3]) - Y(f.box[1])) * k < 1) { g.fillStyle = blue; g.fillRect(sx(f.box[0]), sy(f.box[1]), 1, 1); continue; }
      trace(f);
      if (kind === 'area') { g.globalAlpha = 0.14; g.fillStyle = blue; g.fill('evenodd'); g.globalAlpha = 1; }
      g.strokeStyle = blue;
      g.lineWidth = kind === 'line' ? (features.length > 500 ? 1 : 2) : 1;
      g.stroke();
    }
    for (const [i, w] of [[over, 2.5], [on, 3.5]] as const) {
      const f = features[i];
      if (!f) continue;
      if (f.kind === 'point') { dots(f, w * 2); g.fillStyle = i === on ? red : ink; g.fill(); } else { trace(f); g.strokeStyle = i === on ? red : ink; g.lineWidth = w; g.stroke(); }
    }
    if (pin) { g.beginPath(); g.arc(sx(pin[0]), sy(pin[1]), 6, 0, 7); g.fillStyle = red; g.fill(); g.strokeStyle = card; g.lineWidth = 2; g.stroke(); }
    g.fillStyle = dim;
    g.lineWidth = 3;
    g.strokeStyle = css('--paper');
    for (const [t, x, y] of labels) { g.strokeText(t, x, y); g.fillText(t, x, y); }
    // The scale bar is right at the middle of the map.
    const mid = back(cy), per = o.degrees ? metres(cx, mid, cx + Math.min(1, 100 / k), mid) / (Math.min(1, 100 / k) * k) : 1 / k;
    if (Number.isFinite(per) && per > 0) {
      const m = round(per * 140), px = m / per, x = 16, y = H - 18;
      const t = o.degrees ? (m >= 1000 ? `${(m / 1000).toLocaleString('en')} km` : `${m} m`) : `${m.toLocaleString('en', { maximumFractionDigits: 6 })} units`;
      const bar = () => { g.beginPath(); g.moveTo(x, y - 5); g.lineTo(x, y); g.lineTo(x + px, y); g.lineTo(x + px, y - 5); g.stroke(); };
      g.lineWidth = 5; bar(); g.lineWidth = 3; g.strokeText(t, x + 6, y - 8);
      g.strokeStyle = ink; g.lineWidth = 1.5; bar(); g.fillStyle = ink; g.fillText(t, x + 6, y - 8);
    }
  };
  const draw = () => { if (!queued) { queued = true; requestAnimationFrame(paint); } };

  /** The feature under a point on the screen: points first, then lines, then the smallest area. */
  const hit = (px: number, py: number): number => {
    const x = cx + (px - W / 2) / k, v = cy - (py - H / 2) / k, near = 8 / k;
    let best = -1, d = 8, area = -1, small = Infinity;
    const until = performance.now() + 60;
    for (let i = features.length - 1; i >= 0; i--) {
      const f = features[i]!, b = f.box;
      if (x < b[0] - near || x > b[2] + near || v < Y(b[1]) - near || v > Y(b[3]) + near) continue;
      let inside = false;
      for (const p of f.parts) {
        const n = p.length;
        let ax = NaN, ay = NaN;
        for (let j = 0; j + 1 < n; j += 2) {
          const bx = sx(p[j]!), by = sy(p[j + 1]!);
          if (f.kind === 'point') { const q = Math.hypot(bx - px, by - py) - 4; if (q < d) { d = q; best = i; } } else if (!Number.isNaN(ax)) {
            const l = (bx - ax) ** 2 + (by - ay) ** 2, t = l ? Math.max(0, Math.min(1, ((px - ax) * (bx - ax) + (py - ay) * (by - ay)) / l)) : 0;
            if (f.kind === 'line') { const q = Math.hypot(ax + t * (bx - ax) - px, ay + t * (by - ay) - py); if (q < d) { d = q; best = i; } } else if (ay > py !== by > py && px < ((bx - ax) * (py - ay)) / (by - ay) + ax) inside = !inside;
          }
          ax = bx; ay = by;
        }
        if (f.kind === 'area' && n > 4) { const bx = sx(p[0]!), by = sy(p[1]!); if (ay > py !== by > py && px < ((bx - ax) * (py - ay)) / (by - ay) + ax) inside = !inside; }
      }
      const s = (b[2] - b[0]) * (b[3] - b[1]);
      if (inside && s < small) { small = s; area = i; }
      if (performance.now() > until) break;
    }
    return best >= 0 ? best : area;
  };

  const ptr = new Map<number, [number, number]>();
  let moved = 0;
  const at = (e: MouseEvent): [number, number] => { const r = c.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  const hover = (p: [number, number] | null) => {
    const i = p ? hit(...p) : -1, f = features[i];
    if (i !== over) { over = i; draw(); }
    c.style.cursor = f ? 'pointer' : 'grab';
    tip.hidden = !p;
    if (!p) return;
    const x = cx + (p[0] - W / 2) / k, y = back(cy - (p[1] - H / 2) / k);
    tip.textContent = `${f ? `${f.name || { point: 'Place', line: 'Line', area: 'Area' }[f.kind]}  ` : ''}${o.degrees ? (Math.abs(x) <= 180 && Math.abs(y) <= 90 ? `${y.toFixed(5)}, ${x.toFixed(5)}` : '') : `${x.toLocaleString('en', { maximumFractionDigits: 2 })}, ${y.toLocaleString('en', { maximumFractionDigits: 2 })}`}`;
  };
  c.addEventListener('pointerdown', (e) => { c.setPointerCapture(e.pointerId); ptr.set(e.pointerId, at(e)); if (ptr.size === 1) moved = 0; });
  c.addEventListener('pointermove', (e) => {
    const p = ptr.get(e.pointerId), n = at(e);
    if (!p) { if (e.pointerType === 'mouse') hover(n); return; }
    if (ptr.size === 1) { cx -= (n[0] - p[0]) / k; cy += (n[1] - p[1]) / k; draw(); } else {
      const q = [...ptr].find(([id]) => id !== e.pointerId)![1], d0 = Math.hypot(p[0] - q[0], p[1] - q[1]), d1 = Math.hypot(n[0] - q[0], n[1] - q[1]);
      if (d0 > 0) zoom(d1 / d0, (n[0] + q[0]) / 2, (n[1] + q[1]) / 2);
    }
    moved += Math.hypot(n[0] - p[0], n[1] - p[1]);
    ptr.set(e.pointerId, n);
  });
  c.addEventListener('pointerup', (e) => { ptr.delete(e.pointerId); if (moved < 5 && !ptr.size) { on = hit(...at(e)); o.onPick(on); draw(); } });
  c.addEventListener('pointercancel', (e) => void ptr.delete(e.pointerId));
  c.addEventListener('pointerleave', () => hover(null));
  c.addEventListener('wheel', (e) => { e.preventDefault(); zoom(Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.002)), ...at(e)); }, { passive: false });
  c.addEventListener('dblclick', (e) => zoom(2, ...at(e)));
  c.addEventListener('keydown', (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const s = 60 / k, f: Record<string, () => void> = { '+': () => zoom(1.5), '=': () => zoom(1.5), '-': () => zoom(1 / 1.5), '0': () => fit(), ArrowLeft: () => { cx -= s; }, ArrowRight: () => { cx += s; }, ArrowUp: () => { cy += s; }, ArrowDown: () => { cy -= s; } };
    if (!f[e.key]) return;
    e.preventDefault();
    f[e.key]!();
    draw();
  });
  const ro = new ResizeObserver(() => { W = c.clientWidth; H = c.clientHeight; if (!ready && W && H) { ready = true; fit(); } draw(); });
  ro.observe(c);
  const dark = matchMedia('(prefers-color-scheme: dark)');
  dark.addEventListener('change', draw, { signal: o.signal });
  o.signal.addEventListener('abort', () => ro.disconnect());
  el.select = (i, show = false) => { on = i; const f = features[i]; if (show && f) { const [a, b, q, e] = f.box, m = o.degrees ? 0.01 : 0, was = k; fit([a - m, b - m, q + m, e + m]); if (f.kind === 'point') { k = Math.min(k, Math.max(was, k / 8)); } } draw(); };
  el.project = (m) => { const y = back(cy); flat = !m; cy = Y(y); draw(); };
  el.mark = (x, y) => { pin = [x, y]; draw(); };
  return el;
}
