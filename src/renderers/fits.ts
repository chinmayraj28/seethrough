import type { Renderer } from '../frame/contract';
import { MB } from '../core/bytes';
import { h } from '../core/dom';
import { canvas, grid } from '../frame/kit';
import { card, fitsPlane, readFits, stretch, type Hdu, type Stretch } from './lib/media-volume';
import { middle } from './lib/media-tiff';
import { button, choice, ink, layout, onTheme, place, px, rest, slider } from './lib/media-ui';
import './dicom.css';

const STRETCH: Stretch[] = ['Linear', 'Log', 'Asinh'];

const render: Renderer = async (ctx) => {
  const b = await ctx.bytes(1536 * MB);
  const all = readFits(b);
  const start = Math.max(0, all.findIndex((x) => x.picture && x.naxis.length > 1 && x.naxis[1]! > 1));
  const any = (k: string) => { for (const x of all) { const v = card(x, k); if (v) return v; } return ''; };
  ctx.facts([
    ['Object', any('OBJECT')], ['Telescope', any('TELESCOP')], ['Instrument', any('INSTRUME')], ['Observer', any('OBSERVER')], ['Date', any('DATE-OBS')],
    ['Filter', any('FILTER')], ['Exposure', any('EXPTIME') && `${Number(any('EXPTIME'))} s`], ['Parts', all.map((x) => x.kind + (x.name ? ` (${x.name})` : '')).slice(0, 12).join(', ')],
  ]);

  let hdu: Hdu = all[start]!, plane = 0, kind: Stretch = 'Asinh', high = 99.5, table = !hdu.picture;
  let data: ReturnType<typeof fitsPlane> | null = null;
  let c: HTMLCanvasElement | null = null;
  const value = h('span', { class: 'mono dim' });
  const why = h('span', { class: 'dim' });

  const paint = () => {
    if (!data || !c) return;
    if (data.h === 1) return line(c, data.v);
    const [lo, hi] = middle(data.v, 0.01, high / 100), f = stretch(kind, lo, hi), g = c.getContext('2d')!;
    const img = new ImageData(data.w, data.h), out = new Uint32Array(img.data.buffer);
    for (let y = 0; y < data.h; y++) for (let x = 0; x < data.w; x++) {
      const v = data.v[(data.h - 1 - y) * data.w + x]!; // the first row is the bottom one
      const s = Number.isNaN(v) ? 0 : (f(v) * 255) | 0;
      out[y * data.w + x] = Number.isNaN(v) ? 0 : 0xff000000 | (s << 16) | (s << 8) | s;
    }
    g.putImageData(img, 0, 0);
  };
  const line = (el: HTMLCanvasElement, v: Float32Array) => {
    const g = el.getContext('2d')!, w = el.width, ht = el.height, [lo, hi] = middle(v, 0, 1);
    g.fillStyle = ink('card');
    g.fillRect(0, 0, w, ht);
    g.strokeStyle = ink('blue');
    g.lineWidth = 2;
    g.beginPath();
    let pen = false;
    for (let i = 0; i < v.length; i++) { if (Number.isNaN(v[i])) { pen = false; continue; } const x = (i / Math.max(1, v.length - 1)) * w, y = ht - 20 - ((v[i]! - lo) / (hi - lo)) * (ht - 40); if (pen) g.lineTo(x, y); else g.moveTo(x, y); pen = true; }
    g.stroke();
  };
  const header = () => { const x = hdu.cards; return grid({ columns: ['Keyword', 'Value', 'Comment'], rows: x.length, row: (i) => [x[i]!.key, x[i]!.value, x[i]!.comment] }); };
  const show = async () => {
    head.setAttribute('aria-pressed', String(table));
    const pic = hdu.picture && !table;
    for (const x of [curve, top.el, layer?.el]) if (x) x.hidden = !pic || (hdu.naxis[1] ?? 1) <= 1 || (x === layer?.el && depth(hdu) <= 1);
    head.hidden = !hdu.picture;
    why.textContent = hdu.picture ? '' : hdu.kind === 'Compressed image' ? 'This image is compressed inside a table, which cannot be drawn here. This is its header.' : 'This part holds no picture. This is its header.';
    value.textContent = '';
    if (!pic) { body.replaceChildren(header()); return; }
    await rest();
    data = fitsPlane(b, hdu, plane);
    if (data.cut) ctx.finding('warn', 'The end of this image is missing, so part of it is blank.');
    const flat = data.h === 1, w = flat ? 1200 : data.w, ht = flat ? 480 : data.h;
    c = canvas(w, ht);
    ctx.facts([['Dimensions', hdu.naxis.length > 2 ? `${hdu.naxis.join(' × ')}` : px(data.w, data.h)], ['Samples', `${Math.abs(hdu.bitpix)}-bit ${hdu.bitpix < 0 ? 'decimals' : 'whole numbers'}`], ['Unit', card(hdu, 'BUNIT') ?? '']]);
    paint();
    const box = place(body, c, w, ht, ctx.signal, 'Astronomy image');
    if (flat) return;
    box.addEventListener('pointermove', (e) => {
      const r = c!.getBoundingClientRect(), x = Math.floor(((e.clientX - r.left) / r.width) * data!.w), y = data!.h - 1 - Math.floor(((e.clientY - r.top) / r.height) * data!.h);
      value.textContent = x >= 0 && y >= 0 && x < data!.w && y < data!.h ? `${x + 1}, ${y + 1} is ${Number(data!.v[y * data!.w + x]!.toPrecision(6))}` : '';
    });
  };
  const fail = (e: Error) => { body.replaceChildren(header()); why.textContent = e.message; };
  const curve = choice('Stretch', STRETCH.map((x) => (x === 'Linear' ? 'Linear' : x === 'Log' ? 'Logarithmic' : 'Asinh, for faint detail')), (i) => { kind = STRETCH[i]!; paint(); }, 2);
  const top = slider('White at', { min: 90, max: 100, step: 0.1, value: high, show: (x) => `${x.toFixed(1)}%` }, (x) => { high = x; paint(); });
  const depth = (x: Hdu) => x.naxis.slice(2).reduce((a, v) => a * v, 1);
  const layer = all.some((x) => x.picture && depth(x) > 1) ? slider('Plane', { min: 1, max: Math.max(1, depth(hdu)), value: 1, show: (x) => `${x} of ${depth(hdu)}` }, (x) => { plane = x - 1; void show().catch(fail); }) : null;
  const head = button('Header', () => { table = !table; void show().catch(fail); }, false);
  const part = all.length > 1 ? choice('Part', all.map((x, i) => `${i + 1}. ${x.name || x.kind}`), (i) => { hdu = all[i]!; plane = 0; table = !hdu.picture; if (layer) { layer.input.max = String(Math.max(1, depth(hdu))); layer.set(1); } void show().catch(fail); }, start) : null;
  const { body } = layout(ctx, part, curve, top.el, layer?.el, head, why, value);
  onTheme(ctx.signal, paint);
  await show().catch(fail);
};
export default render;
