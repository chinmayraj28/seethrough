import { Reader } from './data-bin';

// Map data as one list of features. A part is x, y pairs in one flat array.

export type Kind = 'point' | 'line' | 'area';
export interface Feature { kind: Kind; parts: Float64Array[]; name: string; props: [string, string][]; box: [number, number, number, number] }
export interface Track { name: string; xy: Float64Array; ele: Float64Array; time: Float64Array; extra: Record<string, Float64Array> }
export interface GeoData { features: Feature[]; tracks: Track[]; rows: [string, string][]; notes: ['info' | 'warn' | 'danger', string][]; format: string }

const MAX = 500_000;
const empty = (format: string): GeoData => ({ features: [], tracks: [], rows: [], notes: [], format });
const say = (v: unknown): string => (v === null || v === undefined ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v));

export function feature(kind: Kind, parts: Float64Array[], name = '', props: [string, string][] = []): Feature | null {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of parts) for (let i = 0; i + 1 < p.length; i += 2) { const x = p[i]!, y = p[i + 1]!; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  return Number.isFinite(x0 + y0 + x1 + y1) ? { kind, parts, name, props, box: [x0, y0, x1, y1] } : null;
}

// ---- GeoJSON and TopoJSON

type J = Record<string, unknown>;
const flat = (line: unknown): Float64Array => {
  if (!Array.isArray(line)) return new Float64Array();
  const out = new Float64Array(line.length * 2);
  for (let i = 0; i < line.length; i++) { const p = line[i] as number[]; out[i * 2] = Number(p?.[0]); out[i * 2 + 1] = Number(p?.[1]); }
  return out;
};
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

/** Turns one geometry into features. Collections become several. */
function shapes(g: J | null, name: string, props: [string, string][], out: (Feature | null)[], deep = 0): number {
  if (!g || typeof g !== 'object' || deep > 20) return 0;
  const c = g['coordinates'], add = (k: Kind, p: Float64Array[]) => out.push(feature(k, p, name, props));
  switch (g['type']) {
    case 'Point': add('point', [flat([c])]); return 1;
    case 'MultiPoint': add('point', [flat(c)]); return 1;
    case 'LineString': add('line', [flat(c)]); return 1;
    case 'MultiLineString': add('line', list(c).map(flat)); return 1;
    case 'Polygon': add('area', list(c).map(flat)); return 1;
    case 'MultiPolygon': add('area', list(c).flatMap((p) => list(p).map(flat))); return 1;
    case 'GeometryCollection': return list(g['geometries']).reduce<number>((n, x) => n + shapes(x as J, name, props, out, deep + 1), 0);
  }
  return 0;
}
const NAME = /^(name|title|name_en|name_long|label|id)$/i;
const named = (p: J | null | undefined, id: unknown): [string, [string, string][]] => {
  const props = p && typeof p === 'object' ? Object.entries(p).slice(0, 300).map(([k, v]): [string, string] => [k, say(v)]) : [];
  if (id !== undefined && id !== null) props.unshift(['id', say(id)]);
  return [props.filter(([k]) => NAME.test(k)).sort((a, b) => +/^id$/i.test(a[0]) - +/^id$/i.test(b[0]))[0]?.[1] ?? '', props];
};

export function geojson(text: string): GeoData {
  let j: J;
  try { j = JSON.parse(text.replace(/^\ufeff/, '')) as J; } catch { throw new Error('This map file is not valid JSON. It may be cut short.'); }
  if (!j || typeof j !== 'object') throw new Error('This JSON file has no map data in it.');
  if (j['type'] === 'Topology') return topojson(j);
  const d = empty('GeoJSON'), out: (Feature | null)[] = [];
  const all = j['type'] === 'FeatureCollection' ? list(j['features']) : [j];
  let none = 0;
  for (const f of all as J[]) {
    if (out.length >= MAX) { d.notes.push(['info', 'Only the first 500,000 features are shown.']); break; }
    const isF = f?.['type'] === 'Feature', [name, props] = named(isF ? (f['properties'] as J) : null, isF ? f['id'] : undefined);
    if (!shapes((isF ? f['geometry'] : f) as J, name, props, out)) none++;
  }
  d.features = out.filter((f) => f !== null);
  if (!d.features.length && !all.length) return d;
  if (!d.features.length) throw new Error('No places, lines or areas were found in this file.');
  if (none) d.rows.push(['Without a place', String(none)]);
  const crs = ((j['crs'] as J | undefined)?.['properties'] as J | undefined)?.['name'];
  if (crs) d.rows.push(['Coordinate system', say(crs)]);
  return d;
}

