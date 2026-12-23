import type { Renderer } from '../frame/contract';
import { h } from '../core/dom';
import { MB } from '../core/bytes';
import { markdown } from './lib/docs-md';
import { report } from './lib/docs-page';
import { contents } from './lib/docs-ui';

const render: Renderer = async (ctx) => {
  let text = await ctx.text(16 * MB);
  const front = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/.exec(text);
  if (front) text = text.slice(front[0].length);
  const { node, kept, heads } = markdown(text);
  report(ctx, kept, 'document');
  const page = h('article', { class: 'prose' }, front ? h('pre', null, h('code', null, front[1]!)) : null, node);
  if (!text.trim() && !front) page.append(h('p', { class: 'dim' }, 'This document is empty.'));
  const missing = page.querySelectorAll('.gone').length - kept.remote.size;
  if (missing > 0) ctx.finding('info', 'Some pictures are stored next to this file, not in it, so they are not shown.');
  ctx.facts([['Words', (text.match(/[\p{L}\p{N}]+/gu) ?? []).length.toLocaleString('en')], ['Headings', heads.length || '']]);
  const side = contents(heads.map((e) => ({ title: e.textContent ?? '', depth: +e.localName[1]! - Math.min(...heads.map((x) => +x.localName[1]!)), go: () => e.scrollIntoView() })));
  const body = h('div', { tabindex: 0, role: 'region', 'aria-label': 'Document' }, page);
  if (heads.length > 2) ctx.root.append(h('div', { class: 'split' }, h('div', { class: 'tools' }, side.button), h('div', { class: 'with-side' }, side.side, body)));
  else ctx.root.append(page);
};
export default render;
