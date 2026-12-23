import { h } from '../../core/dom';
import { grid, note } from '../../frame/kit';
import { size } from '../../core/bytes';
import { hexdump, num } from './data-bin';
import { model, toText } from './data-values';
import './data-ui.css';

export type KV = [label: string, value: string | number | bigint | Node | null | undefined | false];

/** Labels and values in two columns. Empty values are left out. */
export function kv(rows: KV[]): HTMLElement {
  return h('dl', { class: 'dv-kv' }, rows.filter(([, v]) => v !== '' && v !== null && v !== undefined && v !== false)
    .map(([k, v]) => h('div', null, h('dt', null, k), h('dd', null, v instanceof Node ? v : String(v)))));
}

export function sect(title: string, ...kids: (Node | string | null | false | undefined)[]): HTMLElement {
  return h('section', { class: 'dv-sect' }, h('h2', null, title), kids);
}

/** A scrolling column of sections. */
export function doc(...kids: (Node | null | false | undefined)[]): HTMLElement {
  return h('div', { class: 'dv-doc', tabindex: 0 }, h('div', null, kids));
}

export function table(heads: string[], rows: (string | number | bigint | Node | null | undefined)[][], right: number[] = []): HTMLElement {
  return h('div', { class: 'dv-scroll' }, h('table', { class: 'rows dv-table' },
    h('thead', null, h('tr', null, heads.map((x, i) => h('th', { class: right.includes(i) ? 'r' : undefined }, x)))),
    h('tbody', null, rows.map((r) => h('tr', null, r.map((c, i) => h('td', { class: right.includes(i) ? 'r' : undefined }, c instanceof Node ? c : c == null ? '' : String(c))))))));
}

export const mono = (text: string) => h('span', { class: 'mono' }, text);
export const pre = (text: string) => h('pre', { class: 'dv-pre', tabindex: 0 }, text);
export const dump = (b: Uint8Array, base = 0, max = 65536) => pre(hexdump(b, base, max));

export interface Item {
  label: string;
  /** Short text at the right edge of the list, e.g. a row count. */
  side?: string;
  /** Heading this item sits under. Items of one group must be adjacent. */
  group?: string;
  depth?: number;
  open: () => Node | Promise<Node>;
}

/** A list on the left and a pane on the right. On narrow screens the list is a menu. */
export function picker(items: Item[], opts: { label: string; start?: number; signal?: AbortSignal }): HTMLElement & { go(i: number): void } {
  const pane = h('div', { class: 'dv-pane' });
  const nav = h('nav', { class: 'dv-nav', 'aria-label': opts.label });
  const menu = h('select', { class: 'field dv-menu', 'aria-label': opts.label });
  const buttons: HTMLButtonElement[] = [];
  let turn = 0;
  const go = (i: number) => {
    const mine = ++turn;
    buttons.forEach((b, n) => b.setAttribute('aria-current', String(n === i)));
    menu.value = String(i);
    const put = (n: Node) => { if (mine === turn && !opts.signal?.aborted) pane.replaceChildren(n); };
    const fail = (e: unknown) => put(note('This part could not be shown', e instanceof Error ? e.message.slice(0, 300) : String(e)));
    try {
      const got = items[i]!.open();
      if (got instanceof Promise) {
        const wait = setTimeout(() => put(note('Reading')), 250);
        got.then(put, fail).finally(() => clearTimeout(wait));
      } else put(got);
    } catch (e) { fail(e); }
  };
  let group: string | undefined;
  let box: HTMLElement = menu;
  items.forEach((it, i) => {
    if (it.group !== group) {
      group = it.group;
      if (group) { nav.append(h('h2', null, group)); box = h('optgroup', { label: group }); menu.append(box); } else box = menu;
    }
    const b = h('button', { onclick: () => go(i), title: it.label }, h('span', null, it.label), it.side && h('i', null, it.side));
    if (it.depth) b.style.paddingLeft = `${14 + it.depth * 14}px`;
    buttons.push(b);
    nav.append(b);
    box.append(h('option', { value: i }, `${'\u2003'.repeat(it.depth ?? 0)}${it.label}${it.side ? `  (${it.side})` : ''}`));
  });
  menu.addEventListener('change', () => go(+menu.value));
  nav.addEventListener('keydown', (e) => {
    const d = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
    if (!d || at < 0) return;
    e.preventDefault();
    buttons[Math.min(buttons.length - 1, Math.max(0, at + d))]!.focus();
  });
  const el = Object.assign(h('div', { class: 'dv-pick' }, h('div', { class: 'dv-menubar' }, menu), nav, pane), { go });
  if (items.length) go(opts.start ?? 0);
  else pane.append(note('Nothing in here'));
  return el;
}