function topojson(j: J): GeoData {
  const d = empty('TopoJSON'), t = j['transform'] as { scale?: number[]; translate?: number[] } | undefined;
  const [kx, ky] = t?.scale ?? [1, 1], [tx, ty] = t?.translate ?? [0, 0];
  const arcs = list(j['arcs']).map((a) => {
    const out = new Float64Array(list(a).length * 2);
    let x = 0, y = 0;
    list(a).forEach((p, i) => { const q = p as number[]; if (t) { x += q[0]!; y += q[1]!; out[i * 2] = x * kx! + tx!; out[i * 2 + 1] = y * ky! + ty!; } else { out[i * 2] = q[0]!; out[i * 2 + 1] = q[1]!; } });
    return out;
  });
  const join = (ids: unknown): Float64Array => {
    const out: number[] = [];
    for (const n of list(ids) as number[]) {
      const a = arcs[n < 0 ? ~n : n];
      if (!a) continue;
      const skip = out.length ? 1 : 0, c = a.length / 2;
      for (let i = skip; i < c; i++) { const k = n < 0 ? c - 1 - i : i; out.push(a[k * 2]!, a[k * 2 + 1]!); }
    }
    return Float64Array.from(out);
  };
  const point = (p: unknown) => { const q = p as number[]; return [q[0]! * kx! + tx!, q[1]! * ky! + ty!]; };
  const out: (Feature | null)[] = [];
  const walk = (g: J, layer: string, deep: number) => {
    if (!g || deep > 20 || out.length > MAX) return;
    if (g['type'] === 'GeometryCollection') { for (const x of list(g['geometries'])) walk(x as J, layer, deep + 1); return; }
    const [name, props] = named(g['properties'] as J, g['id']);
    props.push(['layer', layer]);
    const a = g['arcs'], c = g['coordinates'], add = (k: Kind, p: Float64Array[]) => out.push(feature(k, p, name, props));
    switch (g['type']) {
      case 'Point': add('point', [Float64Array.from(point(c))]); break;
      case 'MultiPoint': add('point', [Float64Array.from(list(c).flatMap(point))]); break;
      case 'LineString': add('line', [join(a)]); break;
      case 'MultiLineString': add('line', list(a).map(join)); break;
      case 'Polygon': add('area', list(a).map(join)); break;
      case 'MultiPolygon': add('area', list(a).flatMap((p) => list(p).map(join))); break;
    }
  };
  const objects = Object.entries((j['objects'] as J) ?? {});
  for (const [k, o] of objects) walk(o as J, k, 0);
  d.features = out.filter((f) => f !== null);
  if (!d.features.length) throw new Error('No places, lines or areas were found in this file.');
  d.rows.push(['Layers', objects.map(([k]) => k).join(', ')], ['Shared lines', arcs.length.toLocaleString('en')]);
  return d;
}

// ---- GPX, TCX and KML

const kids = (e: Element, n: string) => Array.from(e.children).filter((c) => c.localName === n);
const kid = (e: Element | undefined, n: string) => (e ? Array.from(e.children).find((c) => c.localName === n) : undefined);
const text = (e: Element | undefined, n: string) => kid(e, n)?.textContent?.trim() ?? '';
const all = (e: Element, n: string) => Array.from(e.getElementsByTagNameNS('*', n));

export function track(name: string, pts: { x: number; y: number; ele: number; time: number; extra?: Record<string, number> }[]): Track {
  const good = pts.filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y)), n = good.length;
  const t: Track = { name, xy: new Float64Array(n * 2), ele: new Float64Array(n), time: new Float64Array(n), extra: {} };
  good.forEach((p, i) => { t.xy[i * 2] = p.x; t.xy[i * 2 + 1] = p.y; t.ele[i] = p.ele; t.time[i] = p.time; for (const [k, v] of Object.entries(p.extra ?? {})) if (Number.isFinite(v)) (t.extra[k] ??= new Float64Array(n).fill(NaN))[i] = v; });
  return t;
}

