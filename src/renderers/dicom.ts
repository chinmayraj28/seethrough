import type { DataSet } from 'dicom-parser';
import type { Renderer } from '../frame/contract';
import { MB, startsWith } from '../core/bytes';
import { h } from '../core/dom';
import { canvas, grid } from '../frame/kit';
import { arrange, day, person, PRESETS, readScan, SYNTAX, tagRows, unpackRle, words, type Frame } from './lib/media-dicom';
import { middle } from './lib/media-tiff';
import { button, choice, layout, loadImage, place, Plain, px, sentence, slider } from './lib/media-ui';
import './dicom.css';

const render: Renderer = async (ctx) => {
  const b = await ctx.bytes(1024 * MB);
  const [{ default: dicom }, { Inflate }] = await Promise.all([import('dicom-parser') as unknown as Promise<{ default: typeof import('dicom-parser') }>, import('fflate')]);
  let ds: DataSet;
  const capped = (z: Uint8Array) => {
    const parts: Uint8Array[] = [];
    let n = 0;
    const i = new Inflate((c) => { n += c.length; if (n > 1024 * MB) throw new Plain('This scan unpacks to more than 1 GB, so it was stopped.'); parts.push(c); });
    for (let p = 0; p < z.length; p += 65536) i.push(z.subarray(p, p + 65536), p + 65536 >= z.length);
    const x = new Uint8Array(n);
    let q = 0;
    for (const c of parts) { x.set(c, q); q += c.length; }
    return x;
  };
  const inflater = (all: Uint8Array, at: number) => { const x = capped(all.subarray(at)); const o = new Uint8Array(at + x.length); o.set(all.subarray(0, at)); o.set(x, at); return o; };
  try {
    // Files from before 1993 have no signature and always use the plainest layout.
    ds = startsWith(b, 'DICM', 128) ? dicom.parseDicom(b, { inflater: inflater as never }) : dicom.parseDicom(b, { TransferSyntaxUID: '1.2.840.10008.1.2' });
  } catch (e) { throw sentence(e, 'This is not a readable medical scan. It is cut off or damaged.'); }
  if (Object.keys(ds.elements).length < 3) throw new Plain('This is not a readable medical scan. It is cut off or damaged.');

  const name = person(words(ds, 'x00100010')), id = words(ds, 'x00100020'), born = day(words(ds, 'x00100030'));
  const s = readScan(ds);
  ctx.facts([
    ['Patient', name], ['Patient ID', id], ['Date of birth', born], ['Sex', words(ds, 'x00100040')], ['Age', words(ds, 'x00101010').replace(/^0*(\d+)Y$/, '$1')],
    ['Scan', [words(ds, 'x00080060'), words(ds, 'x00180015')].filter(Boolean).join(', ')],
    ['Study', words(ds, 'x00081030')], ['Series', words(ds, 'x0008103e')], ['Date', day(words(ds, 'x00080020'))],
    ['Hospital', words(ds, 'x00080080')], ['Doctor', person(words(ds, 'x00080090'))], ['Machine', [words(ds, 'x00080070'), words(ds, 'x00081090')].filter(Boolean).join(' ')],
    ['Dimensions', s ? px(s.cols, s.rows) : ''], ['Frames', s && s.frames > 1 ? s.frames : ''],
    ['Colour', s ? `${s.stored}-bit ${s.photo.startsWith('MONO') ? 'greyscale' : s.photo === 'PALETTE COLOR' ? 'palette' : 'colour'}` : ''],
    ['Pixel spacing', words(ds, 'x00280030').split('\\').map((v) => +v).filter((v) => v > 0).map((v) => Number(v.toFixed(4))).join(' × ') + (words(ds, 'x00280030') ? ' mm' : '')],
    ['Stored as', SYNTAX[(ds.string('x00020010') ?? '').trim()] ?? ds.string('x00020010') ?? ''],
  ]);
  if (name) ctx.finding('warn', `This scan names the patient: ${name}${born && id ? `, born ${born}, ID ${id}` : born ? `, born ${born}` : id ? `, ID ${id}` : ''}.`);
  else if (id || born) ctx.finding('warn', `This scan has no patient name, but it still stores ${[id && `the ID ${id}`, born && `the birth date ${born}`].filter(Boolean).join(' and ')}.`);
  if (/^YES$/i.test(words(ds, 'x00280301'))) ctx.finding('warn', 'The file says that text about the patient is drawn into the picture itself.');

  let table: HTMLElement | null = null;
  const tagsView = () => { if (!table) { const rows = tagRows(ds); table = grid({ columns: ['Tag', 'Type', 'Name', 'Value'], rows: rows.length, row: (i) => rows[i]! }); } return table; };
  const onlyTags = (why: string) => {
    ctx.root.replaceChildren();
    const { body } = layout(ctx, h('span', { class: 'dim' }, why));
    body.append(tagsView());
  };
  if (!s) { onlyTags('This file holds no picture. Here is everything it does hold.'); return; }

  const el = ds.elements.x7fe00010!, tail = s.syntax.split('1.2.840.10008.1.2')[1] ?? '';
  const packed = !!el.encapsulatedPixelData;
  const frameBytes = Math.ceil((s.rows * s.cols * s.samples * s.bits) / 8);
  if (!packed && el.dataOffset + frameBytes > b.length) { ctx.finding('warn', 'The picture data in this scan is cut off.'); }
  const decode = async (i: number): Promise<Frame> => {
    if (!packed) return arrange(ds, s, b, el.dataOffset + i * frameBytes, tail !== '.2');
    let f: Uint8Array;
    try {
      const list = el.fragments ?? [];
      const table = el.basicOffsetTable?.length ? el.basicOffsetTable : null;
      if (table) f = dicom.readEncapsulatedImageFrame(ds, el, i) as Uint8Array;
      else if (s.frames === 1) f = dicom.readEncapsulatedPixelDataFromFragments(ds, el, 0, list.length) as Uint8Array;
      else if (list.length === s.frames) f = dicom.readEncapsulatedPixelDataFromFragments(ds, el, i, 1) as Uint8Array;
      else f = dicom.readEncapsulatedImageFrame(ds, el, i, dicom.createJPEGBasicOffsetTable(ds, el)) as Uint8Array;
    } catch { throw new Plain(`Frame ${i + 1} of this scan is missing or damaged.`); }
    if (tail === '.5') return arrange(ds, s, unpackRle(f, s.rows * s.cols, s.samples, Math.ceil(s.bits / 8)), 0, true, true);
    if (tail === '.4.50' || (tail === '.4.51' && s.stored === 8)) return { jpeg: f.slice() };
    if (tail === '.4.57' || tail === '.4.70') {
      const { default: UTIF } = await import('utif2');
      let v: Uint8Array | Uint16Array;
      try { v = UTIF.LosslessJpegDecode(f.slice()); } catch { throw new Plain('The picture data in this scan is damaged.'); }
      if (v.length < s.rows * s.cols * s.samples) throw new Plain('The picture data in this scan is damaged.');
      return arrange(ds, { ...s, photo: s.samples === 3 ? 'RGB' : s.photo }, new Uint8Array(v.buffer, v.byteOffset, v.byteLength), 0, true, false);
    }
    throw new Plain(`The picture is stored as ${SYNTAX[s.syntax] ?? 'an unknown format'}, which cannot be decoded here.`);
  };

  let frame: Frame;
  try { frame = await decode(0); } catch (e) { onlyTags(`${(e as Error).message} Its details can still be read.`); return; }
  const c = canvas(s.cols, s.rows), g = c.getContext('2d')!;
  const real = (v: number) => v * s.slope + s.shift;
  const spread = (f: Frame) => { const [lo, hi] = middle(f.grey!); const a = real(lo), z = real(hi); return { name: 'Automatic', at: (a + z) / 2, width: Math.max(1e-6, Math.abs(z - a)) }; };
  const auto = frame.grey ? spread(frame) : null;
  const views = auto ? [...s.windows, auto, ...(words(ds, 'x00080060') === 'CT' ? PRESETS : [])] : [];
  let at = views[0]?.at ?? 0, width = views[0]?.width ?? 1;
  const img = new ImageData(s.cols, s.rows), out = new Uint32Array(img.data.buffer);
  const side = h('p', { class: 'scan-side' });
  const paint = async () => {
    if (frame.jpeg) { const im = await loadImage(new Blob([frame.jpeg as BlobPart], { type: 'image/jpeg' }), ctx.signal, 'The picture data in this scan is damaged.'); g.drawImage(im, 0, 0, s.cols, s.rows); return; }
    if (frame.rgba) { img.data.set(frame.rgba); g.putImageData(img, 0, 0); return; }
    const v = frame.grey!, lo = at - width / 2, k = 255 / width, flip = s.photo === 'MONOCHROME1';
    for (let i = 0; i < out.length; i++) {
      let x = (real(v[i]!) - lo) * k;
      x = x < 0 ? 0 : x > 255 ? 255 : x | 0;
      if (flip) x = 255 - x;
      out[i] = 0xff000000 | (x << 16) | (x << 8) | x;
    }
    g.putImageData(img, 0, 0);
    side.textContent = `Centre ${Number(at.toPrecision(4))}, width ${Number(width.toPrecision(4))}`;
  };
  let queued = false;
  const soon = () => { if (!queued) { queued = true; requestAnimationFrame(() => { queued = false; void paint(); }); } };

  let turn = 0, shown = 0;
  const go = async (i: number) => {
    const mine = ++turn;
    try { const f = await decode(i); if (mine !== turn || ctx.signal.aborted) return; frame = f; shown = i; await paint(); } catch (e) { ctx.finding('warn', (e as Error).message); }
  };
  const frames = s.frames > 1 ? slider('Frame', { min: 1, max: s.frames, value: 1, show: (v) => `${v} of ${s.frames}` }, (v) => void go(v - 1)) : null;
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let timer: ReturnType<typeof setInterval> | undefined;
  const play = frames ? button('Play', () => {
    if (timer) { clearInterval(timer); timer = undefined; play!.textContent = 'Play'; return; }
    play!.textContent = 'Pause';
    timer = setInterval(() => { const n = (shown + 1) % s.frames; frames.set(n + 1); void go(n); }, Math.max(33, s.pace || (calm ? 500 : 100)));
  }) : null;
  ctx.signal.addEventListener('abort', () => clearInterval(timer));
  const drag = auto ? button('Drag to adjust', () => { const on = drag!.getAttribute('aria-pressed') !== 'true'; drag!.setAttribute('aria-pressed', String(on)); body.classList.toggle('window', on); }, true) : null;
  if (drag) drag.title = 'Drag up and down for brightness, left and right for contrast. Turn off to move the picture.';
  const preset = auto ? choice('Brightness', views.map((v) => v.name), (i) => { at = views[i]!.at; width = views[i]!.width; void paint(); }) : null;
  const tags = button('All tags', () => {
    const on = tags.getAttribute('aria-pressed') !== 'true';
    tags.setAttribute('aria-pressed', String(on));
    body.replaceChildren(...(on ? [tagsView()] : [pic, ...(auto ? [side] : [])]));
    for (const x of [preset, drag, frames?.el, play]) if (x) x.hidden = on;
  }, false);
  const { body } = layout(ctx, preset, drag, play, frames?.el, tags);
  tags.classList.add('push');
  await paint();
  // Pixels are not always square. Stretch the plate to the shape the scanner measured.
  const gap = words(ds, 'x00280030').split('\\').map(Number), shape = gap[0]! > 0 && gap[1]! > 0 ? gap[0]! / gap[1]! : 1;
  const pic = place(body, c, s.cols, s.rows * Math.min(8, Math.max(0.125, shape)), ctx.signal, `Scan, ${px(s.cols, s.rows)}`);
  if (auto) {
    body.append(side);
    body.classList.add('window');
    let from: { x: number; y: number; at: number; width: number } | null = null;
    body.addEventListener('pointerdown', (e) => {
      if (!body.classList.contains('window') || !e.isPrimary || !(e.target as HTMLElement).closest('.pic') || (e.target as HTMLElement).closest('button')) return;
      e.stopPropagation();
      from = { x: e.clientX, y: e.clientY, at, width };
      body.setPointerCapture(e.pointerId);
    }, true);
    body.addEventListener('pointermove', (e) => {
      if (!from) return;
      const k = Math.max(auto.width, 1) / 400;
      at = from.at + (from.y - e.clientY) * -k;
      width = Math.max(auto.width / 1000, from.width + (e.clientX - from.x) * k * 2);
      soon();
    });
    for (const t of ['pointerup', 'pointercancel'] as const) body.addEventListener(t, () => { from = null; });
  }
};
export default render;
