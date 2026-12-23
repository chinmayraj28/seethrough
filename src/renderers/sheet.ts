import type { Ctx, Renderer } from '../frame/contract';
import { MB, size } from '../core/bytes';
import { h } from '../core/dom';
import { note } from '../frame/kit';
import { num } from './lib/data-bin';
import { cell, Csv, hasHeader } from './lib/data-csv';
import { Remote } from './lib/data-rpc';
import type { BookInfo, CellInfo, SheetSize } from './lib/data-sheet-worker';
import SheetWorker from './lib/data-sheet-worker?worker&inline';
import { cellView, dataTable, finder } from './lib/data-ui';

const MAXCOLS = 2000;

/** A, B, … Z, AA, AB … */
export function letters(i: number): string {
  let s = '';
  for (i++; i > 0; i = Math.floor((i - 1) / 26)) s = String.fromCharCode(65 + ((i - 1) % 26)) + s;
  return s;
}

const render: Renderer = (ctx) => (ctx.format.id === 'csv' ? csv(ctx) : book(ctx));

async function book(ctx: Ctx) {
  if (ctx.file.size > 200 * MB) throw new Error(`Workbooks can be opened up to 200 MB. This one is ${size(ctx.file.size)}.`);
  const b = await ctx.bytes();
  const far = new Remote(() => new SheetWorker(), ctx.signal);
  const info = await far.call<BookInfo>('open', [b], 180_000);
  if (ctx.signal.aborted) return;
  const { sheets, macros } = info;
  ctx.facts([['Sheets', num(sheets.length)], ...info.props.map(([k, v]): [string, string] => [({ LastAuthor: 'Last saved by', CreatedDate: 'Created', ModifiedDate: 'Changed' } as Record<string, string>)[k] ?? k, v]), ...(info.names ? [['Named ranges', num(info.names)] as [string, string]] : [])]);
  if (macros) {
    const all = macros.map((m) => m.text).join('\n');
    const auto = /\b(Workbook_Open|Auto_?Open|Workbook_Activate|Auto_?Close|Workbook_BeforeClose)\b/i.test(all);
    const reach = /\b(Shell|CreateObject|WScript|powershell|URLDownloadToFile|XMLHTTP|cmd(\.exe)?)\b/i.test(all);
    ctx.finding('danger', `This workbook contains macros, which are small programs.${auto ? ' They start by themselves when it is opened in Excel.' : ''}${reach ? ' They can start other programs or download files.' : ''} They were not run here.`);
  }
  if (sheets.some((s) => s.macro)) ctx.finding('danger', 'This workbook contains an old-style macro sheet, which can run commands. It was not run here.');
  const hidden = sheets.filter((s) => s.hidden);
  if (hidden.length) ctx.finding('warn', `${hidden.length === 1 ? 'A sheet is' : `${hidden.length} sheets are`} hidden in Excel: ${hidden.slice(0, 8).map((s) => s.name).join(', ')}${hidden.length > 8 ? ' and more' : ''}.`);

  const main = h('div', { class: 'dv-main' });
  const tabs = h('div', { class: 'dv-tabs', role: 'tablist', 'aria-label': 'Sheets' });
  const heads = new Map<number, boolean>();
  let now = 0;
  const show = async (i: number) => {
    now = i;
    [...tabs.children].forEach((t, n) => t.setAttribute('aria-selected', String(n === i)));
    if (i >= sheets.length) {
      main.replaceChildren(h('div', { class: 'dv-doc' }, h('div', null, macros!.map((m) => h('section', { class: 'dv-sect' }, h('h2', null, m.name), h('pre', { class: 'dv-pre' }, m.text))))));
      return;
    }
    const wait = setTimeout(() => main.replaceChildren(note('Reading the sheet')), 250);
    try {
      const s = await far.call<SheetSize>('size', [i], 180_000);
      if (now !== i || ctx.signal.aborted) return;
      if (s.odd.includes('dde')) ctx.finding('danger', 'A formula asks Excel to start another program. It was not run here.');
      if (s.odd.includes('web')) ctx.finding('warn', 'A formula loads something from the internet when the workbook is opened. It was blocked here.');
      ctx.facts([[`Size of ${sheets[i]!.name}`, `${num(s.rows)} rows, ${num(s.cols)} columns${s.formulas ? `, ${num(s.formulas)} formulas` : ''}`]]);
      if (!s.rows || !s.cols) { main.replaceChildren(note('This sheet is empty')); return; }
      const head = heads.get(i) ?? false;
      const off = head ? 1 : 0;
      const cols = Math.min(s.cols, MAXCOLS);
      const first = head ? (await far.call<unknown[][]>('rows', [i, 0, 1]))[0]! : [];
      const columns = Array.from({ length: cols }, (_, c) => { const x = first[c] as { text?: string } | string | null | undefined; return (x && typeof x === 'object' ? x.text : x == null ? '' : String(x)) || letters(c); });
      const blocks = new Map<number, Promise<unknown[][]>>();
      const row = async (r: number) => {
        r += off;
        const n = Math.floor(r / 128);
        let p = blocks.get(n);
        if (!p) { p = far.call<unknown[][]>('rows', [i, n * 128, Math.min(s.rows, n * 128 + 128)]); blocks.set(n, p); if (blocks.size > 200) blocks.delete(blocks.keys().next().value!); }
        return (await p)[r % 128] ?? [];
      };
      const toggle = h('button', { class: 'btn push', 'aria-pressed': String(head), onclick: () => { heads.set(i, !head); void show(i); } }, 'First row is headings');
      const t = dataTable({
        columns, rows: s.rows - off, row, empty: 'There are no rows under the headings',
        tools: [...finder((q, from) => far.call('find', [i, q, from + off]).then((x) => ((x as number) < 0 ? -1 : (x as number) - off)), (x) => t.jump(x)), s.cols > cols && h('span', { class: 'dim' }, `First ${num(cols)} of ${num(s.cols)} columns`), toggle],
        about: async (r, c) => {
          const x = await far.call<CellInfo>('cell', [i, r + off, c]);
          return h('div', null, h('div', { class: 'dv-cell' }, h('b', null, x.ref), h('span', { class: x.formula ? 'f' : undefined }, x.formula || x.text || 'empty'), x.kind && h('b', null, x.kind)),
            x.formula && h('div', { class: 'dv-cell' }, h('b', null, 'Result'), h('span', null, x.text || 'not stored in the file')),
            x.raw && h('div', { class: 'dv-cell' }, h('b', null, 'Stored as'), h('span', null, x.raw)),
            x.link && h('div', { class: 'dv-cell' }, h('b', null, 'Link'), h('span', null, x.link)),
            x.note && h('div', { class: 'dv-cell' }, h('b', null, 'Comment'), h('span', null, x.note)));
        },
      });
      main.replaceChildren(t);
    } catch (e) {
      if (now === i && !ctx.signal.aborted) main.replaceChildren(note('This sheet could not be shown', (e as Error).message));
    } finally { clearTimeout(wait); }
  };
  tabs.append(...sheets.map((s, i) => h('button', { role: 'tab', onclick: () => void show(i) }, s.hidden ? `${s.name} (hidden)` : s.name)),
    ...(macros?.length ? [h('button', { role: 'tab', onclick: () => void show(sheets.length) }, 'Macro code')] : []));
  ctx.root.append(h('div', { class: 'dv-under' }, main, tabs));
  await show(Math.max(0, sheets.findIndex((s) => !s.hidden)));
}

