import { h } from '../../core/dom';
import { url } from '../../frame/kit';
import { blob, imageType } from './docs-media';
import type { Block, Para, Rtf, Run } from './docs-rtf';

const PT = 1 / 20; // RTF measures in twentieths of a point
const safeLink = (s: string) => /^(https?:|mailto:|#)/i.test(s);

export function rtfView(doc: Rtf, signal: AbortSignal): HTMLElement {
  const out = h('article', { class: 'sheet rtf' });
  const run = (r: Run): Node => {
    if (r.pic) {
      const t = r.pic.type === 'dib' ? '' : imageType(r.pic.data);
      if (!t) return h('span', { class: 'gone' }, 'Picture in a format browsers cannot draw');
      const i = h('img', { alt: 'Picture', src: url(blob(r.pic.data, t), signal) });
      if (r.pic.w) i.style.width = `${Math.min(2000, r.pic.w * PT)}pt`;
      return i;
    }
    let e: HTMLElement = h(r.sup ? 'sup' : r.sub ? 'sub' : 'span', null, r.text);
    const s = e.style;
    if (r.b) s.fontWeight = '700';
    if (r.i) s.fontStyle = 'italic';
    if (r.u || r.s) s.textDecoration = `${r.u ? 'underline' : ''} ${r.s ? 'line-through' : ''}`;
    if (r.caps) s.textTransform = 'uppercase';
    if (r.size) s.fontSize = `${r.size}pt`;
    if (r.color) s.color = r.color;
    if (r.bg) s.backgroundColor = r.bg;
    if (r.font) s.fontFamily = family(r.font);
    if (r.link && safeLink(r.link)) { const a = h('a', { href: r.link, title: r.link }); a.append(e); e = a; }
    return e;
  };
  const para = (p: Para): HTMLElement => {
    const e = h(p.head !== undefined && p.head < 6 ? (`h${p.head + 1}` as 'h1') : 'p', null, p.runs.map(run));
    if (!p.runs.length) e.append(h('br'));
    const s = e.style;
    if (p.align) s.textAlign = p.align;
    if (p.left) s.marginLeft = `${clamp(p.left * PT, 0, 300)}pt`;
    if (p.right) s.marginRight = `${clamp(p.right * PT, 0, 200)}pt`;
    if (p.first && !p.mark) s.textIndent = `${clamp(p.first * PT, -200, 200)}pt`;
    if (p.before) s.marginTop = `${clamp(p.before * PT, 0, 100)}pt`;
    if (p.after) s.marginBottom = `${clamp(p.after * PT, 0, 100)}pt`;
    if (p.mark) { const m = h('span', { class: 'rtf-mark' }, p.mark === '\u00b7' ? '\u2022' : p.mark); e.prepend(m); e.classList.add('rtf-item'); if (!p.left) s.marginLeft = '18pt'; }
    if (p.page) e.classList.add('rtf-break');
    return e;
  };
  const block = (b: Block): Node => {
    if ('p' in b) return para(b.p);
    const wide = Math.max(1, ...b.rows.map((r) => r.reduce((n, c) => n + Math.max(0, c.width ?? 0), 0)));
    const lined = b.rows.some((r) => r.some((c) => c.line));
    return h('table', { class: lined ? 'lined' : undefined }, b.rows.map((r) => h('tr', null, r.map((c) => {
      const d = h('td', null, c.paras.map(block));
      if (c.width) d.style.width = `${(c.width / wide) * 100}%`;
      if (c.bg) d.style.backgroundColor = c.bg;
      return d;
    }))));
  };
  for (const b of doc.blocks) out.append(block(b));
  if (!out.textContent?.trim() && !out.querySelector('img, .gone')) out.replaceChildren(h('p', null, 'This document is empty.'));
  return out;
}
const clamp = (n: number, a: number, z: number) => Math.min(z, Math.max(a, n));

/** A font from the file, then something close that the device has. */
export function family(name: string): string {
  const n = name.replace(/["\\;{}]/g, '');
  const mono = /courier|consol|mono|menlo|code/i.test(n), serif = /times|georgia|garamond|cambria|roman|serif|book|palatino|minion|century|baskerville|didot/i.test(n) && !/sans/i.test(n);
  return `"${n}", ${mono ? 'monospace' : serif ? 'Georgia, "Times New Roman", serif' : 'Arial, Helvetica, sans-serif'}`;
}
