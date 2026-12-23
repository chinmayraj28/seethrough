import type { Ctx, Renderer } from '../frame/contract';
import { MB, size } from '../core/bytes';
import { canvas } from '../frame/kit';
import { photo } from './lib/media-exif';
import { inspectSvg, oneIcon, sniff, trailing, type Sniff } from './lib/media-sniff';
import { button, choice, layout, loadImage, place, Plain, px, span } from './lib/media-ui';

/** Everything the browser can draw by itself. Nothing in the file is run: it only ever reaches an <img>. */
const render: Renderer = async (ctx) => {
  if (ctx.format.id === 'svg') return vector(ctx);
  const b = await ctx.bytes(1024 * MB);
  const s = sniff(b);
  if (!s) throw new Plain('The header of this picture is damaged, so its size and colours are unknown.');
  if (s.width * s.height > 600_000_000) throw new Plain(`This picture claims to be ${px(s.width, s.height)}, which is more than a browser can hold.`);
  facts(ctx, s);
  void photo(ctx, s.exif ?? (s.icons ? null : b), 'picture');

  const extra = s.end ? trailing(b, s.end) : null;
  if (extra) ctx.finding(extra.plain ? 'info' : 'warn', `After the picture ends there are ${size(extra.size)} more: ${extra.what}.`);
  if (s.cut) ctx.finding('warn', 'The end of this picture is missing, so part of it may be blank.');

  const img = await loadImage(new Blob([b as BlobPart], { type: s.mime }), ctx.signal,
    s.kind.includes('AVIF') ? 'The browser could not decode this AVIF picture.' : undefined);
  const w = img.naturalWidth || s.width, h = img.naturalHeight || s.height;
  const label = `${s.kind}, ${px(w, h)}`;

  const still = s.frames && s.frames > 1 ? button('Stop on first frame', () => {
    const on = still!.getAttribute('aria-pressed') !== 'true';
    still!.setAttribute('aria-pressed', String(on));
    show(on);
  }, false) : null;
  const show = (frozen: boolean) => {
    if (!frozen) { place(body, img, w, h, ctx.signal, label); return; }
    const c = canvas(w, h);
    c.getContext('2d')!.drawImage(img, 0, 0, w, h);
    place(body, c, w, h, ctx.signal, label);
  };
  const sizes = s.icons && s.icons.length > 1 ? choice('Size', s.icons.map((i) => `${i.width} × ${i.height}, ${i.depth}-bit`), async (n) => {
    const i = s.icons![n]!;
    try {
      const one = await loadImage(oneIcon(b, i), ctx.signal, 'This size is damaged.');
      place(body, one, one.naturalWidth, one.naturalHeight, ctx.signal, `Icon, ${px(i.width, i.height)}`, true);
    } catch (e) { ctx.finding('warn', (e as Error).message); }
  }) : null;
  // A camera held sideways stores the picture unturned. Say the size people see.
  if (!s.icons && w === s.height && h === s.width && w !== h) ctx.facts([['Dimensions', `${px(w, h)}, stored turned`]]);
  const { body } = layout(ctx, sizes, still,
    extra && button('Open what follows the picture', () => ctx.openChild(`${ctx.name}.extra.${extra.ext}`, new Blob([b.slice(s.end)]))));

  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (still && calm) still.setAttribute('aria-pressed', 'true');
  if (s.icons) {
    const one = await loadImage(oneIcon(b, s.icons[0]!), ctx.signal).catch(() => img);
    place(body, one, one.naturalWidth || w, one.naturalHeight || h, ctx.signal, label, true);
  } else show(!!still && calm);
};

function facts(ctx: Ctx, s: Sniff) {
  ctx.facts([
    ['Kind', s.kind],
    ['Dimensions', px(s.width, s.height)],
    ['Colour', s.colour ?? ''],
    ...(s.frames && s.frames > 1 ? [['Frames', `${s.frames.toLocaleString('en')}${s.runs ? `, ${span(s.runs)} per pass` : ''}`] as [string, string]] : []),
    ...(s.icons ? [['Sizes', s.icons.map((i) => `${i.width}`).filter((v, i, a) => a.indexOf(v) === i).join(', ')] as [string, string]] : []),
    ...s.notes,
  ]);
}

const UNIT: Record<string, number> = { '': 1, px: 1, pt: 4 / 3, pc: 16, mm: 96 / 25.4, cm: 96 / 2.54, in: 96, em: 16, rem: 16 };
const length = (s: string | null) => {
  const m = /^\s*([\d.]+(?:e[-+]?\d+)?)\s*([a-z]*)\s*$/i.exec(s ?? '');
  const k = m && UNIT[m[2]!.toLowerCase()];
  return k ? parseFloat(m[1]!) * k : 0;
};

async function vector(ctx: Ctx) {
  const text = await ctx.text(64 * MB);
  const doc = new DOMParser().parseFromString(text, 'image/svg+xml');
  const root = doc.documentElement;
  if (doc.querySelector('parsererror') || root.localName !== 'svg') throw new Plain('This SVG is not valid XML, so it cannot be drawn. It may be cut off.');
  const box = (root.getAttribute('viewBox') ?? '').trim().split(/[\s,]+/).map(Number);
  let w = length(root.getAttribute('width')), h = length(root.getAttribute('height'));
  const ratio = box.length === 4 && box[2]! > 0 && box[3]! > 0 ? box[2]! / box[3]! : 0;
  if (!w && !h) { w = ratio ? box[2]! : 300; h = ratio ? box[3]! : 150; }
  else if (!w) w = ratio ? h * ratio : 300;
  else if (!h) h = ratio ? w / ratio : 150;

  const seen = inspectSvg(text);
  if (seen.scripts) ctx.finding('danger', 'This SVG contains scripts. They did not run.');
  if (seen.remote.length) ctx.finding('warn', `This SVG points to files on ${seen.remote.slice(0, 4).join(', ')}${seen.remote.length > 4 ? ` and ${seen.remote.length - 4} more sites` : ''}. They were not loaded.`);
  const all = root.getElementsByTagName('*');
  ctx.facts([
    ['Kind', 'SVG'],
    ['Dimensions', `${Number(w.toFixed(2))} × ${Number(h.toFixed(2))}`],
    ['View box', ratio ? box.join(' ') : ''],
    ['Elements', all.length.toLocaleString('en')],
    ['Title', root.querySelector(':scope > title')?.textContent?.trim() ?? ''],
    ['Description', root.querySelector(':scope > desc')?.textContent?.trim() ?? ''],
    ['Made with', /<!--\s*(?:Generator|Created with):?\s*([^>]{2,120}?)\s*-->/i.exec(text)?.[1] ?? root.getAttribute('inkscape:version') ?? ''],
    ['Embeds a web page fragment', seen.foreign ? 'Yes' : ''],
  ]);
  // An <img> needs a size, and drawing it at a useful one keeps the zoom range sensible.
  const k = Math.max(w, h) < 512 ? 512 / Math.max(w, h) : Math.max(w, h) > 8192 ? 8192 / Math.max(w, h) : 1;
  if (!ratio) root.setAttribute('viewBox', `0 0 ${w} ${h}`);
  root.setAttribute('width', String(w * k));
  root.setAttribute('height', String(h * k));
  const img = await loadImage(new Blob([new XMLSerializer().serializeToString(doc)], { type: 'image/svg+xml' }), ctx.signal, 'The browser could not draw this SVG.');
  const { body } = layout(ctx);
  place(body, img, w * k, h * k, ctx.signal, 'Vector image');
}

export default render;
