import type { Ctx, Renderer } from '../frame/contract';
import { indexOf, MB, startsWith } from '../core/bytes';
import { h } from '../core/dom';
import { canvas } from '../frame/kit';
import { blend, clipDatabase, eps, pictures, xmp, type Look, type Preview } from './lib/media-design';
import { latin } from './lib/media-read';
import { decodePage, directories, num } from './lib/media-tiff';
import { inflate, openAny, openZip } from './lib/unpack';
import { choice, layout, loadImage, place, Plain, px } from './lib/media-ui';

const NAMES: Record<string, string> = {
  ai: 'Illustrator drawing', sketch: 'Sketch document', fig: 'Figma file', xd: 'Adobe XD document', kra: 'Krita painting', ora: 'OpenRaster painting', procreate: 'Procreate painting',
  afdesign: 'Affinity Designer document', afphoto: 'Affinity Photo document', afpub: 'Affinity Publisher document', indd: 'InDesign document', clip: 'Clip Studio painting', blend: 'Blender scene', eps: 'EPS drawing',
};

/** These formats belong to one program each. What they share is a picture saved for file browsers, so show that and say so. */
const render: Renderer = async (ctx) => {
  const head = new Uint8Array(await ctx.file.slice(0, 1024).arrayBuffer());
  const pdf = indexOf(head, '%PDF-');
  if (pdf >= 0) {
    ctx.facts([['Kind', NAMES[ctx.ext] ?? 'Design file'], ['Shown', 'The PDF copy saved inside the file']]);
    const { default: pages } = await import('./pdf');
    return pages(ctx);
  }
  const look = await read(ctx, head);
  ctx.facts([['Kind', look.kind], ...look.facts.filter(([, v]) => v)]);
  const list = look.previews.slice(0, 40);
  if (!list.length) {
    if (look.kind === 'EPS drawing') throw new Plain('This EPS holds drawing instructions and no saved preview. The instructions are a program, so they were not run.');
    throw new Plain(`This ${look.kind} has no preview saved inside it. Only the program that made it can draw it.`);
  }
  const app = look.kind === 'EPS drawing' ? 'The drawing itself is a program, so it was not run.' : 'The layers and shapes need the program that made it.';
  const show = async (p: Preview) => {
    let el: HTMLElement, w: number, ht: number;
    if (p.rgba) { ({ w, h: ht } = p.rgba); el = canvas(w, ht, p.rgba.data); }
    else if (p.tiff) {
      const { pages, le } = directories(p.tiff), d = pages.find((x) => num(x, 256));
      if (!d) throw new Plain('The preview inside this file is damaged.');
      const t = await decodePage(p.tiff, d, le);
      w = t.width; ht = t.height; el = canvas(w, ht, t.rgba);
    } else { const img = await loadImage(p.blob!, ctx.signal, 'The preview inside this file is damaged.'); w = img.naturalWidth; ht = img.naturalHeight; el = img; }
    if (ctx.signal.aborted) return;
    place(body, el, w, ht, ctx.signal, 'Saved preview');
    ctx.facts([['Preview', px(w, ht)]]);
  };
  const { body } = layout(ctx,
    list.length > 1 && choice('Preview', list.map((p) => p.label), (i) => void show(list[i]!).catch((e: Error) => ctx.finding('warn', e.message))),
    h('span', { class: 'dim' }, `This is the preview saved inside the file. ${app}`));
  for (let i = 0; ; i++) {
    try { await show(list[i]!); return; } catch (e) { if (i + 1 >= list.length) throw e; }
  }
};

async function read(ctx: Ctx, head: Uint8Array): Promise<Look> {
  const kind = NAMES[ctx.ext] ?? 'design file';
  if (startsWith(head, 'PK')) return zipped(ctx, kind);
  if (startsWith(head, [0x1f, 0x8b])) return blend(await inflate(ctx.file, 'gzip', 1024 * MB));
  if (startsWith(head, [0x28, 0xb5, 0x2f, 0xfd])) return blend(await (await openAny(ctx.file, ctx.name)).entries[0]!.read());
  if (startsWith(head, 'BLENDER')) return blend(new Uint8Array(await ctx.file.slice(0, 64 * MB).arrayBuffer()));
  const b = await ctx.bytes(1024 * MB);
  if (startsWith(head, '%!PS') || startsWith(head, [0xc5, 0xd0, 0xd3, 0xc6])) { const e = eps(b); return ctx.ext === 'ai' ? { ...e, kind } : e; }
  if (startsWith(head, 'CSFCHUNK')) return clip(b, kind);
  if (startsWith(head, 'fig-kiwi')) return { kind, previews: pictures(b), facts: [] };
  const notes = latin(b.subarray(Math.max(0, indexOf(b, '<x:xmpmeta')), Math.max(0, indexOf(b, '</x:xmpmeta>'))));
  const say = (k: string) => new RegExp(`xmp:${k}(?:="|>)([^"<]{1,200})`).exec(notes)?.[1] ?? '';
  return { kind, previews: dedupe([...pictures(b), ...xmp(notes)]), facts: [['Made with', say('CreatorTool')], ['Created', say('CreateDate')], ['Changed', say('ModifyDate')]] };
}

