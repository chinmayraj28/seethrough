import { h } from '../../core/dom';
import { canvas, note, picture } from '../../frame/kit';
import { num } from './data-bin';
import { cellView, dataTable } from './data-ui';

/** Anything with a shape: NumPy arrays, HDF5 datasets, MATLAB matrices. */
export interface Nd {
  shape: number[];
  type: string;
  /** Column names when each item is a record. */
  fields?: string[];
  numeric: boolean;
  /** Number of the first item. MATLAB counts from 1. */
  base?: 0 | 1;
  /** Items from `lo` up to but not including `hi` in every dimension, last dimension fastest. */
  read(lo: number[], hi: number[]): ArrayLike<unknown> | Promise<ArrayLike<unknown>>;
}

const MAXCOLS = 1000;
const small = (v: unknown): unknown => (typeof v === 'bigint' && v >= -9007199254740991n && v <= 9007199254740991n ? Number(v) : v);

export const shapeText = (s: number[]) => (s.length ? s.map(num).join(' × ') : 'one value');

/** Rows and columns of an array. More dimensions get a number box each. */
export function ndView(a: Nd, o: { signal: AbortSignal; openChild?: (n: string, f: Blob) => void }): HTMLElement {
  const total = a.shape.reduce((n, x) => n * x, 1);
  if (!a.shape.length) {
    const box = h('div', { class: 'dv-doc' });
    void Promise.resolve(a.read([], [])).then((v) => {
      const x = small(v[0]);
      box.append(a.fields ? cellView('Value', Object.fromEntries(a.fields.map((f, i) => [f, small((x as unknown[])[i])]))) : cellView('Value', x, a.type, o.openChild));
    }, (e: Error) => box.append(note('This value could not be read', e.message)));
    return box;
  }
  if (!total) return h('div', { style: 'position:relative;height:100%' }, note('This array is empty', `Its shape is ${a.shape.join(' × ')}.`));
  const d = a.shape.length;
  const wide = d > 1 && !a.fields;
  const lead = a.shape.slice(0, wide ? d - 2 : d - 1);
  const at = lead.map(() => 0);
  const rows = a.shape[wide ? d - 2 : d - 1]!, full = wide ? a.shape[d - 1]! : 1, cols = Math.min(full, MAXCOLS);
  const per = Math.max(1, Math.min(128, Math.floor(20000 / cols)));
  const main = h('div', { class: 'dv-main' });
  let photo = false;

  const table = () => {
    const blocks = new Map<number, Promise<ArrayLike<unknown>>>();
    const row = async (i: number) => {
      const n = Math.floor(i / per), from = n * per, to = Math.min(rows, from + per);
      let p = blocks.get(n);
      if (!p) {
        p = Promise.resolve().then(() => a.read(wide ? [...at, from, 0] : [...at, from], wide ? [...at.map((x) => x + 1), to, cols] : [...at.map((x) => x + 1), to]));
        blocks.set(n, p);
        if (blocks.size > 200) blocks.delete(blocks.keys().next().value!);
      }
      const b = await p, k = i - from;
      if (a.fields) return Array.from(b[k] as ArrayLike<unknown>, small);
      return Array.from({ length: cols }, (_, c) => small(b[k * cols + c]));
    };
    return dataTable({ columns: a.fields ?? (wide ? Array.from({ length: cols }, (_, c) => (a.base ? String(c + 1) : `[${c}]`)) : ['Value']), rows, row, openChild: o.openChild,
      about: async (r, c) => cellView(`${a.base ? '(' : '['}${[...at, r, ...(wide ? [c] : [])].map((x) => x + (a.base ?? 0)).join(', ')}${a.base ? ')' : ']'}${a.fields ? ` ${a.fields[c]}` : ''}`, (await row(r))[c], a.fields ? '' : a.type, o.openChild) });
  };
  // Pictures: two dimensions in grey, or a last dimension of 3 or 4 in colour.
  const rgb = d >= 3 && (full === 3 || full === 4) && a.numeric;
  const ph = rgb ? a.shape[d - 3]! : rows, pw = rgb ? rows : full;
  const drawable = a.numeric && !a.fields && wide && pw >= 8 && ph >= 8 && pw * ph <= 16_000_000 && pw <= 16000 && ph <= 16000;
  const image = async (): Promise<Node> => {
    const lo = rgb ? [...at.slice(0, -1), 0, 0, 0] : [...at, 0, 0];
    const hi = rgb ? [...at.slice(0, -1).map((x) => x + 1), ph, pw, full] : [...at.map((x) => x + 1), ph, pw];
    const v = await a.read(lo, hi);
    let min = Infinity, max = -Infinity;
    for (let i = 0; i < v.length; i++) { const x = Number(v[i]); if (x < min) min = x; if (x > max) max = x; }
    if (rgb && min >= 0 && max > 1 && max <= 255) { min = 0; max = 255; } else if (rgb && min >= 0 && max <= 1) { min = 0; max = 1; }
    const k = max > min ? 255 / (max - min) : 0, px = new Uint8ClampedArray(pw * ph * 4);
    for (let i = 0; i < pw * ph; i++) {
      for (let c = 0; c < 3; c++) px[i * 4 + c] = (Number(v[rgb ? i * full + c : i]) - min) * k;
      px[i * 4 + 3] = rgb && full === 4 ? (Number(v[i * 4 + 3]) - min) * k : 255;
    }
    const cap = h('div', { class: 'dim mono', style: 'position:absolute;left:16px;bottom:22px;pointer-events:none' }, rgb ? '' : `black ${Number(min.toPrecision(5))}, white ${Number(max.toPrecision(5))}`);
    return h('div', { style: 'position:relative;height:100%' }, picture(canvas(pw, ph, px), pw, ph, o.signal, { pixelated: true }), cap);
  };
  let turn = 0;
  const show = async () => {
    const mine = ++turn;
    look.setAttribute('aria-pressed', String(photo));
    try {
      const n = photo ? await image() : table();
      if (mine === turn) main.replaceChildren(n);
    } catch (e) { if (mine === turn) main.replaceChildren(note('This array could not be shown', (e as Error).message)); }
  };
  const look = h('button', { class: 'btn', onclick: () => { photo = !photo; void show(); } }, 'As a picture');
  const boxes = lead.map((n, i) => {
    const box = h('input', { class: 'field mono', type: 'number', min: a.base ?? 0, max: n - 1 + (a.base ?? 0), value: a.base ?? 0, 'aria-label': `Index in dimension ${i + 1}`, style: 'width:86px' });
    box.oninput = () => { const x = Math.floor(+box.value) - (a.base ?? 0); if (x >= 0 && x < n) { at[i] = x; void show(); } };
    return h('label', { class: 'dim' }, `Dimension ${i + 1} `, box, ` of ${num(n)}`);
  });
  const tools = [h('span', { class: 'mono' }, `${shapeText(a.shape)}  ${a.type}`), ...boxes, full > cols && h('span', { class: 'dim' }, `First ${num(cols)} columns`), drawable && look];
  void show();
  return h('div', { class: 'dv-under' }, h('div', { class: 'tools' }, tools), main);
}

/** Copies a block out of a flat array held in memory. `f` is column-major order, as MATLAB and Fortran use. */
export function cut(data: ArrayLike<unknown>, shape: number[], lo: number[], hi: number[], f = false): unknown[] {
  const d = shape.length, step = new Array<number>(d);
  let s = 1;
  for (let k = 0; k < d; k++) { const i = f ? k : d - 1 - k; step[i] = s; s *= shape[i]!; }
  if (!d) return [data[0]];
  const out: unknown[] = [], at = [...lo];
  if (lo.some((x, i) => x >= hi[i]!)) return out;
  for (;;) {
    let p = 0;
    for (let i = 0; i < d - 1; i++) p += at[i]! * step[i]!;
    for (let j = lo[d - 1]!; j < hi[d - 1]!; j++) out.push(data[p + j * step[d - 1]!]);
    let i = d - 2;
    while (i >= 0 && ++at[i]! >= hi[i]!) { at[i] = lo[i]!; i--; }
    if (i < 0) return out;
  }
}
