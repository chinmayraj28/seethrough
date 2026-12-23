import type { Renderer } from '../frame/contract';
import { h } from '../core/dom';
import { MB } from '../core/bytes';
import { parseRtf } from './lib/docs-rtf';
import { rtfView } from './lib/docs-rtfview';
import { host } from './lib/docs-page';
import { plural } from './lib/docs-media';
import './lib/docs-text.css';

const render: Renderer = async (ctx) => {
  const doc = parseRtf(await ctx.bytes(256 * MB));
  if (!doc.blocks.length) throw new Error('No text was found in this file. It is probably cut short.');
  if (doc.objects) ctx.finding('danger', `This document contains ${plural(doc.objects, 'embedded object')}. Objects in rich text files are often used to attack Word. ${doc.objects === 1 ? 'It was' : 'They were'} not opened.`);
  if (doc.template && /^(https?:|\\\\|ftp:)/i.test(doc.template.trim())) ctx.finding('danger', `This document loads its template from ${host(doc.template.trim()) || doc.template.trim().slice(0, 100)}. It was not loaded.`);
  const cap = (s: string) => s[0]!.toUpperCase() + s.slice(1);
  ctx.facts(Object.entries(doc.info).map(([k, v]) => [cap(k), v]));
  const page = rtfView(doc, ctx.signal);
  if (doc.notes.length) page.append(h('hr'), ...doc.notes.map((n, i) => h('div', { class: 'odt-note' }, h('sup', null, i + 1), ' ', n)));
  ctx.root.append(h('div', { class: 'text-scroll', tabindex: 0, role: 'region', 'aria-label': 'Document' }, page));
};
export default render;
