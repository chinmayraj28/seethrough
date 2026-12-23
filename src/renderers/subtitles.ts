import type { Renderer } from '../frame/contract';
import { h } from '../core/dom';
import { MB } from '../core/bytes';
import { clock, parseSubs } from './lib/docs-subs';
import { plural } from './lib/docs-media';

const render: Renderer = async (ctx) => {
  const { cues, info } = parseSubs(await ctx.text(32 * MB), ctx.ext);
  if (!cues.length) throw new Error('No timed lines were found in this file.');
  const names = cues.some((c) => c.who);
  const end = cues.reduce((m, c) => Math.max(m, c.to ?? c.from), 0);
  const words = cues.reduce((n, c) => n + (c.text.match(/[\p{L}\p{N}']+/gu)?.length ?? 0), 0);
  const back = cues.filter((c) => c.to !== undefined && c.to < c.from).length;
  ctx.facts([['Lines', cues.length.toLocaleString('en')], ['Ends at', clock(end)], ['Words', words.toLocaleString('en')], ...info]);
  if (back) ctx.finding('info', `${plural(back, 'line')} ${back === 1 ? 'ends' : 'end'} before ${back === 1 ? 'it starts' : 'they start'}, so players may skip ${back === 1 ? 'it' : 'them'}.`);
  const find = h('input', { class: 'field', type: 'search', placeholder: 'Find a line', 'aria-label': 'Find a line' });
  const where = h('span', { class: 'dim', 'aria-live': 'polite' });
  const body = h('tbody');
  const LIMIT = 6000;
  const paint = () => {
    const q = find.value.trim().toLowerCase();
    const hit = q ? cues.filter((c) => c.text.toLowerCase().includes(q) || c.who?.toLowerCase().includes(q)) : cues;
    body.replaceChildren(...hit.slice(0, LIMIT).map((c) => h('tr', null,
      h('td', { class: 'mono r', title: c.to === undefined ? undefined : `${clock(c.from)} to ${clock(c.to)}` }, clock(c.from)),
      names ? h('td', { class: 'dim', style: { 'white-space': 'nowrap' } }, c.who?.slice(0, 40)) : null,
      h('td', { style: { 'white-space': 'pre-line' } }, c.text))));
    where.textContent = hit.length > LIMIT ? `First ${LIMIT.toLocaleString('en')} of ${hit.length.toLocaleString('en')} lines` : plural(hit.length, 'line');
  };
  let t = 0;
  find.oninput = () => { clearTimeout(t); t = window.setTimeout(paint, 120); };
  paint();
  ctx.root.append(h('div', { class: 'split' }, h('div', { class: 'tools' }, find, where), h('div', { style: { overflow: 'auto' }, tabindex: 0, role: 'region', 'aria-label': 'Lines' }, h('table', { class: 'rows' }, h('thead', null, h('tr', null, h('th', { class: 'r' }, 'Time'), names ? h('th', { style: { 'white-space': 'nowrap' } }, 'Speaker') : null, h('th', { style: { width: '100%' } }, 'Text'))), body))));
};
export default render;