export function gpx(root: Element): GeoData {
  const d = empty('GPX'), out: (Feature | null)[] = [], numb = (s: string) => (s ? Number(s) : NaN);
  const pt = (e: Element) => {
    const extra: Record<string, number> = {}, x = kid(e, 'extensions');
    if (x) for (const [k, l] of [['hr', 'Heart rate'], ['cad', 'Cadence'], ['atemp', 'Temperature'], ['power', 'Power']] as const) { const v = all(x, k)[0]?.textContent; if (v) extra[l] = Number(v); }
    return { x: numb(e.getAttribute('lon') ?? ''), y: numb(e.getAttribute('lat') ?? ''), ele: numb(text(e, 'ele')), time: Date.parse(text(e, 'time')), extra };
  };
  const props = (e: Element): [string, string][] => ['desc', 'cmt', 'type', 'sym', 'ele', 'time'].map((k): [string, string] => [{ desc: 'Description', cmt: 'Comment', type: 'Type', sym: 'Symbol', ele: 'Height', time: 'Time' }[k]!, text(e, k)]).filter(([, v]) => v);
  for (const [tag, seg] of [['trk', 'trkseg'], ['rte', '']] as const) for (const e of kids(root, tag)) {
    const name = text(e, 'name') || (tag === 'trk' ? 'Track' : 'Route'), parts: Float64Array[] = [];
    for (const s of seg ? kids(e, seg) : [e]) { const t = track(name, kids(s, seg ? 'trkpt' : 'rtept').map(pt)); if (t.ele.length) { d.tracks.push(t); parts.push(t.xy); } }
    out.push(feature('line', parts, name, [['Kind', tag === 'trk' ? 'Recorded track' : 'Planned route'], ...props(e)]));
  }
  for (const e of kids(root, 'wpt')) { const p = pt(e); out.push(feature('point', [Float64Array.of(p.x, p.y)], text(e, 'name'), props(e))); }
  d.features = out.filter((f) => f !== null);
  d.rows.push(['Made with', root.getAttribute('creator') ?? '']);
  return d;
}

export function tcx(root: Element): GeoData {
  const d = empty('Training log (TCX)'), out: (Feature | null)[] = [];
  let cal = 0, sport = '';
  for (const a of [...all(root, 'Activity'), ...all(root, 'Course')]) {
    sport ||= a.getAttribute('Sport') ?? '';
    const name = text(a, 'Name') || text(a, 'Id') || a.getAttribute('Sport') || 'Activity', laps = all(a, 'Lap');
    for (const l of laps) cal += Number(text(l, 'Calories')) || 0;
    const pts = all(a, 'Trackpoint').map((p) => { const w = kid(p, 'Position'), extra: Record<string, number> = {}, hr = text(kid(p, 'HeartRateBpm'), 'Value'), c = text(p, 'Cadence'); if (hr) extra['Heart rate'] = +hr; if (c) extra['Cadence'] = +c; const lat = text(w, 'LatitudeDegrees'), lon = text(w, 'LongitudeDegrees'), e = text(p, 'AltitudeMeters'); return { x: lon ? +lon : NaN, y: lat ? +lat : NaN, ele: e ? +e : NaN, time: Date.parse(text(p, 'Time')), extra }; });
    const t = track(name, pts);
    if (t.ele.length) { d.tracks.push(t); out.push(feature('line', [t.xy], name, [['Sport', a.getAttribute('Sport') ?? ''], ['Laps', String(laps.length || '')], ['Notes', text(a, 'Notes')]])); }
  }
  d.features = out.filter((f) => f !== null);
  if (!d.features.length) d.notes.push(['info', 'This activity has no positions, so there is nothing to draw on the map.']);
  d.rows.push(['Sport', sport], ['Calories', cal ? cal.toLocaleString('en') : '']);
  return d;
}

