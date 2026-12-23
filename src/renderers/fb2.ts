import type { Renderer } from '../frame/contract';
import { url } from '../frame/kit';
import { h } from '../core/dom';
import { MB } from '../core/bytes';
import { all, at, kid, kids, parseXml } from './lib/docs-xml';
import { decode } from './lib/docs-zip';
import { blob, imageType, unbase64 } from './lib/docs-media';
import { book } from './lib/docs-ui';
import './lib/docs-text.css';

const TAG: Record<string, keyof HTMLElementTagNameMap> = { p: 'p', strong: 'strong', emphasis: 'em', strikethrough: 's', sub: 'sub', sup: 'sup', code: 'code', table: 'table', tr: 'tr', th: 'th', td: 'td', cite: 'blockquote', epigraph: 'blockquote', annotation: 'div', poem: 'div', stanza: 'p', date: 'p', 'text-author': 'p', subtitle: 'h4', style: 'span', section: 'section' };

const render: Renderer = async (ctx) => {
  const d = parseXml(decode(await ctx.bytes(256 * MB)), 'This book');
  if (d.documentElement.localName !== 'FictionBook') throw new Error('This file is not a FictionBook. Its first element is something else.');
  const info = kid(d.documentElement, 'description', 'title-info');
  const name = (a: Element) => ['first-name', 'middle-name', 'last-name', 'nickname'].map((n) => kid(a, n)?.textContent?.trim()).filter(Boolean).join(' ');
  const title = kid(info, 'book-title')?.textContent?.trim() ?? '';
  const seq = kid(info, 'sequence');
  ctx.facts([['Title', title], ['Author', kids(info, 'author').map(name).join(', ')], ['Series', seq ? `${at(seq, 'name') ?? ''} ${at(seq, 'number') ?? ''}`.trim() : ''], ['Language', kid(info, 'lang')?.textContent ?? ''], ['Year', kid(info, 'date')?.textContent ?? ''], ['Genre', kids(info, 'genre').map((g) => g.textContent).join(', ')]]);
  const pics = new Map(all(d, 'binary').map((b) => [at(b, 'id') ?? '', b]));
  const urls = new Map<string, string>();
  const picture = (e: Element): Node => {
    const id = (at(e, 'href') ?? '').replace(/^#/, '');
    let u = urls.get(id);
    if (!u && pics.has(id)) { const b = unbase64(pics.get(id)!.textContent ?? ''), t = imageType(b); if (t) urls.set(id, (u = url(blob(b, t), ctx.signal))); }
    return u ? h('img', { src: u, alt: at(e, 'alt') ?? '', loading: 'lazy' }) : h('span', { class: 'gone' }, 'Picture not in this file');
  };
  const where = new Map<string, number>();
  const conv = (n: Node, level: number, deep = 0): Node | null => {
    if (n.nodeType === 3 || n.nodeType === 4) return document.createTextNode(n.textContent ?? '');
    if (n.nodeType !== 1 || deep > 200) return null;
    const e = n as Element;
    const inner = () => [...e.childNodes].map((c) => conv(c, level, deep + 1)).filter((x): x is Node => !!x);
    const k = e.localName;
    if (k === 'image') return picture(e);
    if (k === 'empty-line') return h('br');
    if (k === 'v') return h('span', { style: { display: 'block' } }, inner());
    if (k === 'title') return h(`h${Math.min(6, level + 1)}` as 'h1', null, kids(e).flatMap((p, i) => [i ? h('br') : null, ...[...p.childNodes].map((c) => conv(c, level, deep + 1))]));
    if (k === 'a') {
      const to = at(e, 'href') ?? '';
      if (!to.startsWith('#')) return h('a', { href: /^https?:/i.test(to) ? to : undefined, title: to }, inner());
      const b = h('button', { class: 'link', onclick: () => { const i = where.get(to.slice(1)); if (i !== undefined) void reader.open(i, to.slice(1)); } }, inner());
      return at(e, 'type') === 'note' ? h('sup', null, b) : b;
    }
    const el = h(TAG[k] ?? 'div', { id: at(e, 'id') }, k === 'section' ? [...e.childNodes].map((c) => conv(c, level + 1, deep + 1)).filter((x): x is Node => !!x) : inner());
    return el;
  };
  const chapters: { title: string; show: () => Node }[] = [];
  const toc: { title: string; depth: number; chapter: number; anchor?: string }[] = [];
  const line = (e: Element | undefined) => kids(kid(e, 'title')).map((p) => p.textContent?.trim()).filter(Boolean).join(' ') || '';
  const sheet = (...n: (Node | null | undefined)[]) => h('article', { class: 'sheet book' }, n.filter((x): x is Node => !!x));
  const push = (t: string, nodes: Element[], show: () => Node) => {
    const i = chapters.length;
    chapters.push({ title: t, show });
    for (const n of nodes) for (const e of [n, ...all(n, '*')]) { const id = at(e, 'id'); if (id) where.set(id, i); }
    return i;
  };
  const cover = kid(info, 'coverpage', 'image'), about = kid(info, 'annotation');
  if (cover || about) { push('About', [], () => sheet(cover ? picture(cover) : null, h('h1', null, title), about ? conv(about, 1) : null)); toc.push({ title: 'About this book', depth: 0, chapter: 0 }); }
  for (const body of kids(d.documentElement, 'body')) {
    const label = at(body, 'name');
    const subs = kids(body, 'section');
    const front = kids(body).filter((e) => e.localName !== 'section');
    if (front.length) push(line(body), front, () => sheet(...front.map((e) => conv(e, 0))));
    for (const s of subs) {
      if (label && subs.length > 1) break;
      const i = push(line(s), [s], () => sheet(conv(s, 1)));
      toc.push({ title: line(s) || `Part ${i + 1}`, depth: 0, chapter: i });
      const walk = (p: Element, depth: number) => { if (depth < 8) for (const c of kids(p, 'section')) { const t = line(c); if (t) { if (!at(c, 'id')) c.setAttribute('id', `s-${i}-${toc.length}`); toc.push({ title: t, depth, chapter: i, anchor: at(c, 'id') }); } walk(c, depth + 1); } };
      walk(s, 1);
    }
    if (label && subs.length > 1) { const i = push(label, subs, () => sheet(...subs.map((s) => conv(s, 2)))); toc.push({ title: line(body) || label[0]!.toUpperCase() + label.slice(1), depth: 0, chapter: i }); }
  }
  if (!chapters.length) throw new Error('This book has no text in it.');
  const reader = book(ctx.root, chapters, toc);
  await reader.open(0);
};
export default render;
