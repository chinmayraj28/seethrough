import type { Renderer } from '../frame/contract';
import { h } from '../core/dom';
import { note } from '../frame/kit';
import { num, when } from './lib/data-bin';
import { geojson, gpx, kml, measure, shp, tcx, type Feature, type GeoData, type Track } from './lib/data-geo';
import { map } from './lib/data-map';
import { dataTable, finder, kv, modes } from './lib/data-ui';
import { xmlRoot } from './lib/data-xml';
import { openZip } from './lib/unpack';

const km = (m: number) => (m >= 1000 ? `${(m / 1000).toFixed(m < 100_000 ? 2 : 0)} km` : `${Math.round(m)} m`);
const span = (ms: number) => { const s = Math.round(ms / 1000), d = Math.floor(s / 86400), h2 = Math.floor(s / 3600) % 24, m = Math.floor(s / 60) % 60; return d ? `${d} d ${h2} h` : h2 ? `${h2} h ${m} min` : m ? `${m} min ${s % 60} s` : `${s} s`; };
const KIND = { point: 'Place', line: 'Line', area: 'Area' };

/** Height along the way. Moving over it shows the values and the place on the map. */
function profile(t: Track, onAt: (i: number) => void): HTMLElement {
  const m = measure(t), n = t.ele.length, W = 1000, H = 240, NS = 'http://www.w3.org/2000/svg';
  const low = m.low, high = m.high > m.low ? m.high : m.low + 1, x = (i: number) => (m.length ? (m.along[i]! / m.length) * W : 0), y = (e: number) => H - ((e - low) / (high - low)) * (H - 20) - 6;
  const el = (tag: string, a: Record<string, string | number>) => { const e = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(a)) e.setAttribute(k, String(v)); return e; };
  let d = '';
  const step = Math.max(1, Math.floor(n / 3000));
  for (let i = 0; i < n; i += step) if (Number.isFinite(t.ele[i]!)) d += `${d ? 'L' : 'M'}${x(i).toFixed(1)} ${y(t.ele[i]!).toFixed(1)}`;
  const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, preserveAspectRatio: 'none', role: 'img', 'aria-label': `Height from ${Math.round(low)} to ${Math.round(high)} metres over ${km(m.length)}` });
  const cursor = el('line', { y1: 0, y2: H, class: 'cursor', visibility: 'hidden' });
  svg.append(el('path', { d: `${d}L${W} ${H}L0 ${H}Z`, class: 'fill' }), el('path', { d, class: 'line' }), cursor);
  const says = h('div', { class: 'dv-says mono', 'aria-live': 'polite' });
  const tell = (i: number) => {
    says.textContent = [km(m.along[i]!), Number.isFinite(t.ele[i]!) ? `${Math.round(t.ele[i]!)} m high` : '', Number.isFinite(t.time[i]!) ? when(t.time[i]!) : '', ...Object.entries(t.extra).map(([k, v]) => (Number.isFinite(v[i]!) ? `${k.toLowerCase()} ${v[i]}` : ''))].filter(Boolean).join('   ');
    cursor.setAttribute('x1', String(x(i))); cursor.setAttribute('x2', String(x(i))); cursor.setAttribute('visibility', 'visible');
    onAt(i);
  };
  let at = 0;
  const box = h('div', { class: 'dv-profile', tabindex: 0, role: 'slider', 'aria-label': 'Position along the track', 'aria-valuemin': 0, 'aria-valuemax': n - 1, 'aria-valuenow': 0 });
  box.append(svg, h('span', { class: 'top' }, `${Math.round(high)} m`), h('span', { class: 'low' }, `${Math.round(low)} m`));
  const go = (i: number) => { at = Math.max(0, Math.min(n - 1, i)); box.setAttribute('aria-valuenow', String(at)); tell(at); box.setAttribute('aria-valuetext', says.textContent ?? ''); };
  box.addEventListener('pointermove', (e) => {
    const r = svg.getBoundingClientRect(), want = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * m.length;
    let lo = 0, hi = n - 1;
    while (lo < hi) { const k = (lo + hi) >> 1; if (m.along[k]! < want) lo = k + 1; else hi = k; }
    go(lo);
  });
  box.addEventListener('keydown', (e) => { const s = Math.max(1, Math.round(n / 100)), k = { ArrowRight: s, ArrowLeft: -s, Home: -n, End: n }[e.key]; if (k) { e.preventDefault(); go(at + k); } });
  return h('div', { class: 'dv-height' }, box, says);
}

