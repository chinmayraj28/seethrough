import type { Renderer } from '../frame/contract';
import { url } from '../frame/kit';
import { h } from '../core/dom';
import { size } from '../core/bytes';
import { openOle, slidePictures, slideText, summary, wordText, type Ole } from './lib/docs-cfb';
import { blob, imageType, plural } from './lib/docs-media';
import './lib/docs-text.css';

const render: Renderer = async (ctx) => {
  const o = openOle(await ctx.bytes());
  ctx.facts(summary(o));
  if (o.has(/(^|\/)(VBA|_VBA_PROJECT(_CUR)?|Macros)(\/|$)/i)) ctx.finding('danger', 'This file contains macros. They were not run.');
  const objects = new Set(o.streams.map((s) => /^ObjectPool\/([^/]+)/.exec(s.path)?.[1]).filter(Boolean)).size;
  if (objects) ctx.finding('warn', `${plural(objects, 'embedded object')} ${objects === 1 ? 'is' : 'are'} packed inside this file. ${objects === 1 ? 'It was' : 'They were'} not opened.`);
  if (o.get('EncryptedPackage')) {
    ctx.facts([['Password', 'Needed to open']]);
    throw new Error('This Office document is locked with a password. Its contents are encrypted.');
  }
  const word = o.get('WordDocument'), slides = o.get('PowerPoint Document');
  if (word) return doc(ctx, o);
  if (slides) return deck(ctx, o);
  if (ctx.format.id === 'doc' || ctx.format.id === 'ppt') ctx.finding('warn', `The name says this is ${ctx.format.id === 'doc' ? 'a Word document' : 'a PowerPoint deck'}, but there is none inside.`);
  parts(ctx, o);
};

const scroll = (...kids: Node[]) => h('div', { class: 'text-scroll', tabindex: 0, role: 'region', 'aria-label': 'Document' }, kids);

function doc(ctx: Parameters<Renderer>[0], o: Ole) {
  const { main, notes } = wordText(o);
  const page = h('article', { class: 'sheet rtf' });
  let words = 0;
  for (const b of main) {
    if ('text' in b) { page.append(h('p', null, b.text || h('br'))); words += b.text.split(/\s+/).filter(Boolean).length; }
    else page.append(h('table', { class: 'lined' }, b.rows.map((r) => h('tr', null, r.map((c) => h('td', null, h('p', null, c.trim())))))));
  }
  if (notes.length) page.append(h('hr'), ...notes.map((n) => h('p', null, n)));
  if (!page.textContent?.trim()) page.replaceChildren(h('p', null, 'This document has no text in it.'));
  ctx.facts([['Words', `about ${words.toLocaleString('en')}`], ['Shown', 'Text and tables. Fonts and pictures of this old format are not shown.']]);
  ctx.root.append(scroll(page));
}

function deck(ctx: Parameters<Renderer>[0], o: Ole) {
  const all = slideText(o);
  const pics = slidePictures(o).map((b) => [b, imageType(b)] as const).filter((x) => x[1]);
  ctx.facts([['Slides', all.length], ['Shown', 'Text and pictures. The layout of this old format is not shown.']]);
  const page = h('div', { class: 'prose' });
  all.forEach((s, i) => page.append(h('section', null,
    h('h2', null, `${i + 1}. ${s.title || 'Untitled slide'}`),
    s.lines.length ? h('ul', null, s.lines.map((l) => h('li', null, l))) : null,
    s.notes.length ? h('blockquote', null, s.notes.map((n) => h('p', null, n))) : null)));
  if (pics.length) page.append(h('h2', null, 'Pictures'), ...pics.map(([b, t], i) => h('p', null, h('img', { src: url(blob(b, t), ctx.signal), alt: `Picture ${i + 1}`, loading: 'lazy' }))));
  ctx.root.append(h('div', { class: 'text-scroll' }, page));
}

function parts(ctx: Parameters<Renderer>[0], o: Ole) {
  ctx.facts([['Parts', o.streams.length]]);
  // Windows Installer squeezes its table names into unusual characters.
  const name = (p: string) => p.replace(/[\u3800-\u4840]/g, (c) => {
    const A = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz._';
    const n = c.charCodeAt(0);
    if (n === 0x4840) return '';
    return n >= 0x4800 ? A[n - 0x4800] ?? '' : (A[(n - 0x3800) & 63] ?? '') + (A[((n - 0x3800) >> 6) & 63] ?? '');
  }).replace(/[\x00-\x1f]/g, '');
  if (o.streams.some((s) => /[\u3800-\u4840]/.test(s.path))) ctx.finding('warn', 'This looks like a Windows Installer package. Opening it on Windows would install software.');
  ctx.root.append(h('div', { style: { height: '100%', overflow: 'auto' } }, h('table', { class: 'rows' },
    h('thead', null, h('tr', null, h('th', null, 'Part'), h('th', { class: 'r' }, 'Size'))),
    h('tbody', null, o.streams.slice(0, 5000).map((s) => h('tr', null,
      h('td', null, h('button', { class: 'link', onclick: () => ctx.openChild(name(s.path).split('/').pop() || 'part', blob(s.bytes)) }, name(s.path) || 'Unnamed')),
      h('td', { class: 'r' }, size(s.bytes.length))))))));
}
export default render;