const dedupe = (p: Preview[]) => p.filter((x, i) => p.findIndex((y) => y.label === x.label && y.blob?.size === x.blob?.size) === i);

async function clip(b: Uint8Array, kind: string): Promise<Look> {
  const db = clipDatabase(b), out: Look = { kind, previews: [], facts: [] };
  if (!db) throw new Plain('This Clip Studio painting is cut off or damaged.');
  const [{ default: init }, wasm] = await Promise.all([import('sql.js'), import('sql.js/dist/sql-wasm-browser.wasm?bytes')]);
  const sql = await init({ wasmBinary: wasm.default as never });
  let d;
  try {
    d = new sql.Database(db);
    const rows = d.exec('SELECT ImageData FROM CanvasPreview LIMIT 4')[0]?.values ?? [];
    for (const [x] of rows) if (x instanceof Uint8Array) out.previews.push(...pictures(x));
    try {
      const c = d.exec('SELECT CanvasWidth, CanvasHeight, CanvasResolution FROM Canvas LIMIT 1')[0]?.values[0];
      if (c) out.facts.push(['Canvas', `${c[0]} × ${c[1]}`], ['Resolution', c[2] ? `${c[2]} pixels per inch` : '']);
      const n = d.exec('SELECT LayerName FROM Layer LIMIT 200')[0]?.values.map((x) => String(x[0] ?? '')).filter(Boolean) ?? [];
      if (n.length) out.facts.push(['Layers', n.join(', ')]);
    } catch { /* older versions name these differently */ }
  } catch { throw new Plain('This Clip Studio painting is cut off or damaged.'); } finally { d?.close(); }
  return out;
}

const PREVIEW = [/^mergedimage\.png$/i, /^previews?\/preview\.png$/i, /^preview\.(png|jpe?g|webp)$/i, /quicklook\/(preview|thumbnail)\.(png|jpe?g)$/i, /^thumbnail\.(png|jpe?g|webp)$/i, /(^|\/)(preview|thumb)[^/]*\.(png|jpe?g|webp)$/i];

async function zipped(ctx: Ctx, kind: string): Promise<Look> {
  const zip = await openZip(ctx.file), out: Look = { kind, previews: [], facts: [] };
  const hits = zip.entries.map((e) => ({ e, r: PREVIEW.findIndex((p) => p.test(e.path)) })).filter((x) => x.r >= 0 && !x.e.dir && x.e.size > 0 && x.e.size < 256 * MB).sort((x, y) => x.r - y.r || y.e.size - x.e.size);
  for (const { e } of hits.slice(0, 12)) try {
    out.previews.push({ label: e.path, blob: new Blob([await e.read() as BlobPart], { type: /\.png$/i.test(e.path) ? 'image/png' : /\.webp$/i.test(e.path) ? 'image/webp' : 'image/jpeg' }) });
  } catch { /* try the next one */ }
  const text = async (path: string) => { const e = zip.entries.find((x) => x.path === path); if (!e || e.size > 16 * MB) return ''; try { return new TextDecoder().decode(await e.read()); } catch { return ''; } };
  const json = async (path: string) => { try { return JSON.parse(await text(path)) as Record<string, any>; } catch { return null; } };
  const xml = async (path: string) => new DOMParser().parseFromString(await text(path), 'text/xml');
  const s = (v: unknown) => (typeof v === 'string' || typeof v === 'number' ? String(v) : '');
  if (ctx.ext === 'sketch') {
    const m = await json('meta.json'), pages = Object.values((m?.pagesAndArtboards ?? {}) as Record<string, { name?: unknown; artboards?: Record<string, { name?: unknown }> }>);
    out.facts.push(['Saved by', m?.appVersion ? `Sketch ${s(m.appVersion)}` : ''], ['Pages', pages.map((p) => s(p?.name)).filter(Boolean).join(', ')], ['Artboards', pages.flatMap((p) => Object.values(p?.artboards ?? {}).map((a) => s(a?.name))).filter(Boolean).slice(0, 60).join(', ')], ['Fonts', Array.isArray(m?.fonts) ? m.fonts.map(s).join(', ') : '']);
  }
  if (ctx.ext === 'fig') { const m = await json('meta.json'); out.facts.push(['Title', s(m?.file_name)], ['Exported', s(m?.exported_at)]); }
  if (ctx.ext === 'ora') {
    const x = await xml('stack.xml'), i = x.querySelector('image');
    out.facts.push(['Canvas', i ? `${i.getAttribute('w')} × ${i.getAttribute('h')}` : ''], ['Layers', [...x.querySelectorAll('layer')].slice(0, 100).map((l) => l.getAttribute('name') || 'Unnamed').join(', ')]);
  }
  if (ctx.ext === 'kra') {
    const x = await xml('maindoc.xml'), i = x.querySelector('IMAGE'), d = await xml('documentinfo.xml');
    out.facts.push(['Canvas', i ? `${i.getAttribute('width')} × ${i.getAttribute('height')}` : ''], ['Layers', [...x.querySelectorAll('layer')].slice(0, 100).map((l) => l.getAttribute('name') || 'Unnamed').join(', ')], ['Title', d.querySelector('title')?.textContent ?? ''], ['By', d.querySelector('full-name')?.textContent ?? '']);
  }
  return out;
}
export default render;
