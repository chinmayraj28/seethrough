import { h } from '../../core/dom';
import type { Renderer } from '../../frame/contract';
import './space-stage.css';

/** Layout shared by the 3D and drawing views: tools on top, the view below, an optional list beside it. */
export interface SpaceUi {
  tools: HTMLElement;
  view: HTMLElement;
  /** Text in the corner of the view, such as the grid size. */
  legend: HTMLElement;
  /** Adds a list beside the view and a button that shows and hides it. */
  side(label: string, content: HTMLElement): void;
}

export function spaceUi(root: HTMLElement, label: string): SpaceUi {
  const tools = h('div', { class: 'tools space-tools' });
  const legend = h('div', { class: 'space-legend' });
  const view = h('div', { class: 'space-view', tabindex: 0, role: 'group', 'aria-label': label }, legend);
  const body = h('div', { class: 'space-body' }, view);
  root.append(h('div', { class: 'split' }, tools, body));
  return {
    tools, view, legend,
    side(name, content) {
      const box = h('div', { class: 'space-side', role: 'region', 'aria-label': name }, content);
      box.hidden = root.clientWidth < 700;
      tools.append(toggle(name, !box.hidden, (on) => { box.hidden = !on; }));
      body.append(box);
    },
  };
}

export function toggle(label: string, on: boolean, change: (on: boolean) => void): HTMLButtonElement {
  const b = h('button', { class: 'btn', 'aria-pressed': String(on) }, label);
  b.onclick = () => {
    const now = b.getAttribute('aria-pressed') !== 'true';
    b.setAttribute('aria-pressed', String(now));
    change(now);
  };
  return b;
}

export function choice(label: string, options: [value: string, text: string][], value: string, change: (v: string) => void): HTMLSelectElement {
  const s = h('select', { class: 'field', 'aria-label': label }, options.map(([v, t]) => h('option', { value: v }, t)));
  s.value = value;
  s.onchange = () => change(s.value);
  return s;
}

export function slider(label: string, min: number, max: number, value: number, text: (v: number) => string, change: (v: number) => void) {
  const input = h('input', { type: 'range', min, max, step: 1, 'aria-label': label });
  input.value = String(value);
  const out = h('output', { class: 'mono dim' }, text(value));
  const set = (v: number) => { input.value = String(v); out.textContent = text(v); };
  input.oninput = () => { out.textContent = text(+input.value); change(+input.value); };
  return { el: h('label', { class: 'space-range' }, h('span', null, label), input, out), set, get: () => +input.value };
}

/** A list of things that can be shown and hidden, with an optional colour sample and nesting. */
export interface Item { label: string; note?: string; swatch?: string; depth?: number; on?: boolean; change?: (on: boolean) => void }
export function checklist(items: Item[]): { el: HTMLElement; boxes: (HTMLInputElement | null)[]; swatches: (HTMLElement | null)[] } {
  const boxes: (HTMLInputElement | null)[] = [];
  const swatches: (HTMLElement | null)[] = [];
  const el = h('ul', { class: 'space-list' }, items.map((it) => {
    const box = it.change ? h('input', { type: 'checkbox' }) : null;
    if (box) { box.checked = it.on !== false; box.onchange = () => it.change!(box.checked); }
    const sw = it.swatch !== undefined ? h('i', { class: 'space-swatch', style: { background: it.swatch } }) : null;
    boxes.push(box);
    swatches.push(sw);
    return h('li', { style: { 'padding-left': `${12 + Math.min(it.depth ?? 0, 8) * 14}px` } },
      h('label', { title: it.label }, box, sw, h('span', null, it.label), it.note ? h('small', { class: 'dim mono' }, it.note) : null));
  }));
  return { el, boxes, swatches };
}

/** Rounds to a readable number of digits. */
export function num(v: number): string {
  if (!Number.isFinite(v)) return '?';
  const a = Math.abs(v);
  const d = a >= 1000 ? 0 : a >= 100 ? 1 : a >= 1 ? 2 : a >= 0.01 ? 4 : 6;
  return Number(v.toFixed(d)).toLocaleString('en', { maximumFractionDigits: d });
}

/** '' means the file stores no unit. */
export type Unit = 'mm' | 'cm' | 'm' | 'in' | 'ft' | 'Å' | 'voxels' | '';
export function len(v: number, unit: Unit): string {
  if (unit === 'm' && v !== 0 && Math.abs(v) < 1) return Math.abs(v) < 0.01 ? `${num(v * 1000)} mm` : `${num(v * 100)} cm`;
  if (unit === 'mm' && Math.abs(v) >= 10_000) return `${num(v / 1000)} m`;
  return unit ? `${num(v)} ${unit}` : num(v);
}
/** Three sizes in one unit, chosen by the largest. */
export function dims(x: number, y: number, z: number, unit: Unit): string {
  const m = Math.max(x, y, z);
  let k = 1;
  let u: string = unit;
  if (unit === 'm' && m < 1) { k = m < 0.01 ? 1000 : 100; u = m < 0.01 ? 'mm' : 'cm'; }
  else if (unit === 'mm' && m >= 10_000) { k = 0.001; u = 'm'; }
  return `${num(x * k)} × ${num(y * k)} × ${num(z * k)}${u ? ` ${u}` : ''}`;
}

/** A volume given in cubic millimetres. */
export function cube(mm3: number): string {
  return mm3 >= 1e9 ? `${num(mm3 / 1e9)} m³` : mm3 >= 1e6 ? `${num(mm3 / 1e6)} litres` : mm3 >= 1000 ? `${num(mm3 / 1000)} cm³` : `${num(mm3)} mm³`;
}

/** 1, 2 or 5 times a power of ten, at or above `v`. */
export function nice(v: number): number {
  if (!(v > 0) || !Number.isFinite(v)) return 1;
  const p = 10 ** Math.floor(Math.log10(v));
  const f = v / p;
  return (f <= 1.0001 ? 1 : f <= 2.0001 ? 2 : f <= 5.0001 ? 5 : 10) * p;
}

export const pause = () => new Promise<void>((r) => setTimeout(r));
/** Two frames, so a note is really on screen before a long blocking call. */
export const painted = () => new Promise<void>((r) => { requestAnimationFrame(() => requestAnimationFrame(() => r())); setTimeout(r, 250); });
export const count = (n: number) => n.toLocaleString('en');
export const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
export const cssVar = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

/** Sentences written for people are plain Errors. Anything else a broken file sets off gets this one instead. */
export const guarded = (render: Renderer, sentence: string): Renderer => async (ctx) => {
  try {
    await render(ctx);
  } catch (e) {
    if (e instanceof Error && e.constructor !== Error && !(e instanceof DOMException)) throw new Error(sentence);
    throw e;
  }
};
