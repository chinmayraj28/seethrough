import { h } from '../../core/dom';
import type { Ctx } from '../../frame/contract';
import { picture, url } from '../../frame/kit';
import { Plain } from './media-plain';
import './media-ui.css';

export { Plain, sentence } from './media-plain';

/** A control row over a body that fills what is left. The row is left out when it is empty. */
export function layout(ctx: Ctx, ...tools: (Node | null | false | undefined)[]): { tools: HTMLElement; body: HTMLElement } {
  const row = h('div', { class: 'tools' }, ...tools);
  const body = h('div', { class: 'media-body' });
  row.hidden = !row.childNodes.length;
  ctx.root.append(h('div', { class: 'media' }, row, body));
  return { tools: row, body };
}

export function button(label: string, onclick: () => void, pressed?: boolean): HTMLButtonElement {
  return h('button', { class: 'btn', type: 'button', 'aria-pressed': pressed === undefined ? undefined : String(pressed), onclick }, label);
}

export interface Slider { el: HTMLElement; input: HTMLInputElement; set: (v: number) => void; get: () => number }

export function slider(
  label: string,
  o: { min: number; max: number; step?: number; value: number; show?: (v: number) => string },
  oninput: (v: number) => void,
): Slider {
  const show = o.show ?? ((v: number) => String(v));
  const input = h('input', { type: 'range', min: o.min, max: o.max, step: o.step ?? 1, 'aria-label': label });
  input.value = String(o.value);
  const out = h('output', null, show(o.value));
  const say = () => { out.textContent = show(+input.value); input.setAttribute('aria-valuetext', out.textContent); };
  input.addEventListener('input', () => { say(); oninput(+input.value); });
  return { el: h('label', { class: 'slide' }, h('span', { class: 'dim' }, label), input, out), input, set: (v) => { input.value = String(v); say(); }, get: () => +input.value };
}

export function choice(label: string, options: string[], onchange: (i: number) => void, value = 0): HTMLSelectElement {
  const s = h('select', { class: 'field', 'aria-label': label }, ...options.map((o, i) => h('option', { value: i }, o)));
  s.value = String(value);
  s.style.maxWidth = '100%';
  s.addEventListener('change', () => onchange(+s.value));
  return s;
}

/** Previous and next, with a count. Page Up and Page Down work too while the view has focus. */
export function pager(ctx: Ctx, n: number, word: string, onchange: (i: number) => void): HTMLElement {
  let at = 0;
  const where = h('span', { 'aria-live': 'polite' });
  const say = () => { where.textContent = `${word} ${at + 1} of ${n}`; prev.disabled = at === 0; next.disabled = at === n - 1; };
  const go = (i: number) => {
    i = Math.max(0, Math.min(n - 1, i));
    if (i !== at) { at = i; say(); onchange(i); }
  };
  const prev = h('button', { class: 'btn', onclick: () => go(at - 1) }, 'Previous');
  const next = h('button', { class: 'btn', onclick: () => go(at + 1) }, 'Next');
  say();
  ctx.root.addEventListener('keydown', (e) => {
    if (e.key === 'PageDown') { e.preventDefault(); go(at + 1); }
    if (e.key === 'PageUp') { e.preventDefault(); go(at - 1); }
  });
  return h('div', { class: 'pager' }, prev, where, next);
}

export function clock(s: number): string {
  if (!Number.isFinite(s) || s < 0) return '0:00';
  const t = Math.floor(s);
  const hh = Math.floor(t / 3600), m = Math.floor(t / 60) % 60, x = String(t % 60).padStart(2, '0');
  return hh ? `${hh}:${String(m).padStart(2, '0')}:${x}` : `${m}:${x}`;
}

/** Like clock(), but keeps the fraction of short things. */
export const span = (s: number) => (s < 60 ? `${Number(s.toFixed(2))} s` : clock(s));

export const rest = () => new Promise<void>((r) => setTimeout(r));

/** A colour from the current theme, for canvases. */
export const ink = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(`--${name}`).trim();

export function onTheme(signal: AbortSignal, f: () => void) {
  window.addEventListener('themechange', f, { signal });
}

/** Loads a picture through <img>, so the browser's own decoder does the work. */
export async function loadImage(blob: Blob, signal: AbortSignal, why = 'The browser could not decode this picture. The file is probably damaged.'): Promise<HTMLImageElement> {
  const img = h('img', { alt: '', draggable: 'false' });
  img.src = url(blob, signal);
  await new Promise<void>((ok, no) => {
    img.onload = () => ok();
    img.onerror = () => no(new Plain(why));
  });
  return img;
}

/** Applies an EXIF orientation (1 to 8) by drawing onto a new canvas. */
export function orient(src: CanvasImageSource, w: number, ht: number, o: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  const turn = o >= 5 && o <= 8;
  c.width = turn ? ht : w;
  c.height = turn ? w : ht;
  const g = c.getContext('2d')!;
  const m: Record<number, [number, number, number, number, number, number]> = {
    2: [-1, 0, 0, 1, w, 0], 3: [-1, 0, 0, -1, w, ht], 4: [1, 0, 0, -1, 0, ht],
    5: [0, 1, 1, 0, 0, 0], 6: [0, 1, -1, 0, ht, 0], 7: [0, -1, -1, 0, ht, w], 8: [0, -1, 1, 0, 0, w],
  };
  if (m[o]) g.setTransform(...m[o]);
  g.drawImage(src, 0, 0, w, ht);
  return c;
}

/** Puts a picture in the body, replacing the last one. */
export function place(body: HTMLElement, el: HTMLElement, w: number, ht: number, signal: AbortSignal, label?: string, pixelated = false): HTMLElement {
  const box = picture(el, w, ht, signal, { pixelated });
  if (label) box.setAttribute('aria-label', label);
  body.replaceChildren(box);
  return box;
}

export const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en')} ${n === 1 ? one : many}`;
export const px = (w: number, ht: number) => `${w.toLocaleString('en')} × ${ht.toLocaleString('en')} pixels`;