const strip = (html: string) => (/<[a-z!]/i.test(html) ? (new DOMParser().parseFromString(html, 'text/html').body.textContent ?? '') : html).replace(/\s+/g, ' ').trim().slice(0, 3000);
export function kml(root: Element): GeoData {
  const d = empty('KML'), out: (Feature | null)[] = [];
  const coords = (e: Element | undefined): Float64Array => Float64Array.from((e?.textContent ?? '').trim().split(/\s+/).filter(Boolean).flatMap((t) => { const [x, y] = t.split(','); return [x ? +x : NaN, y ? +y : NaN]; }));
  let photos = 0;
  for (const p of all(root, 'Placemark')) {
    if (out.length >= MAX) break;
    const name = text(p, 'name'), props: [string, string][] = [], say2 = strip(text(p, 'description'));
    if (say2) props.push(['Description', say2]);
    for (const [k, l] of [['address', 'Address'], ['phoneNumber', 'Phone']] as const) if (text(p, k)) props.push([l, text(p, k)]);
    const folder: string[] = [];
    for (let e = p.parentElement; e; e = e.parentElement) if (e.localName === 'Folder' && text(e, 'name')) folder.unshift(text(e, 'name'));
    if (folder.length) props.push(['Folder', folder.join(' / ')]);
    for (const x of all(p, 'Data')) props.push([x.getAttribute('name') ?? '', strip(text(x, 'value'))]);
    for (const x of all(p, 'SimpleData')) props.push([x.getAttribute('name') ?? '', x.textContent?.trim() ?? '']);
    const when = text(kid(p, 'TimeStamp'), 'when') || [text(kid(p, 'TimeSpan'), 'begin'), text(kid(p, 'TimeSpan'), 'end')].filter(Boolean).join(' to ');
    if (when) props.push(['Time', when]);
    const add = (k: Kind, c: Float64Array[]) => out.push(feature(k, c, name, props));
    for (const g of all(p, 'Point')) add('point', [coords(kid(g, 'coordinates'))]);
    for (const g of all(p, 'LineString')) add('line', [coords(kid(g, 'coordinates'))]);
    for (const g of all(p, 'Polygon')) add('area', [...kids(g, 'outerBoundaryIs'), ...kids(g, 'innerBoundaryIs')].flatMap((b) => kids(b, 'LinearRing')).map((r) => coords(kid(r, 'coordinates'))));
    for (const g of all(p, 'Track')) {
      const w = kids(g, 'when').map((x) => Date.parse(x.textContent ?? '')), c = kids(g, 'coord').map((x) => (x.textContent ?? '').trim().split(/\s+/).map(Number));
      const t = track(name || 'Track', c.map((v, i) => ({ x: v[0]!, y: v[1]!, ele: v[2] ?? NaN, time: w[i] ?? NaN })));
      if (t.ele.length) { d.tracks.push(t); add('line', [t.xy]); }
    }
  }
  photos = all(root, 'PhotoOverlay').length + all(root, 'GroundOverlay').length;
  if (photos) d.rows.push(['Pictures laid on the map', `${photos}, not drawn here`]);
  const link = all(root, 'NetworkLink').map((l) => text(kid(l, 'Link') ?? kid(l, 'Url'), 'href')).filter((u) => /^https?:/i.test(u));
  if (link.length) { let host = link[0]!; try { host = new URL(host).host; } catch { /* shown as written */ } d.notes.push(['warn', `Other map programs load more data from ${host} when they open this file. Nothing was loaded here.`]); }
  d.features = out.filter((f) => f !== null);
  d.rows.unshift(['Title', text(kid(root, 'Document'), 'name') || text(kid(root, 'Folder'), 'name')]);
  if (!d.features.length && !link.length && !photos) throw new Error('No places, lines or areas were found in this file.');
  return d;
}

// ---- Shapefile

