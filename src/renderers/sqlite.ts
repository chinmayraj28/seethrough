import type { Renderer } from '../frame/contract';
import { size } from '../core/bytes';
import { h } from '../core/dom';
import { note } from '../frame/kit';
import { num } from './lib/data-bin';
import { Remote } from './lib/data-rpc';
import type { Column, Opened, Page, Thing } from './lib/data-sqlite-worker';
import SqlWorker from './lib/data-sqlite-worker?worker&inline';
import { cellView, dataTable, doc, finder, kv, picker, pre, sect, table, type Item } from './lib/data-ui';

const BLOCK = 100;

/** Data kept in the worker shows as its size. */
const kept = (v: unknown): v is { bytes: number } => typeof v === 'object' && v !== null && !(v instanceof Uint8Array) && 'bytes' in v;
const seen = (v: unknown) => (kept(v) ? `${size(v.bytes)} of data` : v);

const render: Renderer = async (ctx) => {
  const [bytes, wasm] = await Promise.all([ctx.bytes(), import('sql.js/dist/sql-wasm-browser.wasm?bytes')]);
  if (bytes.length < 512) throw new Error('This database is damaged or cut short.');
  const v = new DataView(bytes.buffer);
  const page = v.getUint16(16), claimed = v.getUint32(28);
  let opened: Opened | undefined;
  const far = new Remote(() => new SqlWorker(), ctx.signal, async (r) => { opened = await r.first<Opened>('open', [wasm.default, bytes]); });
  await far.call('query', ['SELECT 1']);
  if (ctx.signal.aborted || !opened) return;
  const { things, facts } = opened;
  if (claimed * (page === 1 ? 65536 : page) > bytes.length) ctx.finding('warn', 'The database is shorter than it says it should be, so some rows may be missing.');
  const of = (t: Thing['type']) => things.filter((x) => x.type === t);
  ctx.facts([['Tables', num(of('table').length)], ['Views', of('view').length || ''], ['Indexes', of('index').length || ''], ['Triggers', of('trigger').length || ''], ...facts]);

  const open = async (t: Thing): Promise<Node> => {
    const rows = t.rows ?? (await far.call<number>('count', [t.name]));
    const head = await far.call<Page>('page', [t.name, 0, BLOCK]);
    const blocks = new Map<number, Promise<Page>>([[0, Promise.resolve(head)]]);
    const row = async (i: number) => {
      const n = Math.floor(i / BLOCK);
      let p = blocks.get(n);
      if (!p) { p = far.call<Page>('page', [t.name, n * BLOCK, BLOCK]); blocks.set(n, p); if (blocks.size > 100) blocks.delete(blocks.keys().next().value!); }
      return (await p).rows[i % BLOCK] ?? [];
    };
    const box = h('div', { style: 'height:100%' });
    const shape = h('button', { class: 'btn push' }, 'Structure');
    const back = h('button', { class: 'btn', onclick: () => box.replaceChildren(grid) }, 'Back to rows');
    shape.onclick = async () => {
      const s = await far.call<{ columns: Column[]; links: [string, string][] }>('shape', [t.name]);
      const more = things.filter((x) => x.on === t.name && x.type !== 'table' && x.type !== 'view');
      box.replaceChildren(doc(sect(t.name, back),
        sect('Columns', table(['Name', 'Type', 'Rules', 'Default'], s.columns.map((c) => [c.name, c.type, c.key, c.value]))),
        s.links.length > 0 && sect('Links to other tables', kv(s.links)),
        t.sql !== '' && sect('Created with', pre(t.sql)), ...more.map((x) => sect(`${x.type === 'index' ? 'Index' : 'Trigger'} ${x.name}`, x.sql ? pre(x.sql) : 'Made automatically for a unique column'))));
    };
    const grid = dataTable({
      columns: head.columns, rows, row: async (i) => (await row(i)).map(seen), empty: 'This table is empty',
      tools: [...finder((q, from) => far.call('find', [t.name, q, from, head.columns]), (i) => grid.jump(i)), h('span', { class: 'dim' }, `${num(rows)} ${rows === 1 ? 'row' : 'rows'}`), shape],
      about: async (r, c) => {
        let x = (await row(r))[c];
        if (kept(x)) x = await far.call('cell', [t.name, r, c]);
        return cellView(`${head.columns[c]}, row ${num(r + 1)}`, x, '', ctx.openChild, `${t.name}-${head.columns[c]}-${r + 1}`);
      },
    });
    box.append(grid);
    return box;
  };

  const first = of('table').find((t) => !t.name.startsWith('sqlite_')) ?? of('view')[0];
  const sql = h('textarea', { class: 'field mono', rows: 4, spellcheck: false, 'aria-label': 'SQL', style: 'width:100%;resize:vertical;display:block' });
  sql.value = first ? `SELECT * FROM "${first.name.replace(/"/g, '""')}" LIMIT 100` : 'SELECT sqlite_version()';
  const out = h('div', { class: 'dv-main' }, note('Results appear here', 'Queries can read this database but not change it.'));
  const says = h('span', { class: 'dim', 'aria-live': 'polite' });
  const go = h('button', { class: 'btn' }, 'Run');
  const run = async () => {
    go.disabled = true;
    says.textContent = 'Running';
    try {
      const r = await far.call<Page & { ms: number }>('query', [sql.value], 20_000);
      says.textContent = `${num(r.rows.length)}${r.more ? ' rows shown, there are more' : r.rows.length === 1 ? ' row' : ' rows'} in ${r.ms < 1 ? 'under 1' : Math.round(r.ms)} ms`;
      out.replaceChildren(r.columns.length ? dataTable({ columns: r.columns, rows: r.rows.length, row: (i) => r.rows[i]!.map(seen), openChild: ctx.openChild, empty: 'No rows match' }) : note('Done', 'This statement returns nothing.'));
    } catch (e) { says.textContent = ''; out.replaceChildren(note('The query did not run', (e as Error).message)); } finally { go.disabled = false; }
  };
  go.onclick = run;
  sql.onkeydown = (e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); void run(); } };
  const ask = h('div', { class: 'dv-under' }, h('div', { class: 'tools' }, sql, go, h('span', { class: 'dim' }, 'or Ctrl+Enter'), says), out);

  const items: Item[] = [
    ...[...of('table'), ...of('view')].map((t): Item => ({ label: t.name, side: t.rows === null ? '' : num(t.rows), group: t.type === 'view' ? 'Views' : 'Tables', open: () => open(t) })),
    { label: 'Run a query', group: 'SQL', open: () => ask },
  ];
  const at = first ? items.findIndex((i) => i.label === first.name) : 0;
  ctx.root.append(picker(items, { label: 'Tables', start: Math.max(0, at), signal: ctx.signal }));
};

export default render;
