import type { Ctx, Renderer } from '../frame/contract';
import { url } from '../frame/kit';
import { h, svg } from '../core/dom';
import { startsWith } from '../core/bytes';
import { decode, openZip, resolvePath, type Zip } from './lib/docs-zip';
import { all, at, kid, kids, parseXml, type El } from './lib/docs-xml';
import { blob, imageType, plural, unbase64 } from './lib/docs-media';
import { host } from './lib/docs-page';
import { fitWidth } from './lib/docs-office';
import { family } from './lib/docs-rtfview';
import './lib/docs-text.css';
import './deck.css';

type Css = Record<string, string>;
interface Style { parent?: string; css: Css; fill?: string; stroke?: string; line?: string; list?: string; master?: string }
type Lists = Map<string, { type: string; bullet?: string; left?: string }[]>;

const render: Renderer = async (ctx) => {
  const b = await ctx.bytes();
  let zip: Zip | null = null;
  let content: Document, styles: Document | null = null;
  if (startsWith(b, 'PK')) {
    zip = openZip(b);
    if (zip.has('META-INF/manifest.xml') && /encryption-data/.test(zip.text('META-INF/manifest.xml'))) { ctx.facts([['Password', 'Needed to open']]); throw new Error('This document is locked with a password.'); }
    if (!zip.has('content.xml')) throw new Error('This document is damaged. The part that holds its text is missing.');
    content = zip.xml('content.xml');
    if (zip.has('styles.xml')) styles = zip.xml('styles.xml');
  } else content = parseXml(decode(b), 'This document');
  const body = kid(content.documentElement, 'body') ?? all(content, 'body')[0];
  const text = kid(body, 'text'), show = kid(body, 'presentation') ?? kid(body, 'drawing');
  if (!text && !show) throw new Error('This file has no OpenDocument text or slides in it.');
  if (zip?.names.some((n) => /^(Basic|Scripts)\/.+\/.+/.test(n) && !/script-l[bc]\.xml$/.test(n))) ctx.finding('danger', 'This document contains macros. They were not run.');

  const { map, lists, pages } = readStyles([styles, content]);
  meta(ctx, zip, content);
  const outside = new Set<string>();
  const cache = new Map<string, string | undefined>();
  const odd = new Set<string>(); // in the file, but not a picture browsers can draw
  const image = (e: El): string | undefined => {
    const ref = at(e, 'href');
    const raw = kid(e, 'binary-data')?.textContent;
    const key = ref ?? raw?.slice(0, 200) ?? '';
    if (cache.has(key)) return cache.get(key);
    let u: string | undefined;
    if (ref && /^(https?:|ftp:|\/\/)/i.test(ref)) { if (!outside.has(ref)) { outside.add(ref); ctx.finding('warn', `This document asks for a picture from ${host(ref)}. It was not loaded.`); } }
    else try {
      const d = raw ? unbase64(raw) : ref && zip?.has(ref.replace(/^\.\//, '')) ? zip.read(ref.replace(/^\.\//, '')) : null;
      const t = d ? imageType(d) : '';
      if (d && t) u = url(blob(d, t), ctx.signal); else if (d) odd.add(key);
    } catch { /* shown as missing */ }
    cache.set(key, u);
    return u;
  };
  const chain = (name: string | undefined, kind: string): Style => {
    const css: Css = {};
    const out: Style = { css };
    const line: Style[] = [];
    for (let s = map.get(`${kind}:${name}`), n = 0; s && n < 30; s = map.get(`${kind}:${s.parent}`), n++) line.unshift(s);
    for (const s of line) { Object.assign(css, s.css); for (const k of ['fill', 'stroke', 'line', 'list', 'master'] as const) if (s[k]) out[k] = s[k]; }
    return out;
  };
  const dress = (e: HTMLElement, name: string | undefined, kind: string) => { for (const [k, v] of Object.entries(chain(name, kind).css)) e.style.setProperty(k, v); return e; };

  let changes = 0, comments: string[] = [];
  const notes: HTMLElement[] = [];
  let nodes = 0;
  const inline = (p: Element, deep: number): Node[] => {
    const out: Node[] = [];
    if (deep > 100) return out;
    for (const n of p.childNodes) {
      if (nodes++ > 2_000_000) break;
      if (n.nodeType === 3 || n.nodeType === 4) { out.push(document.createTextNode((n.textContent ?? '').replace(/[\t\r\n ]+/g, ' '))); continue; }
      if (n.nodeType !== 1) continue;
      const e = n as Element;
      switch (e.localName) {
        case 'span': out.push(dress(h('span', null, inline(e, deep + 1)), at(e, 'style-name'), 'text')); break;
        case 'a': { const to = at(e, 'href') ?? ''; out.push(h('a', { href: /^(https?:|mailto:|#)/i.test(to) ? to.replace(/\|outline$/, '') : undefined, title: to }, inline(e, deep + 1))); break; }
        case 's': out.push(document.createTextNode('\u00a0'.repeat(Math.min(500, +(at(e, 'c') ?? 1) || 1)))); break;
        case 'tab': out.push(h('span', { style: { 'white-space': 'pre' } }, '\t')); break;
        case 'line-break': out.push(h('br')); break;
        case 'bookmark': case 'bookmark-start': case 'reference-mark-start': { const id = at(e, 'name'); if (id) out.push(h('span', { id })); break; }
        case 'note': {
          const mark = kid(e, 'note-citation')?.textContent ?? String(notes.length + 1);
          const li = h('div', { class: 'odt-note' }, h('sup', null, mark), ' ');
          for (const x of flow(kid(e, 'note-body'), deep + 1)) li.append(x);
          notes.push(li);
          out.push(h('sup', null, mark));
          break;
        }
        case 'annotation': comments.push(`${kid(e, 'creator')?.textContent ?? 'Someone'}: ${kids(e, 'p').map((x) => x.textContent).join(' ')}`); break;
        case 'frame': case 'custom-shape': case 'rect': case 'line': case 'g': case 'ellipse': { const f = frame(e, deep + 1, false); if (f) out.push(f); break; }
        case 'annotation-end': case 'change': case 'change-start': case 'change-end': case 'soft-page-break': case 'bookmark-end': case 'reference-mark-end': case 'script': case 'event-listeners': break;
        case 'ruby': out.push(h('ruby', null, inline(kid(e, 'ruby-base') ?? e, deep + 1), h('rt', null, kid(e, 'ruby-text')?.textContent))); break;
        default: out.push(...inline(e, deep + 1));
      }
    }
    return out;
  };
  const list = (e: Element, name: string | undefined, level: number, deep: number): HTMLElement => {
    const own = at(e, 'style-name') ?? name;
    const l = lists.get(own ?? '')?.[level];
    const ordered = l && l.type !== 'bullet' && l.type !== 'none';
    const el = h(ordered ? 'ol' : 'ul', { start: ordered ? at(kid(e, 'list-item'), 'start-value') : undefined });
    if (l) el.style.listStyleType = l.type === 'bullet' ? (/^[\u2022\u25cf\uf0b7]$/.test(l.bullet ?? '\u2022') ? 'disc' : `"${(l.bullet ?? '').replace(/["\\]/g, '')}  "`) : l.type;
    for (const i of kids(e)) {
      const li = h('li', null, flow(i, deep + 1, own, level + 1));
      if (i.localName === 'list-header') li.style.listStyleType = 'none';
      if (i.localName === 'list-item' || i.localName === 'list-header') el.append(li);
    }
    return el;
  };
  const table = (e: Element, deep: number): HTMLElement => {
    const t = h('table');
    const cg = h('colgroup');
    const repeat = (x: Element, n: string, cap: number) => Math.min(cap, Math.max(1, +(at(x, n) ?? 1) || 1));
    for (const c of all(e, 'table-column').filter((c) => up(c, 'table') === e)) for (let i = 0; i < repeat(c, 'number-columns-repeated', 100); i++) { const col = h('col'); const w = chain(at(c, 'style-name'), 'table-column').css.width; if (w) col.style.width = w; cg.append(col); }
    t.append(cg);
    for (const r of all(e, 'table-row').filter((r) => up(r, 'table') === e).slice(0, 20_000)) {
      const tr = dress(h('tr'), at(r, 'style-name'), 'table-row');
      for (const c of kids(r)) {
        if (c.localName !== 'table-cell') continue;
        for (let i = 0; i < repeat(c, 'number-columns-repeated', 50); i++) {
          const td = h('td', { colspan: at(c, 'number-columns-spanned'), rowspan: at(c, 'number-rows-spanned') }, flow(c, deep + 1));
          tr.append(dress(td, at(c, 'style-name'), 'table-cell'));
        }
      }
      t.append(tr);
    }
    return t;
  };
  const flow = (p: El, deep: number, listName?: string, level = 0): Node[] => {
    const out: Node[] = [];
    if (!p || deep > 100) return out;
    for (const e of kids(p)) {
      if (nodes++ > 2_000_000) break;
      switch (e.localName) {
        case 'p': case 'h': {
          const n = e.localName === 'h' ? Math.min(6, Math.max(1, +(at(e, 'outline-level') ?? 1) || 1)) : 0;
          const el = dress(h(n ? (`h${n}` as 'h1') : 'p', null, inline(e, deep + 1)), at(e, 'style-name'), 'paragraph');
          if (!el.hasChildNodes()) el.append(h('br'));
          out.push(el);
          break;
        }
        case 'list': out.push(list(e, listName, level, deep + 1)); break;
        case 'table': out.push(table(e, deep + 1)); break;
        case 'frame': case 'custom-shape': case 'rect': case 'line': case 'g': case 'ellipse': { const f = frame(e, deep + 1, false); if (f) out.push(f); break; }
        case 'tracked-changes': changes = kids(e, 'changed-region').length; break;
        case 'sequence-decls': case 'variable-decls': case 'user-field-decls': case 'forms': case 'table-of-content-source': case 'soft-page-break': break;
        case 'annotation': comments.push(kids(e, 'p').map((x) => x.textContent).join(' ')); break;
        default: out.push(...flow(e, deep + 1, listName, level));
      }
    }
    return out;
  };
  /** Pictures, text boxes and shapes. On a slide they are placed; in a document they follow the text. */
  const frame = (e: Element, deep: number, placed: boolean): HTMLElement | null => {
    if (deep > 60) return null;
    const get = (n: string) => at(e, n);
    const box = h('div', { class: placed ? 'at' : 'odt-frame' });
    const st = chain(get('style-name'), get('style-name') && map.has(`presentation:${get('style-name')}`) ? 'presentation' : 'graphic');
    const s = box.style;
    if (e.localName === 'g') { for (const c of kids(e)) { const f = frame(c, deep + 1, placed); if (f) box.append(f); } if (placed) box.className = 'group'; return box; }
    if (e.localName === 'line') {
      const [x1, y1, x2, y2] = ['x1', 'y1', 'x2', 'y2'].map((k) => cm(get(k)));
      if (!placed) return null;
      const w = Math.max(0.02, Math.abs(x2! - x1!)), t = Math.max(0.02, Math.abs(y2! - y1!));
      s.cssText = `left:${Math.min(x1!, x2!)}cm;top:${Math.min(y1!, y2!)}cm;width:${w}cm;height:${t}cm`;
      box.append(svg('svg', { width: '100%', height: '100%', overflow: 'visible', style: 'display:block;overflow:visible' }, svg('line', { x1: x1! < x2! ? 0 : '100%', y1: y1! < y2! ? 0 : '100%', x2: x1! < x2! ? '100%' : 0, y2: y1! < y2! ? '100%' : 0, stroke: st.stroke ?? '#3465a4', 'stroke-width': st.line ?? 1 })));
      return box;
    }
    const w = get('width'), ht = get('height') ?? at(kid(e, 'text-box'), 'min-height');
    if (placed) {
      let x = cm(get('x')), y = cm(get('y'));
      const tr = get('transform');
      const turn = /rotate\s*\(([-\d.e]+)\)/.exec(tr ?? ''), move = /translate\s*\(([-\d.]+\w*)[\s,]+([-\d.]+\w*)\)/.exec(tr ?? '');
      if (move) { x += cm(move[1]); y += cm(move[2]); }
      s.left = `${x}cm`; s.top = `${y}cm`;
      if (turn) { s.transform = `rotate(${-turn[1]!}rad)`; s.transformOrigin = '0 0'; }
      s.width = len(w) ?? '5cm';
      s.height = len(ht) ?? 'auto';
    } else if (w) s.width = len(w)!;
    for (const [k, v] of Object.entries(st.css)) if (!/^(float)$/.test(k)) s.setProperty(k, v);
    const img = kids(e, 'image').map((i) => [i, image(i)] as const).find((x) => x[1]);
    if (img) { const el = h('img', { src: img[1], alt: kid(e, 'title')?.textContent ?? kid(e, 'desc')?.textContent ?? '' }); if (placed) el.style.cssText = 'width:100%;height:100%;display:block'; box.append(el); return box; }
    if (kid(e, 'image')) { box.append(h('span', { class: 'gone' }, odd.size ? 'Picture in a format browsers cannot draw' : 'Picture not in this file')); return box; }
    if (kid(e, 'object') || kid(e, 'object-ole')) {
      const o = at(kid(e, 'object'), 'href')?.replace(/^\.\//, '');
      let what = 'Embedded object';
      try { if (o && zip?.has(`${o}/content.xml`)) { const d = zip.xml(resolvePath('', `${o}/content.xml`)); if (all(d, 'chart').length) what = `Chart${all(d, 'title')[0]?.textContent ? `: ${all(d, 'title')[0]!.textContent}` : ''}`; else if (all(d, 'math').length) what = d.documentElement.textContent?.replace(/StarMath[\s\S]*/, '').trim() || 'Formula'; } } catch { /* keep the plain name */ }
      box.append(h('span', { class: 'gone' }, what));
      return box;
    }
    const media = kid(e, 'plugin');
    if (media) { box.append(h('span', { class: 'gone' }, 'Sound or video')); return box; }
    const tb = kid(e, 'text-box');
    const tbl = kid(e, 'table');
    if (tbl) { box.append(table(tbl, deep + 1)); return box; }
    if (!tb) {
      const kind = e.localName === 'ellipse' || e.localName === 'circle' ? 'ellipse' : at(kid(e, 'enhanced-geometry'), 'type') ?? 'rectangle';
      if (st.fill && st.fill !== 'none') s.background = st.fill;
      if (st.stroke && st.stroke !== 'none') s.border = `${st.line ?? '1px'} solid ${st.stroke}`;
      if (kind === 'ellipse') s.borderRadius = '50%';
      if (kind === 'round-rectangle') s.borderRadius = '0.4cm';
      const cut = CLIP[kind];
      if (cut) s.clipPath = cut;
    } else if (st.fill && st.fill !== 'none') s.background = st.fill;
    const inner = h('div', { class: tb ? 'in' : 'in mid' }, flow(tb ?? e, deep + 1));
    if (tb || inner.textContent?.trim()) box.append(inner);
    if (placed && !tb && !box.hasChildNodes() && !st.fill && !st.stroke) return null;
    return box;
  };

  if (text) {
    const page = h('article', { class: 'sheet odt' }, flow(text, 0));
    if (notes.length) page.append(h('hr'), ...notes);
    if (!page.textContent?.trim() && !page.querySelector('img')) page.replaceChildren(h('p', null, 'This document is empty.'));
    const master = [...pages.values()][0];
    if (master?.w) page.style.setProperty('--page', `${Math.min(24, Math.max(10, master.w))}cm`);
    ctx.root.append(h('div', { class: 'text-scroll', tabindex: 0, role: 'region', 'aria-label': 'Document' }, page));
  } else {
    const slides = kids(show, 'page');
    if (!slides.length) throw new Error('This file has no slides in it.');
    const col = h('div', { class: 'deck', tabindex: 0, role: 'region', 'aria-label': 'Slides' });
    const inner = h('div', { class: 'deck-in' });
    col.append(inner);
    let wide = 1;
    slides.slice(0, 2000).forEach((p, i) => {
      const m = pages.get(at(p, 'master-page-name') ?? '') ?? [...pages.values()][0];
      const w = m?.w || 28, t = m?.h || 21;
      wide = Math.max(wide, w * 37.795);
      const box = h('section', { class: 'slide', 'aria-label': `Slide ${i + 1}` });
      box.style.width = `${w}cm`; box.style.height = `${t}cm`;
      const bg = chain(at(p, 'style-name'), 'drawing-page').fill ?? m?.fill;
      if (bg && bg !== 'none') box.style.background = bg;
      for (const e of [...(m?.el ? kids(m.el).filter((x) => !at(x, 'class', 'presentation')) : []), ...kids(p)]) {
        if (e.localName === 'notes' || e.localName === 'forms' || at(e, 'placeholder') === 'true') continue;
        if (!['frame', 'custom-shape', 'rect', 'line', 'g', 'ellipse', 'circle', 'path', 'polygon', 'connector'].includes(e.localName)) continue;
        const f = frame(e.localName === 'connector' ? asLine(e) : e, 0, true);
        if (f) box.append(f);
      }
      const say = kids(kid(p, 'notes'), 'frame').map((f) => kid(f, 'text-box')).filter((x) => x?.textContent?.trim());
      inner.append(h('p', { class: 'slide-no dim' }, String(i + 1)), box, say.length ? h('div', { class: 'slide-notes' }, say.flatMap((x) => flow(x, 0))) : h('span', { hidden: true }));
    });
    ctx.facts([['Slides', slides.length]]);
    ctx.root.append(col);
    fitWidth(col, inner, () => wide, ctx.signal, 1.2);
  }
  if (changes) ctx.finding('info', `${plural(changes, 'tracked change')} ${changes === 1 ? 'is' : 'are'} stored in this document. The view shows the text with insertions kept.`);
  if (comments.length) { ctx.finding('info', `${plural(comments.length, 'comment')} ${comments.length === 1 ? 'is' : 'are'} stored in this document. The Details panel shows ${comments.length === 1 ? 'it' : 'them'}.`); ctx.facts([['Comments', comments.join('\n')]]); }
};

const CLIP: Record<string, string> = {
  'isosceles-triangle': 'polygon(50% 0, 100% 100%, 0 100%)', 'right-triangle': 'polygon(0 0, 100% 100%, 0 100%)', diamond: 'polygon(50% 0, 100% 50%, 50% 100%, 0 50%)',
  'right-arrow': 'polygon(0 25%, 65% 25%, 65% 0, 100% 50%, 65% 100%, 65% 75%, 0 75%)', 'left-arrow': 'polygon(100% 25%, 35% 25%, 35% 0, 0 50%, 35% 100%, 35% 75%, 100% 75%)',
  hexagon: 'polygon(25% 0, 75% 0, 100% 50%, 75% 100%, 25% 100%, 0 50%)', 'star5': 'polygon(50% 0, 61% 38%, 100% 38%, 69% 61%, 81% 100%, 50% 76%, 19% 100%, 31% 61%, 0 38%, 39% 38%)',
};
const up = (e: Element, n: string): Element | null => { let p = e.parentElement; while (p && p.localName !== n) p = p.parentElement; return p; };
function asLine(e: Element): Element { const l = e.ownerDocument.createElementNS(e.namespaceURI, 'draw:line'); for (const a of e.attributes) l.setAttributeNS(a.namespaceURI, a.name, a.value); return l; }

const UNIT: Record<string, number> = { cm: 1, mm: 0.1, in: 2.54, pt: 2.54 / 72, pc: 2.54 / 6, px: 2.54 / 96 };
/** Any length as centimetres. */
export function cm(s: string | undefined): number {
  const m = /^(-?[\d.]+)\s*(cm|mm|in|pt|pc|px)?$/.exec(s?.trim() ?? '');
  return m ? +m[1]! * (UNIT[m[2] ?? 'cm'] ?? 1) : 0;
}
/** A length that is safe to put in a style, or undefined. */
const len = (s: string | undefined): string | undefined => (s && /^-?[\d.]+(cm|mm|in|pt|pc|px|%)$/.test(s.trim()) ? s.trim() : undefined);
const col = (s: string | undefined): string | undefined => (s && /^(#[0-9a-f]{3,8}|transparent|[a-z]+)$/i.test(s) ? s : undefined);

function readStyles(docs: (Document | null)[]) {
  const map = new Map<string, Style>();
  const lists: Lists = new Map();
  const layouts = new Map<string, { w: number; h: number; fill?: string }>();
  const pages = new Map<string, { w: number; h: number; fill?: string; el?: Element }>();
  const grads = new Map<string, string>();
  const fonts = new Map<string, string>();
  for (const d of docs) if (d) for (const f of all(d, 'font-face')) { const n = at(f, 'name', 'style'), r = at(f, 'font-family'); if (n && r) fonts.set(n, r.replace(/^'|'$/g, '')); }
  for (const d of docs) if (d) for (const g of all(d, 'gradient')) {
    const a = col(at(g, 'start-color')), z = col(at(g, 'end-color'));
    const n = at(g, 'name');
    if (a && z && n) grads.set(n, at(g, 'style') === 'radial' ? `radial-gradient(${z}, ${a})` : `linear-gradient(${180 - parseFloat(at(g, 'angle') ?? '0') / (/deg/.test(at(g, 'angle') ?? '') ? 1 : 10)}deg, ${a}, ${z})`);
  }
  const fillOf = (p: El): string | undefined => {
    const k = at(p, 'fill');
    if (k === 'none') return 'none';
    if (k === 'gradient') return grads.get(at(p, 'fill-gradient-name') ?? '');
    const c = col(at(p, 'fill-color'));
    return c && k !== 'bitmap' ? (at(p, 'opacity') ? `color-mix(in srgb, ${c} ${parseFloat(at(p, 'opacity')!)}%, transparent)` : c) : undefined;
  };
  for (const d of docs) if (d) {
    for (const s of [...all(d, 'style'), ...all(d, 'default-style')]) {
      const kind = at(s, 'family') ?? '';
      const css: Css = {};
      const st: Style = { css, parent: at(s, 'parent-style-name'), list: at(s, 'list-style-name'), master: at(s, 'master-page-name') };
      const t = kid(s, 'text-properties'), p = kid(s, 'paragraph-properties'), c = kid(s, 'table-cell-properties'), g = kid(s, 'graphic-properties'), dp = kid(s, 'drawing-page-properties');
      const set = (k: string, v: string | undefined) => { if (v !== undefined) css[k] = v; };
      if (t) {
        const g2 = (n: string) => at(t, n, 'fo') ?? at(t, n, 'style');
        const w = g2('font-weight');
        if (w && /^(normal|bold|\d{3})$/.test(w)) css['font-weight'] = w;
        const i = g2('font-style');
        if (i && /^(normal|italic|oblique)$/.test(i)) css['font-style'] = i;
        set('font-size', len(at(t, 'font-size', 'fo')));
        const f = at(t, 'font-name', 'style'), ff = at(t, 'font-family', 'fo');
        if (f || ff) css['font-family'] = family(fonts.get(f ?? '') ?? ff ?? f!);
        set('color', col(at(t, 'color', 'fo')));
        set('background-color', col(at(t, 'background-color', 'fo')));
        const un = at(t, 'text-underline-style'), th = at(t, 'text-line-through-style');
        const deco = [un && un !== 'none' ? 'underline' : '', th && th !== 'none' ? 'line-through' : ''].filter(Boolean).join(' ');
        if (un || th) css['text-decoration'] = deco || 'none';
        const pos = at(t, 'text-position');
        if (pos) { const m = /^(super|sub|-?\d+%)\s*(\d+%)?/.exec(pos); if (m && m[1] !== '0%') { css['vertical-align'] = m[1]!; css['font-size'] = m[2] ?? '65%'; } }
        if (at(t, 'font-variant') === 'small-caps') css['font-variant'] = 'small-caps';
        const tt = at(t, 'text-transform');
        if (tt && /^(uppercase|lowercase|capitalize|none)$/.test(tt)) css['text-transform'] = tt;
        if (at(t, 'display') === 'none') css.display = 'none';
      }
      if (p) {
        const al = at(p, 'text-align');
        if (al) css['text-align'] = { start: 'left', end: 'right', left: 'left', right: 'right', center: 'center', justify: 'justify' }[al] ?? 'left';
        for (const m of ['margin-left', 'margin-right', 'margin-top', 'margin-bottom', 'text-indent']) set(m, len(at(p, m, 'fo')));
        const lh = at(p, 'line-height', 'fo');
        if (lh) set('line-height', /%$/.test(lh) ? String((parseFloat(lh) / 100) * 1.2) : len(lh));
        set('background-color', col(at(p, 'background-color', 'fo')));
        if (at(p, 'break-before') === 'page') { css['border-top'] = '1px dashed #c6d2d3'; css['padding-top'] = '18pt'; }
        borders(p, css);
        for (const q of ['padding', 'padding-top', 'padding-bottom', 'padding-left', 'padding-right']) set(q, len(at(p, q, 'fo')));
        if (at(p, 'writing-mode') === 'rl-tb') css.direction = 'rtl';
      }
      if (c) {
        set('background-color', col(at(c, 'background-color', 'fo')));
        borders(c, css);
        for (const q of ['padding', 'padding-top', 'padding-bottom', 'padding-left', 'padding-right']) set(q, len(at(c, q, 'fo')));
        const va = at(c, 'vertical-align');
        if (va && /^(top|middle|bottom)$/.test(va)) css['vertical-align'] = va;
      }
      if (kind === 'table-column') set('width', len(at(kid(s, 'table-column-properties'), 'column-width')));
      if (kind === 'table-row') set('height', len(at(kid(s, 'table-row-properties'), 'row-height') ?? at(kid(s, 'table-row-properties'), 'min-row-height')));
      if (g) {
        st.fill = fillOf(g);
        const line = at(g, 'stroke');
        st.stroke = line === 'none' ? 'none' : col(at(g, 'stroke-color')) ?? (line ? '#3465a4' : undefined);
        const sw = cm(at(g, 'stroke-width'));
        st.line = sw ? `${Math.max(1, sw * 37.8).toFixed(1)}px` : undefined;
        const v = at(g, 'textarea-vertical-align');
        if (v) css['--v'] = { middle: 'center', bottom: 'flex-end' }[v] ?? 'flex-start';
        const pos = at(g, 'horizontal-pos');
        if (kind === 'graphic' && at(g, 'wrap') && !/none|run-through/.test(at(g, 'wrap')!)) css.float = pos === 'right' ? 'right' : 'left';
      }
      if (dp) st.fill = fillOf(dp);
      const name = s.localName === 'default-style' ? '' : at(s, 'name', 'style') ?? '';
      map.set(`${kind}:${name}`, st);
    }
    for (const l of all(d, 'list-style')) {
      const levels: Lists extends Map<string, infer V> ? V : never = [];
      for (const v of kids(l)) {
        const n = Math.min(20, Math.max(1, +(at(v, 'level') ?? 1))) - 1;
        const f = at(v, 'num-format');
        levels[n] = v.localName === 'list-level-style-number' ? { type: { a: 'lower-alpha', A: 'upper-alpha', i: 'lower-roman', I: 'upper-roman', '1': 'decimal' }[f ?? ''] ?? 'none' } : { type: 'bullet', bullet: at(v, 'bullet-char') };
      }
      lists.set(at(l, 'name', 'style') ?? '', levels);
    }
    for (const l of all(d, 'page-layout')) { const p = kid(l, 'page-layout-properties'); layouts.set(at(l, 'name', 'style') ?? '', { w: cm(at(p, 'page-width')), h: cm(at(p, 'page-height')) }); }
    for (const m of all(d, 'master-page')) {
      const l = layouts.get(at(m, 'page-layout-name') ?? '');
      pages.set(at(m, 'name', 'style') ?? '', { w: l?.w ?? 0, h: l?.h ?? 0, el: m, fill: map.get(`drawing-page:${at(m, 'style-name')}`)?.fill });
    }
  }
  // Defaults apply below every named style that has no parent.
  for (const [k, s] of map) { const [kind, name] = [k.slice(0, k.indexOf(':')), k.slice(k.indexOf(':') + 1)]; if (name && s.parent === undefined && map.has(`${kind}:`)) s.parent = ''; }
  return { map, lists, pages };
}
function borders(p: Element, css: Css) {
  for (const b of ['border', 'border-top', 'border-bottom', 'border-left', 'border-right']) {
    const v = at(p, b, 'fo');
    if (v === 'none') css[b] = 'none';
    else if (v && /^[\d.]+(cm|mm|in|pt|px)\s+\w+\s+#[0-9a-f]{6}$/i.test(v)) css[b] = v.replace(/^[\d.]+(cm|mm|in|pt|px)/, (m) => `${Math.max(0.75, cm(m) / (2.54 / 72)).toFixed(2)}pt`);
  }
}
function meta(ctx: Ctx, zip: Zip | null, content: Document) {
  let m: Document = content;
  try { if (zip?.has('meta.xml')) m = zip.xml('meta.xml'); } catch { return; }
  const t = (n: string) => all(m, n)[0]?.textContent?.trim() ?? '';
  const st = all(m, 'document-statistic')[0];
  ctx.facts([['Title', t('title')], ['Author', t('initial-creator') || t('creator')], ['Created', t('creation-date').slice(0, 16).replace('T', ' ')], ['Changed', (m === content && !kid(content.documentElement, 'meta') ? '' : t('date')).slice(0, 16).replace('T', ' ')], ['Written with', t('generator').split('$')[0]!], ['Words', at(st, 'word-count') ?? '']]);
}
export default render;