const SHP: Record<number, string> = { 0: 'Nothing', 1: 'Points', 3: 'Lines', 5: 'Areas', 8: 'Groups of points', 11: 'Points with height', 13: 'Lines with height', 15: 'Areas with height', 18: 'Groups of points with height', 21: 'Points with measures', 23: 'Lines with measures', 25: 'Areas with measures', 28: 'Groups of points with measures', 31: 'Surfaces' };
export function shp(b: Uint8Array): GeoData {
  const d = empty('Shapefile'), r = new Reader(b, false);
  if (b.length < 100 || r.u32() !== 9994) throw new Error('This shapefile is damaged or cut short.');
  const len = r.seek(24).u32() * 2;
  r.le = true;
  const type = r.seek(32).u32();
  r.seek(100);
  let short = len > b.length, none = 0;
  while (r.left >= 8 && d.features.length < MAX) {
    r.le = false;
    const no = r.u32(), n = r.u32() * 2, end = r.p + n;
    r.le = true;
    if (end > b.length || n < 4) { short = true; break; }
    try {
      const t = r.u32() % 10, multi = t === 8;
      let f: Feature | null = null;
      const xy = (c: number) => { if (c * 16 > end - r.p) throw 0; const o = new Float64Array(c * 2); for (let i = 0; i < o.length; i++) o[i] = r.f64(); return o; };
      const kindOf = (k: number): Kind => (k === 3 ? 'line' : 'area');
      if (t === 1 && type !== 31) f = feature('point', [xy(1)]);
      else if (multi) { r.skip(32); f = feature('point', [xy(r.u32())]); } else if (t === 3 || t === 5 || (t === 1 && type === 31)) {
        r.skip(32);
        const parts = r.u32(), pts = r.u32();
        if (parts * 4 > n) throw 0;
        const at = Array.from({ length: parts }, () => r.u32());
        if (type === 31) r.skip(parts * 4);
        const p = xy(pts);
        f = feature(kindOf(t), at.map((a, i) => p.subarray(a * 2, (at[i + 1] ?? pts) * 2)));
      }
      if (f) { f.props = [['Record', String(no)]]; d.features.push(f); } else none++;
    } catch { short = true; }
    r.seek(end);
  }
  if (short) d.notes.push(['warn', 'This shapefile is damaged or cut short, so some shapes are missing.']);
  if (!d.features.length && short) throw new Error('This shapefile is damaged or cut short.');
  d.rows.push(['Holds', SHP[type] ?? `type ${type}`], ['Empty records', none ? String(none) : ''], ['Names and values', 'In a separate .dbf file']);
  return d;
}

// ---- Distances

const RAD = Math.PI / 180;
/** Metres between two places on a sphere the size of the Earth. */
export function metres(x0: number, y0: number, x1: number, y1: number): number {
  const a = Math.sin(((y1 - y0) * RAD) / 2) ** 2 + Math.cos(y0 * RAD) * Math.cos(y1 * RAD) * Math.sin(((x1 - x0) * RAD) / 2) ** 2;
  return 12742017.6 * Math.asin(Math.min(1, Math.sqrt(a)));
}
export function measure(t: Track): { along: Float64Array; length: number; up: number; down: number; low: number; high: number; from: number; to: number; moving: number } {
  const n = t.ele.length, along = new Float64Array(n);
  let up = 0, down = 0, low = Infinity, high = -Infinity, base = NaN, from = NaN, to = NaN, moving = 0;
  for (let i = 0; i < n; i++) {
    if (i) { const m = metres(t.xy[i * 2 - 2]!, t.xy[i * 2 - 1]!, t.xy[i * 2]!, t.xy[i * 2 + 1]!); along[i] = along[i - 1]! + m; const s = (t.time[i]! - t.time[i - 1]!) / 1000; if (s > 0 && s < 300 && m / s > 0.3) moving += s; }
    const e = t.ele[i]!, w = t.time[i]!;
    if (Number.isFinite(e)) { low = Math.min(low, e); high = Math.max(high, e); if (Number.isNaN(base)) base = e; else if (e - base > 3) { up += e - base; base = e; } else if (base - e > 3) { down += base - e; base = e; } }
    if (Number.isFinite(w)) { if (Number.isNaN(from)) from = w; to = w; }
  }
  return { along, length: along[n - 1] ?? 0, up, down, low, high, from, to, moving };
}

export const merc = (y: number) => Math.log(Math.tan(Math.PI / 4 + (Math.max(-85.0511, Math.min(85.0511, y)) * RAD) / 2)) / RAD;
export const unmerc = (v: number) => (2 * Math.atan(Math.exp(v * RAD)) - Math.PI / 2) / RAD;
/** The largest 1, 2 or 5 times a power of ten that is not above `n`. */
export const round = (n: number) => { const p = 10 ** Math.floor(Math.log10(n)), m = n / p; return (m >= 5 ? 5 : m >= 2 ? 2 : 1) * p; };