const SEPS: [string, string][] = [[',', 'Comma'], ['\t', 'Tab'], [';', 'Semicolon'], ['|', 'Vertical bar']];

async function csv(ctx: Ctx, forced?: string) {
  const t = await Csv.open(ctx.file, ctx.ext, forced);
  const main = h('div', { class: 'dv-main' });
  const count = h('span', { class: 'dim', 'aria-live': 'polite' });
  let head: boolean | undefined;
  let table: ReturnType<typeof dataTable> | undefined;
  const pick = h('select', { class: 'field', 'aria-label': 'Separator' }, SEPS.map(([v, n]) => h('option', { value: v, selected: v === t.sep }, n)), !SEPS.some(([v]) => v === t.sep) && h('option', { value: t.sep, selected: true }, t.sep));
  pick.onchange = () => { ctx.root.replaceChildren(); void csv(ctx, pick.value); };
  const toggle = h('button', { class: 'btn push', onclick: () => { head = !head; void show(); } }, 'First row is headings');
  const show = async () => {
    const was = main.querySelector('.grid');
    const top = was?.scrollTop ?? 0, left = was?.scrollLeft ?? 0;
    if (head === undefined) head = hasHeader(await Promise.all(Array.from({ length: Math.min(t.rows, 20) }, (_, i) => t.row(i))));
    toggle.setAttribute('aria-pressed', String(head));
    const off = head ? 1 : 0;
    const names = head ? await t.row(0) : [];
    const n = Math.min(MAXCOLS, Math.max(1, t.columns));
    const columns = Array.from({ length: n }, (_, c) => names[c]?.trim().slice(0, 200) || letters(c));
    table = dataTable({ columns, rows: Math.max(0, t.rows - off), row: async (i) => (await t.row(i + off)).map(cell), empty: 'There are no rows under the headings', about: async (r, c) => cellView(`${columns[c]}, row ${num(r + 1)}`, (await t.row(r + off))[c]) });
    main.replaceChildren(table);
    const g = main.querySelector('.grid');
    if (g && (top || left)) requestAnimationFrame(() => { g.scrollTop = top; g.scrollLeft = left; });
  };
  ctx.root.append(h('div', { class: 'dv-under' },
    h('div', { class: 'tools' }, finder((q, from) => t.find(q, from + (head ? 1 : 0), ctx.signal).then((x) => (x < 0 ? -1 : x - (head ? 1 : 0))), (i) => table?.jump(i)), count, toggle, pick), main));
  let shown = false;
  await new Promise<void>((ready, fail) => {
    void t.index(async (done) => {
      if (done < 1) count.textContent = `Counting rows, ${Math.round(done * 100)}%`;
      if (!shown && t.rows) { shown = true; await show(); ready(); }
    }, ctx.signal).then(async () => {
      if (ctx.signal.aborted) return ready();
      count.textContent = '';
      await show();
      ctx.facts([['Rows', num(Math.max(0, t.rows - (head ? 1 : 0)))], ['Columns', num(t.columns)], ['Separator', SEPS.find(([v]) => v === t.sep)?.[1] ?? t.sep], ['Text encoding', t.encoding]]);
      if (t.unclosed >= 0) ctx.finding('warn', `A quote that opens on row ${num(t.unclosed + 1)} never closes, so everything after it is in one cell.`);
      ready();
    }).catch(fail);
  });
}

export default render;