/** Makes a row source safe: a failed read shows its reason in the first cell. */
export function guard(row: (i: number) => readonly unknown[] | Promise<readonly unknown[]>) {
  const bad = (e: unknown) => [`Could not read: ${e instanceof Error ? e.message : String(e)}`];
  return (i: number) => {
    try {
      const r = row(i);
      return r instanceof Promise ? r.catch(bad) : r;
    } catch (e) { return bad(e); }
  };
}

/** Arrow keys move the selected cell of a kit grid. A move is a click on the next cell. */
function arrows(el: HTMLElement, rows: number, at: { row: number; col: number }) {
  el.addEventListener('keydown', (e) => {
    if (at.row < 0 || e.metaKey || e.ctrlKey || e.altKey) return;
    const step = { ArrowDown: [1, 0], ArrowUp: [-1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] }[e.key];
    if (!step) return;
    e.preventDefault();
    const row = Math.min(rows - 1, Math.max(0, at.row + step[0]!)), col = Math.max(0, at.col + step[1]!);
    const find = () => el.querySelector<HTMLElement>(`.cell[data-r="${row}"][data-c="${col}"]`);
    const press = (tries: number) => {
      const c = find();
      if (!c) { if (tries) { el.scrollLeft += step[1]! * 120; el.scrollTop += step[0]! * 28; requestAnimationFrame(() => requestAnimationFrame(() => press(tries - 1))); } return; }
      const x = parseFloat(c.style.left), w = parseFloat(c.style.width), y = parseFloat(c.style.top) - el.scrollTop;
      if (x + w > el.scrollLeft + el.clientWidth) el.scrollLeft = x + w - el.clientWidth;
      if (x < el.scrollLeft + 60) el.scrollLeft = x - 60;
      if (y < 28) el.scrollTop -= 28 - y; else if (y + 28 > el.clientHeight) el.scrollTop += y + 28 - el.clientHeight;
      c.click();
    };
    press(3);
  });
}

/** Copies text. The sealed frame has no clipboard permission, so this uses the older command. */
export function copy(text: string): boolean {
  const t = h('textarea', { 'aria-hidden': 'true' });
  t.value = text;
  t.style.cssText = 'position:fixed;left:-999px;top:0';
  const was = document.activeElement as HTMLElement | null;
  document.body.append(t);
  t.select();
  let ok = false;
  try { ok = document.execCommand('copy'); } catch { /* not allowed */ }
  t.remove();
  was?.focus?.({ preventScroll: true });
  return ok;
}

export function copyButton(label: string, text: () => string): HTMLButtonElement {
  const b = h('button', { class: 'btn' }, label);
  b.onclick = () => {
    b.textContent = copy(text()) ? 'Copied' : 'Could not copy';
    setTimeout(() => { b.textContent = label; }, 1200);
  };
  return b;
}

