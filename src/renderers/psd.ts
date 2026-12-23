import type { Layer, Psd } from 'ag-psd';
import type { Renderer } from '../frame/contract';
import { MB } from '../core/bytes';
import { h } from '../core/dom';
import { canvas } from '../frame/kit';
import { button, layout, place, Plain, px, rest, sentence } from './lib/media-ui';
import './psd.css';

const MODES = ['Bitmap', 'Greyscale', 'Indexed', 'RGB', 'CMYK', '', '', 'Multichannel', 'Duotone', 'Lab'];
/** Photoshop blend names that a canvas can do. Anything else is drawn as normal. */
const BLEND: Record<string, GlobalCompositeOperation> = {
  darken: 'darken', multiply: 'multiply', 'color burn': 'color-burn', lighten: 'lighten', screen: 'screen', 'color dodge': 'color-dodge', 'linear dodge': 'lighter', overlay: 'overlay',
  'soft light': 'soft-light', 'hard light': 'hard-light', difference: 'difference', exclusion: 'exclusion', hue: 'hue', saturation: 'saturation', color: 'color', luminosity: 'luminosity',
};
const kindOf = (l: Layer) => (l.children ? '' : l.text ? 'text' : l.adjustment ? 'adjustment' : l.placedLayer ? 'smart object' : l.vectorFill || l.vectorMask ? 'shape' : '');