const render: Renderer = async (ctx) => {
  let d: GeoData;
  const head = new Uint8Array(await ctx.file.slice(0, 4).arrayBuffer());
  const xml = (text: string): GeoData => { const r = xmlRoot(text), n = r.localName; if (n === 'gpx') return gpx(r); if (n === 'TrainingCenterDatabase') return tcx(r); if (n === 'kml' || r.getElementsByTagNameNS('*', 'Placemark').length) return kml(r); throw new Error('No map data was found in this file.'); };
  if (head[0] === 0 && head[2] === 0x27) d = shp(await ctx.bytes());
  else if (head[0] === 0x50 && head[1] === 0x4b) {
    const zip = await openZip(ctx.file), e = zip.entries.find((x) => /^[^/]*\.kml$/i.test(x.path)) ?? zip.entries.find((x) => /\.kml$/i.test(x.path));
    if (!e) throw new Error('No map was found in this KMZ file.');
    d = xml(new TextDecoder().decode(await e.read()));
    d.format = 'KMZ (zipped KML)';
    const other = zip.entries.filter((x) => !x.dir && x !== e).length;
    if (other) d.rows.push(['Other files inside', num(other)]);
  } else { const text = await ctx.text(); d = /^\s*[[{]/.test(text) ? geojson(text) : /^\s*</.test(text) ? xml(text) : (() => { throw new Error('No map data was found in this file.'); })(); }
  if (ctx.signal.aborted) return;

  const f = d.features, count = (k: Feature['kind']) => f.filter((x) => x.kind === k).length;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, points = 0;
  for (const x of f) { x0 = Math.min(x0, x.box[0]); y0 = Math.min(y0, x.box[1]); x1 = Math.max(x1, x.box[2]); y1 = Math.max(y1, x.box[3]); for (const p of x.parts) points += p.length / 2; }
  const degrees = !f.length || (x0 >= -360 && x1 <= 360 && y0 >= -90.01 && y1 <= 90.01);
  ctx.facts([['Format', d.format], ['Places', count('point') ? num(count('point')) : ''], ['Lines', count('line') ? num(count('line')) : ''], ['Areas', count('area') ? num(count('area')) : ''], ['Points in all', num(points)], ...d.rows.filter(([, v]) => v), ...(f.length && degrees ? [['South-west corner', `${y0.toFixed(5)}, ${x0.toFixed(5)}`], ['North-east corner', `${y1.toFixed(5)}, ${x1.toFixed(5)}`]] as [string, string][] : [])]);
  for (const [l, t] of d.notes) ctx.finding(l, t);
  if (!degrees) ctx.finding('info', 'The positions are in a local grid instead of latitude and longitude, so the map shows shapes but not where on Earth they are.');
  const main = d.tracks.reduce<Track | null>((a, t) => (!a || t.ele.length > a.ele.length ? t : a), null);
  if (d.tracks.length) {
    const ms = d.tracks.map(measure), sum = (k: 'length' | 'up' | 'down' | 'moving') => ms.reduce((n, m) => n + m[k], 0), from = Math.min(...ms.map((m) => m.from).filter(Number.isFinite)), to = Math.max(...ms.map((m) => m.to).filter(Number.isFinite)), high = Math.max(...ms.map((m) => m.high)), low = Math.min(...ms.map((m) => m.low));
    const len = sum('length'), mov = sum('moving'), hr = d.tracks.flatMap((t) => Array.from(t.extra['Heart rate'] ?? [])).filter(Number.isFinite);
    ctx.facts([['Distance', km(len)], ['Started', Number.isFinite(from) ? when(from) : ''], ['Took', to > from ? span(to - from) : ''], ['Moving', mov ? span(mov * 1000) : ''], ['Average speed', mov ? `${((len / mov) * 3.6).toFixed(1)} km/h while moving` : ''], ...(Number.isFinite(high) ? [['Climbed', `${num(Math.round(sum('up')))} m`], ['Descended', `${num(Math.round(sum('down')))} m`], ['Highest and lowest', `${Math.round(high)} m, ${Math.round(low)} m`]] as [string, string][] : []), ['Average heart rate', hr.length ? `${Math.round(hr.reduce((a, b) => a + b, 0) / hr.length)} per minute` : '']]);
    if (Number.isFinite(from)) ctx.finding('info', 'This track records where someone was and at what time, including where they started.');
  }
  if (!f.length) { ctx.root.append(note('Nothing to draw', d.notes[0]?.[1] ?? 'This file is valid but has no places, lines or areas in it.')); return; }

  const foot = h('div', { class: 'dv-foot', hidden: true, 'aria-live': 'polite' });
  const pick = (i: number) => {
    const x = f[i];
    foot.hidden = !x;
    if (x) foot.replaceChildren(h('div', { class: 'dv-about' }, h('b', null, x.name || KIND[x.kind]), kv([...x.props.filter(([, v]) => v && v !== x.name), ['Position', x.kind === 'point' && x.parts[0]!.length === 2 ? `${x.parts[0]![1]}, ${x.parts[0]![0]}` : ''], ['Points', x.kind === 'point' ? '' : num(x.parts.reduce((n, p) => n + p.length / 2, 0))]])));
  };
  const m = map(f, { degrees, signal: ctx.signal, onPick: pick });
  const shape = h('select', { class: 'field', 'aria-label': 'Map projection' }, h('option', { value: 'm' }, 'Mercator'), h('option', { value: 'e' }, 'Equirectangular'));
  shape.onchange = () => m.project(shape.value === 'm');
  const height = main && Number.isFinite(measure(main).high) && main.ele.length > 1 ? profile(main, (i) => m.mark(main.xy[i * 2]!, main.xy[i * 2 + 1]!)) : null;
  const page = h('div', { class: 'dv-under' }, h('div', { class: 'dv-main' }, m), foot, height);
  const cols = [...new Set(f.slice(0, 500).flatMap((x) => x.props.filter(([, v]) => v !== x.name).map(([k]) => k)))].slice(0, 100);
  const rows = (i: number) => { const x = f[i]!, p = new Map(x.props); return [x.name, KIND[x.kind], ...cols.map((c) => { const v = p.get(c) ?? ''; return v !== '' && /^-?\d+(\.\d+)?$/.test(v) ? { text: v, num: true } : v; })]; };
  const root = modes([['Map', () => page], ['List', () => {
    const t = dataTable({ columns: ['Name', 'Kind', ...cols], rows: f.length, row: rows, tools: finder(async (q, from) => { const s = q.toLowerCase(); return f.findIndex((x, i) => i >= from && (x.name.toLowerCase().includes(s) || x.props.some(([, v]) => v.toLowerCase().includes(s)))); }, (i) => t.jump(i)),
      about: (i) => h('div', { class: 'dv-about' }, h('b', null, f[i]!.name || `${KIND[f[i]!.kind]} ${num(i + 1)}`), kv(f[i]!.props), h('button', { class: 'btn', onclick: () => { root.querySelector<HTMLButtonElement>('.tools button')!.click(); requestAnimationFrame(() => { m.select(i, true); pick(i); }); } }, 'Show on the map')) });
    return t;
  }]], degrees ? [shape] : []);
  ctx.root.append(root);
};

export default render;
