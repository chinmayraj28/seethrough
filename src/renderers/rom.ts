import type { Renderer } from '../frame/contract';
import { h } from '../core/dom';
import { canvas, picture } from '../frame/kit';
import { drawTiles, readRom, TILE } from './lib/data-rom';
import { doc, kv, modes, sect } from './lib/data-ui';

const COLS = 32, ROWS = 32;
const grey = (n: number, flip: boolean) => Array.from({ length: n }, (_, i) => { const v = Math.round(((flip ? i : n - 1 - i) / (n - 1)) * 235 + 12); return [v, v, v]; });

const render: Renderer = async (ctx) => {
  const b = await ctx.bytes();
  const r = readRom(b, ctx.ext);
  ctx.facts([['System', r.system], ['Title', r.title], ...r.rows.filter(([, v]) => v)]);
  for (const w of r.warn) ctx.finding('warn', w);
  const about = () => doc(sect(r.title || r.system, r.icon && (() => { const c = canvas(r.icon.w, r.icon.h, r.icon.rgba); c.className = 'dv-icon'; c.setAttribute('role', 'img'); c.setAttribute('aria-label', 'Icon of the game'); return c; })(), kv([['System', r.system], ...r.rows])), r.titles?.length ? sect('Titles', kv(r.titles)) : null);
  const t = r.tiles;
  if (!t) { ctx.root.append(about()); return; }

  const each = TILE[t.kind], per = COLS * ROWS * each, pages = Math.max(1, Math.ceil(t.size / per));
  const tiles = () => {
    let page = 0, flip = t.kind === 'nes';
    const main = h('div', { class: 'dv-main' });
    const slide = h('input', { type: 'range', min: 0, max: pages - 1, value: 0, 'aria-label': 'Page of tiles', style: 'flex:1;min-width:120px;max-width:360px' });
    const where = h('span', { class: 'dim mono' });
    const draw = () => {
      const at = t.at + page * per, n = Math.min(COLS * ROWS, Math.ceil((t.at + t.size - at) / each)), p = drawTiles(b, at, n, COLS, t.kind, grey(t.kind === 'gba' ? 16 : 4, flip));
      const c = canvas(p.w, p.h, p.rgba);
      
      main.replaceChildren(picture(c, p.w * 2, p.h * 2, ctx.signal, { pixelated: true }));
      where.textContent = `${page + 1} of ${pages}, from byte 0x${at.toString(16)}`;
      slide.value = String(page);
      prev.disabled = !page;
      next.disabled = page === pages - 1;
    };
    const go = (n: number) => { page = Math.min(pages - 1, Math.max(0, n)); draw(); };
    const prev = h('button', { class: 'btn', onclick: () => go(page - 1) }, 'Previous'), next = h('button', { class: 'btn', onclick: () => go(page + 1) }, 'Next');
    const swap = h('button', { class: 'btn', 'aria-pressed': 'false', onclick: () => { flip = !flip; swap.setAttribute('aria-pressed', String(flip !== (t.kind === 'nes'))); draw(); } }, 'Swap light and dark');
    slide.oninput = () => go(+slide.value);
    draw();
    return h('div', { class: 'dv-under' }, h('div', { class: 'tools' }, h('span', null, t.what), pages > 1 && [prev, next, slide], where, swap), main);
  };
  ctx.root.append(modes([['Cartridge', about], ['Tile graphics', tiles]]));
};

export default render;