/** Guesses an ending for bytes found inside another file, so the next frame can name them. */
export function sniffExt(b: Uint8Array): string {
  const s = String.fromCharCode(...b.subarray(0, 16));
  if (s.startsWith('\x89PNG')) return 'png';
  if (s.startsWith('\xff\xd8\xff')) return 'jpg';
  if (s.startsWith('GIF8')) return 'gif';
  if (s.startsWith('%PDF')) return 'pdf';
  if (s.startsWith('PK\x03\x04')) return 'zip';
  if (s.startsWith('RIFF') && s.slice(8, 12) === 'WEBP') return 'webp';
  if (s.startsWith('SQLite format 3')) return 'sqlite';
  if (s.startsWith('bplist')) return 'plist';
  if (s.startsWith('\x1f\x8b')) return 'gz';
  if (/^\s*[{[]/.test(s)) return 'json';
  if (/^\s*</.test(s)) return 'xml';
  return 'bin';
}

/** Scrolls a kit grid so a row is in view, then selects it. */
export function jump(el: HTMLElement, rows: number, i: number) {
  const full = (rows + 1) * 28, tall = Math.min(full, 15_000_000), vh = el.clientHeight || 600;
  const y = Math.max(0, Math.min(full - vh, i * 28 - vh / 2));
  el.scrollTop = full > tall ? (y / (full - vh)) * (tall - vh) : y;
  let n = 0;
  const pick = () => {
    const c = el.querySelector<HTMLElement>(`.cell.idx[data-r="${i}"]`);
    if (c) c.click(); else if (n++ < 40) requestAnimationFrame(pick);
  };
  requestAnimationFrame(pick);
}

export interface TableOptions {
  columns: string[];
  /** Type of each column, shown with the selected cell. */
  types?: string[];
  rows: number;
  row: (i: number) => readonly unknown[] | Promise<readonly unknown[]>;
  tools?: (Node | false | undefined)[];
  openChild?: (name: string, file: Blob) => void;
  /** Replaces the usual line about the selected cell. */
  about?: (row: number, col: number) => Node | Promise<Node>;
  /** Shown instead of a grid when there are no rows. */
  empty?: string;
}

/** A formatted number, as the kit's grid takes it, back to its text. */
const unwrap = (v: unknown) => (v && typeof v === 'object' && 'num' in v && 'text' in v ? (v as { text: string }).text : v);

/** The whole text of one cell, with a way to open data stored in it. */
export function cellView(label: string, v: unknown, type?: string, openChild?: TableOptions['openChild'], file = 'cell'): HTMLElement {
  const bytes = v instanceof Uint8Array ? v : null;
  const text = v === null || v === undefined ? 'empty' : typeof v === 'string' ? v : bytes ? size(bytes.length) : typeof v === 'object' && !(v instanceof Date) ? (toText(v) ?? 'Too large to show') : model.describe(v).text;
  const line = h('div', { class: 'dv-cell' }, h('b', null, label), h('span', { class: v == null ? 'dim' : undefined }, text.length > 100_000 ? `${text.slice(0, 100_000)}…` : text), type && h('b', null, type));
  if (!bytes?.length) return line;
  if (openChild) line.append(h('button', { class: 'btn', onclick: () => openChild(`${file.replace(/[^\w.-]+/g, '_').slice(0, 60) || 'cell'}.${sniffExt(bytes)}`, new Blob([bytes as BlobPart])) }, 'Open as a file'));
  return h('div', null, line, h('pre', { class: 'tv-full', style: 'white-space:pre' }, hexdump(bytes, 0, 512)));
}

/** A grid with a toolbar above and the selected cell in full below. */
export function dataTable(o: TableOptions): HTMLElement & { jump(i: number): void } {
  const columns = o.columns.length ? o.columns : ['Value'];
  const row = guard(o.row);
  const foot = h('div', { class: 'dv-foot', 'aria-live': 'polite', hidden: true });
  const main = h('div', { class: 'dv-main' });
  const el = h('div', { class: 'dv-under' }, o.tools?.some(Boolean) && h('div', { class: 'tools' }, o.tools), main, foot);
  if (!o.rows) { main.append(note(o.empty ?? 'No rows')); return Object.assign(el, { jump() {} }); }
  let turn = 0;
  const at = { row: -1, col: 0 };
  const g = grid({ columns, rows: o.rows, row, onRow: async (r, col) => {
    const c = Math.max(0, col), mine = ++turn;
    at.row = r;
    at.col = c;
    const name = o.columns[c] ?? 'Value';
    const n = o.about ? await o.about(r, c) : cellView(`${name}, row ${num(r + 1)}`, unwrap((await row(r))[c]), o.types?.[c], o.openChild, `${name}-${r + 1}`);
    if (mine === turn) { foot.hidden = false; foot.replaceChildren(n); }
  } });
  arrows(g, o.rows, at);
  main.append(g);
  return Object.assign(el, { jump: (i: number) => jump(g, o.rows, i) });
}

/** A find box that steps through matching rows. `next` returns the row or -1. */
export function finder(next: (q: string, from: number, say: (s: string) => void) => Promise<number>, go: (i: number) => void, label = 'Find in rows'): Node[] {
  const box = h('input', { class: 'field', type: 'search', placeholder: 'Find', 'aria-label': label });
  const says = h('span', { class: 'dim', 'aria-live': 'polite' });
  let from = 0, busy = false;
  box.oninput = () => { from = 0; says.textContent = ''; };
  box.onkeydown = async (e) => {
    if (e.key !== 'Enter' || !box.value || busy) return;
    busy = true;
    says.textContent = 'Looking';
    try {
      const at = await next(box.value, from, (s) => { says.textContent = s; });
      if (at < 0) { says.textContent = from ? 'No more. Press Enter to start again.' : 'Not found'; from = 0; } else { says.textContent = `Row ${num(at + 1)}`; from = at + 1; go(at); }
    } catch (err) { says.textContent = (err as Error).message; } finally { busy = false; }
  };
  return [box, says];
}

/** Buttons in the toolbar that switch between a few whole views. */
export function modes(list: [label: string, open: () => Node | Promise<Node>][], tools: Node[] = []): HTMLElement {
  const main = h('div', { class: 'dv-main' });
  const made = new Map<number, Node>();
  let turn = 0;
  const buttons = list.map(([label], i) => h('button', { class: 'btn', onclick: () => void go(i) }, label));
  const go = async (i: number) => {
    const mine = ++turn;
    buttons.forEach((b, n) => b.setAttribute('aria-pressed', String(n === i)));
    try {
      const n = made.get(i) ?? (await list[i]![1]());
      made.set(i, n);
      if (mine === turn) main.replaceChildren(n);
    } catch (e) { if (mine === turn) main.replaceChildren(note('This part could not be shown', e instanceof Error ? e.message.slice(0, 300) : String(e))); }
  };
  void go(0);
  return h('div', { class: 'dv-under' }, h('div', { class: 'tools' }, buttons, tools), main);
}