const render: Renderer = async (ctx) => {
  const b = await ctx.bytes(1024 * MB);
  await rest();
  const lib = await import('ag-psd');
  let psd: Psd;
  try {
    psd = lib.readPsd(b, { useRawData: true, useRawThumbnail: true, totalMemoryLimit: 1024 * MB, logMissingFeatures: false });
  } catch (e) {
    const m = e instanceof Error ? e.message : '';
    throw new Plain(/color mode/i.test(m) ? `This document uses ${MODES[b[25]!] || 'an unusual'} colour, which cannot be drawn here.` : 'This Photoshop document could not be read. It is cut off or damaged.');
  }
  const { width: w, height: ht } = psd;
  if (!(w > 0 && ht > 0) || w * ht > 120_000_000) throw new Plain(`This document is ${px(w, ht)}, which is more than this view can hold.`);

  const flat: { l: Layer; depth: number; open: boolean }[] = [];
  const walk = (list: Layer[], depth: number, open: boolean) => { for (const l of [...list].reverse()) { if (flat.length >= 4000) return; flat.push({ l, depth, open }); if (l.children && depth < 40) walk(l.children, depth + 1, open && l.opened !== false); } };
  walk(psd.children ?? [], 0, true);
  const saved = new Map(flat.map((x) => [x.l, !x.l.hidden]));
  const groups = flat.filter((x) => x.l.children).length, layers = flat.length - groups;
  const hidden = flat.filter((x) => x.l.hidden);
  const fonts = new Set(flat.flatMap((x) => (x.l.text?.style?.font?.name ? [x.l.text.style.font.name] : [])));
  ctx.facts([
    ['Dimensions', px(w, ht)], ['Colour', `${psd.bitsPerChannel ?? 8}-bit ${MODES[psd.colorMode ?? 3] ?? ''}`], ['Layers', `${layers}${groups ? ` in ${groups} ${groups === 1 ? 'group' : 'groups'}` : ''}`], ['Hidden layers', hidden.length || ''],
    ['Resolution', psd.imageResources?.resolutionInfo ? `${Number(psd.imageResources.resolutionInfo.horizontalResolution.toFixed(2))} pixels per ${psd.imageResources.resolutionInfo.horizontalResolutionUnit === 'PPCM' ? 'cm' : 'inch'}` : ''],
    ['Fonts', [...fonts].slice(0, 20).join(', ')], ['Text', flat.flatMap((x) => (x.l.text?.text ? [x.l.text.text.replace(/\s+/g, ' ').trim()] : [])).join('\n').slice(0, 1500)],
  ]);
  if (hidden.length) ctx.finding('info', `${hidden.length === 1 ? 'One layer is' : `${hidden.length} layers are`} hidden but still in the file: ${hidden.slice(0, 5).map((x) => x.l.name || 'unnamed').join(', ')}${hidden.length > 5 ? ' and more' : ''}.`);

  // ---- drawing
  const pixels = new Map<Layer, HTMLCanvasElement | null>();
  let broken = 0;
  const pic = (l: Layer) => {
    if (!pixels.has(l)) {
      const lw = (l.right ?? 0) - (l.left ?? 0), lh = (l.bottom ?? 0) - (l.top ?? 0);
      let c: HTMLCanvasElement | null = null;
      try { if (lw > 0 && lh > 0 && lw * lh <= 120_000_000) c = lib.getLayerCanvas(l) ?? null; } catch { broken++; }
      pixels.set(l, c);
    }
    return pixels.get(l)!;
  };
  const masks = new Map<Layer, HTMLCanvasElement | null>();
  /** A mask is stored as grey. Turn it into transparency the size of the document. */
  const maskOf = (l: Layer) => {
    if (masks.has(l)) return masks.get(l)!;
    let out: HTMLCanvasElement | null = null;
    const m = l.mask;
    if (m && !m.disabled) try {
      const mw = (m.right ?? 0) - (m.left ?? 0), mh = (m.bottom ?? 0) - (m.top ?? 0);
      const src = mw > 0 && mh > 0 && mw * mh <= 120_000_000 ? lib.getLayerMaskCanvas(l) : undefined;
      if (src || m.defaultColor === 0) {
        out = canvas(w, ht);
        const g = out.getContext('2d')!;
        if (m.defaultColor) { g.fillRect(0, 0, w, ht); g.clearRect(m.left ?? 0, m.top ?? 0, mw, mh); }
        if (src) {
          const d = src.getContext('2d')!.getImageData(0, 0, src.width, src.height);
          for (let i = 0; i < d.data.length; i += 4) d.data[i + 3] = d.data[i]!;
          const t = canvas(src.width, src.height);
          t.getContext('2d')!.putImageData(d, 0, 0);
          g.drawImage(t, m.left ?? 0, m.top ?? 0);
        }
      }
    } catch { out = null; }
    masks.set(l, out);
    return out;
  };
  const on = new Map(saved);
  const list = (all: Layer[], g: CanvasRenderingContext2D, depth: number) => {
    for (let i = 0; i < all.length; i++) {
      const l = all[i]!;
      let last = i;
      while (all[last + 1]?.clipping) last++;
      const clips = all.slice(i + 1, last + 1).filter((x) => on.get(x));
      i = last;
      if (!on.get(l) || depth > 40) continue;
      const mask = maskOf(l), alpha = (l.opacity ?? 1) * (l.fillOpacity ?? 1);
      if (l.children && (l.blendMode ?? 'pass through') === 'pass through' && alpha === 1 && !mask && !clips.length) { list(l.children, g, depth + 1); continue; }
      const own = l.children ? null : pic(l);
      if (!l.children && !own) continue;
      g.globalAlpha = alpha;
      g.globalCompositeOperation = BLEND[l.blendMode ?? ''] ?? 'source-over';
      if (own && !mask && !clips.length) g.drawImage(own, l.left ?? 0, l.top ?? 0);
      else {
        const t = canvas(w, ht), q = t.getContext('2d')!;
        if (l.children) list(l.children, q, depth + 1); else q.drawImage(own!, l.left ?? 0, l.top ?? 0);
        q.globalAlpha = 1;
        if (mask) { q.globalCompositeOperation = 'destination-in'; q.drawImage(mask, 0, 0); }
        for (const x of clips) {
          let p: HTMLCanvasElement | null, dx = 0, dy = 0;
          if (x.children) { p = canvas(w, ht); list(x.children, p.getContext('2d')!, depth + 1); } else { p = pic(x); dx = x.left ?? 0; dy = x.top ?? 0; }
          const xm = maskOf(x);
          if (p && xm) { const u = canvas(w, ht), z = u.getContext('2d')!; z.drawImage(p, dx, dy); z.globalCompositeOperation = 'destination-in'; z.drawImage(xm, 0, 0); p = u; dx = dy = 0; }
          if (!p) continue;
          // Keep the base layer's outline, whatever the clipped layer covers.
          const keep = BLEND[x.blendMode ?? ''];
          q.globalAlpha = (x.opacity ?? 1) * (x.fillOpacity ?? 1);
          if (!keep) { q.globalCompositeOperation = 'source-atop'; q.drawImage(p, dx, dy); }
          else { const u = canvas(w, ht), z = u.getContext('2d')!; z.drawImage(p, dx, dy); z.globalCompositeOperation = 'destination-in'; z.drawImage(t, 0, 0); q.globalCompositeOperation = keep; q.drawImage(u, 0, 0); }
          q.globalAlpha = 1;
        }
        g.drawImage(t, 0, 0);
      }
      g.globalAlpha = 1;
      g.globalCompositeOperation = 'source-over';
    }
  };
  let whole: HTMLCanvasElement | undefined;
  const merged = psd.imageResources?.versionInfo?.hasRealMergedData !== false;
  if (merged || !flat.length) try { whole = lib.getCompositeCanvas(psd); } catch (e) { if (!flat.length) throw sentence(e, 'The picture data in this document is damaged.'); }
  if (!whole && !flat.length) throw new Plain('This document holds no picture that can be drawn.');
  psd.rawCompositeData = undefined;

  const screen = canvas(w, ht), g = screen.getContext('2d')!;
  const said = h('span', { class: 'dim', 'aria-live': 'polite' });
  const draw = () => {
    const same = [...saved].every(([l, v]) => on.get(l) === v);
    g.clearRect(0, 0, w, ht);
    if (same && whole) { g.drawImage(whole, 0, 0); said.textContent = 'As Photoshop saved it.'; }
    else { list(psd.children ?? [], g, 0); said.textContent = 'Recombined here from the layers. Effects and adjustment layers are not applied.'; }
    reset.disabled = same;
    if (broken) ctx.finding('warn', 'Some layers are damaged and are left out.');
  };
  let queued = false;
  const soon = () => { if (!queued) { queued = true; setTimeout(() => { queued = false; if (!ctx.signal.aborted) draw(); }); } };

  // ---- layer list
  const box = h('div', { class: 'psd-box', hidden: true });
  const boxes = new Map<Layer, HTMLInputElement>();
  const names = new Map<Layer, HTMLElement>();
  let picked: Layer | null = null;
  const mark = () => { for (const [l, e] of names) { e.classList.toggle('off', !on.get(l)); e.setAttribute('aria-pressed', String(l === picked)); } };
  const rows = h('ul');
  const items: { li: HTMLElement; depth: number }[] = [];
  const folded = new Set<number>();
  const fold = () => { let skip = Infinity; items.forEach((x, i) => { if (x.depth <= skip) skip = Infinity; x.li.hidden = x.depth > skip; if (skip === Infinity && folded.has(i)) skip = x.depth; }); };
  flat.forEach(({ l, depth }, i) => {
    const name = l.name || 'Unnamed';
    const check = h('input', { type: 'checkbox', 'aria-label': `Show ${name}` });
    check.checked = !!on.get(l);
    check.onchange = () => { on.set(l, check.checked); mark(); soon(); };
    boxes.set(l, check);
    const label = h('button', { type: 'button', title: name, onclick: () => {
      if (l.children) { if (!folded.delete(i)) folded.add(i); tip.textContent = folded.has(i) ? 'closed' : 'open'; fold(); return; }
      picked = picked === l ? null : l;
      const lw = (l.right ?? 0) - (l.left ?? 0), lh = (l.bottom ?? 0) - (l.top ?? 0);
      box.hidden = !picked || lw <= 0 || lh <= 0;
      box.style.cssText = `left:${l.left}px;top:${l.top}px;width:${lw}px;height:${lh}px`;
      mark();
    } }, name);
    names.set(l, label);
    if (l.children && l.opened === false) folded.add(i);
    const tip = h('span', { class: 'dim' }, l.children ? (folded.has(i) ? 'closed' : 'open') : [kindOf(l), l.opacity !== undefined && l.opacity < 0.995 ? `${Math.round(l.opacity * 100)}%` : '', l.blendMode && l.blendMode !== 'normal' ? l.blendMode : ''].filter(Boolean).join(', '));
    const row = h('div', null, check, label, tip);
    row.style.setProperty('--d', String(Math.min(depth, 8)));
    const li = h('li', null, row);
    items.push({ li, depth });
    rows.append(li);
  });
  fold();
  mark();
  const reset = button('As saved', () => { for (const [l, v] of saved) { on.set(l, v); boxes.get(l)!.checked = v; } mark(); draw(); });
  const { body } = layout(ctx, reset, said);
  reset.hidden = !flat.length;
  const files = (psd.linkedFiles ?? []).filter((f) => f.data?.length);
  if (flat.length || files.length) {
    const main = ctx.root.firstElementChild!;
    ctx.root.append(h('div', { class: 'psd' }, main, h('aside', { 'aria-label': 'Layers' },
      flat.length > 0 && h('h2', null, 'Layers'), rows,
      files.length > 0 && h('h2', null, 'Files placed inside'),
      files.length > 0 && h('ul', null, ...files.slice(0, 200).map((f) => h('li', null, h('div', null, h('span'), h('button', { type: 'button', class: 'link', onclick: () => ctx.openChild(f.name || 'embedded', new Blob([f.data as BlobPart])) }, f.name || 'Unnamed'))))))));
  }
  draw();
  const plate = place(body, screen, w, ht, ctx.signal, `Photoshop document, ${px(w, ht)}`).querySelector('.plate')!;
  plate.append(box);
};
export default render;
