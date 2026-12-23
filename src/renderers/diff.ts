import type { Renderer } from '../frame/contract';
import { h } from '../core/dom';
import { MB } from '../core/bytes';
import { parseDiff, type DiffFile } from './lib/docs-diff';
import { plural } from './lib/docs-media';
import { contents } from './lib/docs-ui';
import './diff.css';

const render: Renderer = async (ctx) => {
  const { files, intro } = parseDiff(await ctx.text(64 * MB));
  if (!files.length) throw new Error('No changes in the usual patch format were found. The Source view shows the text.');
  const add = files.reduce((n, f) => n + f.added, 0), del = files.reduce((n, f) => n + f.removed, 0);
  ctx.facts([['Files', files.length.toLocaleString('en')], ['Lines added', add.toLocaleString('en')], ['Lines removed', del.toLocaleString('en')]]);
  if (files.some((f) => f.lines.some((l) => l.kind === '+' && /[\u202a-\u202e\u2066-\u2069]/.test(l.text)))) ctx.finding('danger', 'Added lines contain hidden characters that change reading order. The code can look different from what it does.');
  const boxes = files.slice(0, 5000).map((f, i) => section(f, i < 40 && files.length < 200));
  const body = h('div', { class: 'diff', tabindex: 0, role: 'region', 'aria-label': 'Changes' }, intro ? h('pre', { class: 'diff-intro' }, intro.slice(0, 20_000)) : null, boxes);
  const side = contents(files.slice(0, 5000).map((f, i) => ({ title: f.to || 'Unnamed file', depth: 0, go: () => { boxes[i]!.open = true; boxes[i]!.scrollIntoView(); } })), 'Files');
  ctx.root.append(h('div', { class: 'split' },
    h('div', { class: 'tools' }, side.button, h('span', null, `${plural(files.length, 'file')} changed`), count(add, del),
      files.length > 1 ? h('button', { class: 'btn push', onclick: (e: Event) => { const on = !boxes.every((b) => b.open); for (const b of boxes.slice(0, 400)) b.open = on; (e.target as HTMLElement).textContent = on ? 'Close all' : 'Open all'; } }, 'Open all') : null),
    h('div', { class: 'with-side' }, side.side, body)));
};

const count = (a: number, d: number) => h('span', { class: 'diff-count' }, h('span', { class: 'plus' }, `+${a.toLocaleString('en')}`), ' ', h('span', { class: 'minus' }, `\u2212${d.toLocaleString('en')}`));

function section(f: DiffFile, open: boolean): HTMLDetailsElement {
  const title = f.from !== f.to && f.from && f.to ? `${f.from} to ${f.to}` : f.to || f.from || 'Unnamed file';
  const box = h('details', null, h('summary', null, h('span', { class: 'diff-name' }, title), f.status !== 'changed' ? h('span', { class: 'dim' }, f.status) : null, count(f.added, f.removed)));
  let done = false;
  const fill = () => {
    if (done || !box.open) return;
    done = true;
    const LIMIT = 8000;
    const rows = f.lines.slice(0, LIMIT).map((l) => {
      const cls = l.kind === '+' ? 'add' : l.kind === '-' ? 'del' : l.kind === '@' ? 'hunk' : l.kind === '\\' ? 'end' : '';
      if (l.kind === '@') return h('tr', { class: cls }, h('td', { colspan: 2 }), h('td', null, l.text || `Line ${l.b}`));
      return h('tr', { class: cls }, h('td', null, l.a), h('td', null, l.b), h('td', null, h('i', { 'aria-hidden': 'true' }, l.kind === '-' ? '\u2212' : l.kind === '+' ? '+' : ' '), l.text.length > 5000 ? `${l.text.slice(0, 5000)} …` : l.text));
    });
    box.append(...f.note.map((n) => h('p', { class: 'dim diff-note' }, n)), h('div', { class: 'diff-lines' }, h('table', null, rows)));
    if (f.binary) box.append(h('p', { class: 'dim diff-note' }, 'This is not a text file, so its change cannot be shown as lines.'));
    else if (!f.lines.length && !f.note.length) box.append(h('p', { class: 'dim diff-note' }, 'No lines changed.'));
    if (f.lines.length > LIMIT) box.append(h('p', { class: 'dim diff-note' }, `${(f.lines.length - LIMIT).toLocaleString('en')} more lines are in the Source view.`));
  };
  box.addEventListener('toggle', fill);
  box.open = open;
  fill();
  return box;
}
export default render;
