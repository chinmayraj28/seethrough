import type { Renderer } from '../frame/contract';
import { url } from '../frame/kit';
import { h, svg } from '../core/dom';
import { MB } from '../core/bytes';
import { openZip, rels, type Rel } from './lib/docs-zip';
import { all, at, kid, kids, num, type El } from './lib/docs-xml';
import { blob, imageType, tick } from './lib/docs-media';
import { color, paint, themeColors, type Rgba, type Theme } from './lib/docs-color';
import { shapePath } from './lib/docs-shapes';
import { fitWidth, inspectOffice, mainPart } from './lib/docs-office';
import { contents } from './lib/docs-ui';
import { family } from './lib/docs-rtfview';
import './deck.css';

const EMU = 9525; // per CSS pixel
const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const R2 = 'http://purl.oclc.org/ooxml/officeDocument/relationships';
const rid = (e: El, n = 'id') => e?.getAttributeNS(R, n) ?? e?.getAttributeNS(R2, n) ?? '';

interface Part { path: string; doc: Document; rel: Map<string, Rel> }
interface Look { slide: Part; layout?: Part; master?: Part; theme: Theme; map: Record<string, string>; fonts: { major: string; minor: string }; styles: El; self: Part }
interface Box { x: number; y: number; w: number; h: number; rot: number; fx: boolean; fy: boolean }
interface Space { ox: number; oy: number; sx: number; sy: number }
/** Paragraph and run settings, nearest first. */
type Stack = Element[];

const render: Renderer = async (ctx) => {
  const zip = openZip(await ctx.bytes(), { all: 768 * MB });
  const main = mainPart(zip, 'ppt/presentation.xml');
  const cache = new Map<string, Part>();
  const part = (path: string): Part => {
    let p = cache.get(path);
    if (!p) cache.set(path, (p = { path, doc: zip.xml(path), rel: rels(zip, path) }));
    return p;
  };
  const deck = part(main);
  const pres = deck.doc.documentElement;
  if (pres.localName !== 'presentation') throw new Error('The package opens, but there is no presentation in it.');
  inspectOffice(ctx, zip, 'presentation');
  const size = kid(pres, 'sldSz');
  const W = Math.min(6000, Math.max(100, (num(at(size, 'cx')) ?? 9144000) / EMU)), H = Math.min(6000, Math.max(100, (num(at(size, 'cy')) ?? 6858000) / EMU));
  const slides = kids(kid(pres, 'sldIdLst'), 'sldId').map((s) => deck.rel.get(rid(s))?.target).filter((t): t is string => !!t && zip.has(t));
  if (!slides.length) { ctx.root.append(h('p', { class: 'sheet' }, 'This presentation has no slides.')); return; }

  const pics = new Map<string, string | undefined>();
  const picture = (from: Part, id: string): string | undefined => {
    const r = from.rel.get(id);
    if (!r || r.external) return undefined;
    if (pics.has(r.target)) return pics.get(r.target);
    let u: string | undefined;
    try { const b = zip.read(r.target), t = imageType(b); if (t) u = url(blob(b, t), ctx.signal); } catch { /* shown as missing */ }
    pics.set(r.target, u);
    return u;
  };
  const by = (p: Part | undefined, type: string): Part | undefined => {
    for (const r of p?.rel.values() ?? []) if (r.type === type && !r.external && zip.has(r.target)) try { return part(r.target); } catch { return undefined; }
    return undefined;
  };
  const look = (path: string): Look => {
    const slide = part(path), layout = by(slide, 'slideLayout'), master = by(layout, 'slideMaster') ?? by(deck, 'slideMaster');
    const theme = by(master, 'theme') ?? by(deck, 'theme');
    const over = [slide, layout].map((p) => kid(p?.doc.documentElement, 'clrMapOvr', 'overrideClrMapping')).find(Boolean) ?? kid(master?.doc.documentElement, 'clrMap');
    const map: Record<string, string> = { bg1: 'lt1', tx1: 'dk1', bg2: 'lt2', tx2: 'dk2' };
    for (const a of over?.attributes ?? []) map[a.localName] = a.value;
    const f = kid(theme?.doc.documentElement, 'themeElements', 'fontScheme');
    return { slide, layout, master, self: slide, map, theme: themeColors(theme?.doc ?? null), styles: kid(theme?.doc.documentElement, 'themeElements', 'fmtScheme'),
      fonts: { major: at(kid(f, 'majorFont', 'latin'), 'typeface') || 'Arial', minor: at(kid(f, 'minorFont', 'latin'), 'typeface') || 'Arial' } };
  };
  const defaults = kid(pres, 'defaultTextStyle');
  let ids = 0;

  // ---- fills
  const cssFill = (e: El, L: Look, own?: Rgba | null): string | undefined => {
    for (const f of kids(e)) {
      if (f.localName === 'noFill') return 'none';
      if (f.localName === 'solidFill') { const c = color(f, L.theme, L.map, own); return c ? paint(c) : undefined; }
      if (f.localName === 'gradFill') {
        const stops = kids(kid(f, 'gsLst'), 'gs').map((g) => [color(g, L.theme, L.map, own), (num(at(g, 'pos')) ?? 0) / 1000] as const).filter((g): g is [Rgba, number] => !!g[0]).sort((a, b) => a[1] - b[1]);
        if (!stops.length) return undefined;
        const s = stops.map(([c, p]) => `${paint(c)} ${p}%`).join(',');
        return kid(f, 'path') ? `radial-gradient(${s})` : `linear-gradient(${(num(at(kid(f, 'lin'), 'ang')) ?? 0) / 60000 + 90}deg,${s})`;
      }
      if (f.localName === 'blipFill') { const u = picture(L.self, rid(kid(f, 'blip'), 'embed')); return u ? `center / ${kid(f, 'tile') ? 'auto' : '100% 100%'} url("${u}")` : undefined; }
      if (f.localName === 'pattFill') { const c = color(kid(f, 'bgClr'), L.theme, L.map, own) ?? color(kid(f, 'fgClr'), L.theme, L.map, own); return c ? paint(c) : undefined; }
    }
    return undefined;
  };
  const refFill = (ref: El, L: Look): string | undefined => {
    const i = num(at(ref, 'idx')) ?? 0;
    if (!i) return undefined;
    const own = color(ref, L.theme, L.map);
    const set = kids(kid(L.styles, i > 1000 ? 'bgFillStyleLst' : 'fillStyleLst'))[(i > 1000 ? i - 1000 : i) - 1];
    if (!set) return own ? paint(own) : undefined;
    const wrap = set.ownerDocument.createElement('x');
    wrap.append(set.cloneNode(true));
    return cssFill(wrap, L, own) ?? (own ? paint(own) : undefined);
  };
  const background = (L: Look): string => {
    for (const p of [L.slide, L.layout, L.master]) {
      const bg = kid(p?.doc.documentElement, 'cSld', 'bg');
      if (!bg) continue;
      const f = cssFill(kid(bg, 'bgPr'), { ...L, self: p! }) ?? refFill(kid(bg, 'bgRef'), { ...L, self: p! });
      if (f && f !== 'none') return f;
    }
    return '#fff';
  };

  // ---- placeholders: a slide's title takes its place and style from the layout, then the master
  const phOf = (e: El) => kid(kids(e).find((x) => /^nv.*Pr$/.test(x.localName)), 'nvPr', 'ph');
  const family2 = (t: string) => (t === 'ctrTitle' ? 'title' : t === 'subTitle' || t === 'obj' || t === '' || t === 'tbl' || t === 'chart' || t === 'pic' ? 'body' : t);
  const match = (p: Part | undefined, ph: Element, loose: boolean): Element | undefined => {
    const type = at(ph, 'type') ?? '', idx = at(ph, 'idx');
    const list = kids(kid(p?.doc.documentElement, 'cSld', 'spTree')).filter((s) => phOf(s));
    return (!loose && idx !== undefined ? list.find((s) => at(phOf(s), 'idx') === idx) : undefined)
      ?? list.find((s) => (at(phOf(s), 'type') ?? '') === type && (loose || type !== '')) ?? list.find((s) => family2(at(phOf(s), 'type') ?? '') === family2(type));
  };
  const parents = (e: Element, L: Look): Element[] => {
    const ph = phOf(e);
    if (!ph) return [];
    const a = match(L.layout, ph, false);
    const b = match(L.master, (a && phOf(a)) || ph, true);
    return [a, b].filter((x): x is Element => !!x);
  };

  const boxOf = (x: El, s: Space): Box | null => {
    const o = kid(x, 'off'), e = kid(x, 'ext');
    if (!o || !e) return null;
    const v = (q: El, n: string) => (num(at(q, n)) ?? 0) / EMU;
    return { x: (v(o, 'x') - s.ox) * s.sx, y: (v(o, 'y') - s.oy) * s.sy, w: Math.abs(v(e, 'cx') * s.sx), h: Math.abs(v(e, 'cy') * s.sy), rot: (num(at(x, 'rot')) ?? 0) / 60000, fx: at(x, 'flipH') === '1', fy: at(x, 'flipV') === '1' };
  };
  const place = (b: Box): HTMLElement => {
    const d = h('div', { class: 'at' });
    d.style.cssText = `left:${b.x.toFixed(2)}px;top:${b.y.toFixed(2)}px;width:${b.w.toFixed(2)}px;height:${b.h.toFixed(2)}px${b.rot ? `;transform:rotate(${b.rot}deg)` : ''}`;
    return d;
  };

  // ---- text
  const text = (body: El, L: Look, chain: Element[], kind: string, style: El): HTMLElement | null => {
    if (!body || !kids(body, 'p').length) return null;
    const bodies = [body, ...chain.map((c) => kid(c, 'txBody'))].filter((x): x is Element => !!x);
    const bp = bodies.map((b) => kid(b, 'bodyPr')).filter((x): x is Element => !!x);
    const from = (n: string) => bp.map((b) => at(b, n)).find((v) => v !== undefined);
    const px = (n: string, d: number) => (num(from(n)) ?? d) / EMU;
    const box = h('div', { class: 'tx' });
    box.style.padding = `${px('tIns', 45720)}px ${px('rIns', 91440)}px ${px('bIns', 45720)}px ${px('lIns', 91440)}px`;
    box.style.justifyContent = { ctr: 'center', b: 'flex-end' }[from('anchor') ?? 't'] ?? 'flex-start';
    if (from('wrap') === 'none') { box.style.whiteSpace = 'nowrap'; box.classList.add('nowrap'); }
    const turn = from('vert');
    if (turn === 'vert' || turn === 'eaVert') box.style.writingMode = 'vertical-rl';
    if (turn === 'vert270') { box.style.writingMode = 'vertical-rl'; box.style.transform = 'rotate(180deg)'; }
    const auto = kid(kid(body, 'bodyPr'), 'normAutofit');
    const shrink = (num(at(auto, 'fontScale')) ?? 100000) / 100000, tight = 1 - (num(at(auto, 'lnSpcReduction')) ?? 0) / 100000;
    const tx = kid(L.master?.doc.documentElement, 'txStyles', kind === 'title' ? 'titleStyle' : kind === 'body' ? 'bodyStyle' : 'otherStyle');
    const base = color(kid(style, 'fontRef'), L.theme, L.map);
    const count: number[] = [];
    for (const p of kids(body, 'p').slice(0, 2000)) {
      const pPr = kid(p, 'pPr');
      const lvl = Math.min(8, Math.max(0, num(at(pPr, 'lvl')) ?? 0));
      const tag = `lvl${lvl + 1}pPr`;
      const stack: Stack = [pPr, ...bodies.map((b) => kid(b, 'lstStyle', tag)), kid(tx, tag), kind ? undefined : kid(defaults, tag)].filter((x): x is Element => !!x);
      const P = (n: string) => stack.map((s) => at(s, n)).find((v) => v !== undefined);
      const K = (...n: string[]) => { for (const s of stack) for (const x of n) { const f = kid(s, x); if (f) return f; } return undefined; };
      const el = h('div');
      const runDefs = stack.map((s) => kid(s, 'defRPr')).filter((x): x is Element => !!x);
      const runCss = (r: El): { css: Record<string, string>; size: number } => {
        const st = [r, ...runDefs].filter((x): x is Element => !!x);
        const g = (n: string) => st.map((s) => at(s, n)).find((v) => v !== undefined);
        const f = (n: string) => { for (const s of st) { const x = kid(s, n); if (x) return x; } return undefined; };
        const css: Record<string, string> = {};
        const sz = ((num(g('sz')) ?? 1800) / 100) * shrink;
        css['font-size'] = `${sz.toFixed(2)}pt`;
        if (g('b') === '1' || g('b') === 'true') css['font-weight'] = '700';
        if (g('i') === '1' || g('i') === 'true') css['font-style'] = 'italic';
        const u = g('u'), sk = g('strike');
        if ((u && u !== 'none') || (sk && sk !== 'noStrike')) css['text-decoration'] = `${u && u !== 'none' ? 'underline' : ''} ${sk && sk !== 'noStrike' ? 'line-through' : ''}`;
        const bl = num(g('baseline'));
        if (bl) { css['vertical-align'] = bl > 0 ? 'super' : 'sub'; css['font-size'] = `${(sz * 0.65).toFixed(2)}pt`; }
        if (g('cap') === 'all') css['text-transform'] = 'uppercase'; else if (g('cap') === 'small') css['font-variant'] = 'small-caps';
        const sp = num(g('spc'));
        if (sp) css['letter-spacing'] = `${sp / 100}pt`;
        let c: Rgba | null = null, grad: string | undefined;
        for (const s of st) { c = color(kid(s, 'solidFill'), L.theme, L.map); if (c) break; if (kid(s, 'gradFill')) { grad = cssFill(s, L); break; } if (s === r && base && !c) { c = null; } }
        const link = r && kid(r, 'hlinkClick');
        // A shape's own font colour sits between the run and the inherited styles.
        const run = color(kid(r, 'solidFill'), L.theme, L.map);
        const lst = color(kid(kid(body, 'lstStyle', tag), 'defRPr', 'solidFill'), L.theme, L.map);
        const pick = run ?? lst ?? base ?? c;
        if (link && !run) css.color = `#${L.theme.hlink ?? '0563c1'}`;
        else if (pick) css.color = paint(pick);
        else if (grad) css.color = /rgba?\([^)]*\)/.exec(grad)?.[0] ?? '#000';
        else css.color = `#${L.theme[L.map.tx1 ?? 'dk1'] ?? '000000'}`;
        const hl = color(kid(r, 'highlight'), L.theme, L.map);
        if (hl) css['background-color'] = paint(hl);
        let face = at(f('latin'), 'typeface') ?? (kind === 'title' ? '+mj-lt' : '+mn-lt');
        if (at(kid(style, 'fontRef'), 'idx') === 'major' && !f('latin')) face = '+mj-lt';
        face = face.startsWith('+mj') ? L.fonts.major : face.startsWith('+mn') ? L.fonts.minor : face;
        css['font-family'] = family(face);
        return { css, size: sz };
      };
      let biggest = 0, words = 0;
      for (const r of kids(p)) {
        if (r.localName !== 'r' && r.localName !== 'br' && r.localName !== 'fld' && !/^(m|AlternateContent)$/.test(r.localName)) continue;
        if (r.localName === 'br') { el.append(h('br')); continue; }
        if (r.localName === 'AlternateContent' || r.localName === 'm') { el.append(h('span', { style: { 'font-style': 'italic' } }, all(r, 't').map((t) => t.textContent).join(''))); words++; continue; }
        const t = kid(r, 't')?.textContent ?? '';
        const { css, size: s } = runCss(kid(r, 'rPr'));
        biggest = Math.max(biggest, s);
        if (t) words++;
        const span = h('span', { style: css }, t);
        const to = L.self.rel.get(rid(kid(r, 'rPr', 'hlinkClick')));
        if (to?.external && /^(https?|mailto):/i.test(to.target)) { const a = h('a', { href: to.target, title: to.target }); a.append(span); el.append(a); } else el.append(span);
      }
      if (!biggest) biggest = runCss(kid(p, 'endParaRPr')).size;
      const s = el.style;
      s.fontSize = `${biggest.toFixed(2)}pt`;
      if (!words && !el.querySelector('br')) el.append(h('br'));
      s.textAlign = { ctr: 'center', r: 'right', just: 'justify', dist: 'justify' }[P('algn') ?? ''] ?? 'left';
      if (P('rtl') === '1') s.direction = 'rtl';
      const left = (num(P('marL')) ?? 0) / EMU, ind = (num(P('indent')) ?? 0) / EMU;
      if (left) s.paddingLeft = `${left.toFixed(1)}px`;
      if (ind) s.textIndent = `${Math.max(-left, ind).toFixed(1)}px`;
      const space = (n: string) => { const e = K(n); const pt = num(at(kid(e, 'spcPts'), 'val')), pc = num(at(kid(e, 'spcPct'), 'val')); return pt !== undefined ? pt / 100 : pc !== undefined ? (pc / 100000) * biggest * 1.2 : 0; };
      const above = space('spcBef') * tight, below = space('spcAft') * tight;
      if (above && box.childElementCount) s.marginTop = `${above.toFixed(1)}pt`;
      if (below) s.marginBottom = `${below.toFixed(1)}pt`;
      const ln = K('lnSpc');
      const exact = num(at(kid(ln, 'spcPts'), 'val'));
      s.lineHeight = exact !== undefined ? `${exact / 100}pt` : String((((num(at(kid(ln, 'spcPct'), 'val')) ?? 100000) / 100000) * 1.2 * tight).toFixed(3));
      const bu = K('buNone', 'buChar', 'buAutoNum', 'buBlip');
      if (bu && bu.localName !== 'buNone' && words) {
        count.length = lvl + 1;
        const first = el.querySelector('span');
        const mark = h('span', { class: 'bu', 'aria-hidden': 'true' });
        if (bu.localName === 'buAutoNum') { count[lvl] = (count[lvl] ?? (num(at(bu, 'startAt')) ?? 1) - 1) + 1; mark.textContent = numeral(count[lvl]!, at(bu, 'type') ?? ''); }
        else mark.textContent = symbol(at(bu, 'char') ?? '\u2022', at(K('buFont'), 'typeface') ?? '');
        mark.style.width = ind < 0 ? `${(-Math.max(-left, ind)).toFixed(1)}px` : 'auto';
        if (ind >= 0) mark.textContent += ' ';
        const bc = color(K('buClr'), L.theme, L.map);
        mark.style.color = bc ? paint(bc) : first?.style.color ?? '';
        const bs = num(at(K('buSzPct'), 'val'));
        mark.style.fontSize = `${(biggest * (bs ? bs / 100000 : 1)).toFixed(1)}pt`;
        el.prepend(mark);
      } else if (!bu || bu.localName === 'buNone') count.length = Math.min(count.length, lvl);
      box.append(el);
    }
    return box;
  };

  // ---- shapes
  const shape = (e: Element, L: Look, s: Space): HTMLElement | null => {
    const sp = kid(e, 'spPr');
    const up = parents(e, L);
    const xf = [sp, ...up.map((u) => kid(u, 'spPr'))].map((x) => kid(x, 'xfrm')).find((x) => kid(x, 'off'));
    const b = boxOf(xf, kid(sp, 'xfrm', 'off') ? s : { ox: 0, oy: 0, sx: 1, sy: 1 });
    if (!b) return null;
    const box = place(b);
    const style = kid(e, 'style');
    const props = [sp, ...up.map((u) => kid(u, 'spPr'))];
    const fill = props.map((x) => cssFill(x, L)).find((v) => v !== undefined) ?? refFill(kid(style, 'fillRef'), L);
    const ln = props.map((x) => kid(x, 'ln')).find(Boolean);
    const lref = kid(style, 'lnRef');
    let line = cssFill(ln, L);
    if (line === undefined && (num(at(lref, 'idx')) ?? 0) > 0) { const c = color(lref, L.theme, L.map); if (c) line = paint(c); }
    if (line?.includes('gradient')) line = /rgba?\([^)]*\)/.exec(line)?.[0];
    const lw = (num(at(ln, 'w')) ?? num(at(kids(kid(L.styles, 'lnStyleLst'))[(num(at(lref, 'idx')) ?? 1) - 1], 'w')) ?? 9525) / EMU;
    const geo = props.map((x) => kid(x, 'prstGeom')).find(Boolean), free = kid(sp, 'custGeom');
    const adj: (number | undefined)[] = [];
    for (const g of kids(kid(geo, 'avLst'), 'gd')) { const n = /adj(\d*)/.exec(at(g, 'name') ?? ''), v = /val (-?\d+)/.exec(at(g, 'fmla') ?? ''); if (n && v) adj[+(n[1] || 1) - 1] = +v[1]! / 100000; }
    const has = (fill && fill !== 'none') || (line && line !== 'none');
    if (has) {
      const g = free ? { d: freePath(free, b.w, b.h), known: true, open: false } : shapePath(at(geo, 'prst') ?? 'rect', b.w, b.h, adj);
      const el = svg('svg', { class: 'shape', viewBox: `0 0 ${b.w || 0.01} ${b.h || 0.01}`, preserveAspectRatio: 'none', 'aria-hidden': 'true' });
      if (b.fx || b.fy) (el as SVGSVGElement).style.transform = `scale(${b.fx ? -1 : 1},${b.fy ? -1 : 1})`;
      const path = svg('path', { d: g.d, 'fill-rule': free || /^(donut|frame)$/.test(at(geo, 'prst') ?? '') ? 'evenodd' : 'nonzero', 'vector-effect': 'non-scaling-stroke' });
      if (g.open || !fill || fill === 'none') path.setAttribute('fill', 'none');
      else if (/gradient|url\(/.test(fill)) {
        const id = `clip-${ids++}`;
        el.append(svg('clipPath', { id }, svg('path', { d: g.d, 'clip-rule': 'evenodd' })));
        const inner = h('div', { style: { width: '100%', height: '100%', background: fill } });
        el.append(svg('foreignObject', { x: 0, y: 0, width: b.w, height: b.h, 'clip-path': `url(#${id})` }, inner));
        path.setAttribute('fill', 'none');
      } else path.setAttribute('fill', fill);
      if (line && line !== 'none') {
        path.setAttribute('stroke', line);
        path.setAttribute('stroke-width', String(Math.max(0.5, lw)));
        const dash = at(kid(ln, 'prstDash'), 'val');
        if (dash && dash !== 'solid') path.setAttribute('stroke-dasharray', (/dot/i.test(dash) && !/dash/i.test(dash) ? [1, 2] : /lg/i.test(dash) ? [8, 3] : [4, 3]).map((x) => x * lw).join(' '));
        for (const [n, k] of [['headEnd', 'marker-start'], ['tailEnd', 'marker-end']] as const) {
          const t = at(kid(ln, n), 'type');
          if (!t || t === 'none') continue;
          const id = `head-${ids++}`;
          el.append(svg('marker', { id, viewBox: '0 0 10 10', refX: t === 'oval' ? 5 : 9, refY: 5, markerWidth: 5, markerHeight: 5, orient: 'auto-start-reverse' }, svg('path', { d: t === 'oval' ? 'M1 5a4 4 0 1 0 8 0a4 4 0 1 0-8 0Z' : 'M0 0L10 5L0 10Z', fill: line })));
          path.setAttribute(k, `url(#${id})`);
        }
      }
      el.append(path);
      box.append(el);
    }
    const ph = phOf(e);
    const type = ph ? at(ph, 'type') ?? '' : null;
    const kind = type === null ? '' : family2(type) === 'title' ? 'title' : /^(dt|ftr|sldNum)$/.test(type) ? 'other' : 'body';
    const t = text(kid(e, 'txBody'), L, up, kind, style);
    if (t) box.append(t);
    return has || t ? box : null;
  };
  const image = (e: Element, L: Look, s: Space): HTMLElement | null => {
    const sp = kid(e, 'spPr');
    const up = parents(e, L);
    const own = kid(sp, 'xfrm', 'off');
    const b = boxOf([sp, ...up.map((u) => kid(u, 'spPr'))].map((x) => kid(x, 'xfrm')).find((x) => kid(x, 'off')), own ? s : { ox: 0, oy: 0, sx: 1, sy: 1 });
    if (!b) return null;
    const box = place(b);
    const fill = kid(e, 'blipFill'), blip = kid(fill, 'blip');
    const vec = blip ? all(blip, 'svgBlip')[0] : undefined;
    const u = (vec && picture(L.self, rid(vec, 'embed'))) || picture(L.self, rid(blip, 'embed'));
    const name = at(kid(e, 'nvPicPr', 'cNvPr'), 'descr') ?? '';
    const nv = kid(e, 'nvPicPr', 'nvPr');
    const media = kids(nv).some((x) => /video|audio/i.test(x.localName));
    if (!u) { box.append(h('span', { class: 'gone' }, rid(blip, 'link') && !rid(blip, 'embed') ? 'Picture not in this file' : 'Picture in a format browsers cannot draw')); return box; }
    const img = h('img', { src: u, alt: name, loading: 'lazy' });
    const c = kid(fill, 'srcRect');
    const [l, t, r, bo] = ['l', 't', 'r', 'b'].map((n) => (num(at(c, n)) ?? 0) / 100000) as [number, number, number, number];
    const cw = Math.max(0.01, 1 - l - r), ch = Math.max(0.01, 1 - t - bo);
    img.style.cssText = `position:absolute;width:${(100 / cw).toFixed(3)}%;height:${(100 / ch).toFixed(3)}%;left:${((-l / cw) * 100).toFixed(3)}%;top:${((-t / ch) * 100).toFixed(3)}%${b.fx || b.fy ? `;transform:scale(${b.fx ? -1 : 1},${b.fy ? -1 : 1})` : ''}`;
    const win = h('div', { style: { position: 'absolute', inset: '0', overflow: 'hidden' } }, img);
    const prst = at(kid(sp, 'prstGeom'), 'prst');
    if (prst && prst !== 'rect') win.style.clipPath = `path("${shapePath(prst, b.w, b.h).d}")`;
    const back = cssFill(sp, L);
    if (back && back !== 'none') win.style.background = back;
    const line = cssFill(kid(sp, 'ln'), L);
    if (line && line !== 'none' && !line.includes('gradient')) win.style.outline = `${(num(at(kid(sp, 'ln'), 'w')) ?? 9525) / EMU}px solid ${line}`;
    box.append(win);
    if (media) box.append(h('span', { class: 'gone', style: { position: 'absolute', bottom: '0', height: 'auto' } }, 'Sound or video. Open it from the Contents view.'));
    return box;
  };

  const table = (t: Element, L: Look): HTMLElement => {
    const el = h('table');
    const cols = kids(kid(t, 'tblGrid'), 'gridCol').map((c) => (num(at(c, 'w')) ?? 0) / EMU);
    el.append(h('colgroup', null, cols.map((w) => h('col', { style: { width: `${w}px` } }))));
    const pr = kid(t, 'tblPr');
    const id = kid(pr, 'tableStyleId')?.textContent?.trim();
    const lib = by(deck, 'tableStyles');
    const st = lib ? kids(lib.doc.documentElement, 'tblStyle').find((x) => at(x, 'styleId') === id) : undefined;
    const on = (n: string) => at(pr, n) === '1';
    const rows = kids(t, 'tr').slice(0, 1000);
    const acc = L.theme.accent1 ?? '4472c4';
    rows.forEach((r, i) => {
      const tr = h('tr', { style: { height: `${(num(at(r, 'h')) ?? 0) / EMU}px` } });
      kids(r, 'tc').forEach((c, j) => {
        if (at(c, 'hMerge') === '1' || at(c, 'vMerge') === '1') return;
        const cp = kid(c, 'tcPr');
        const band = (i - (on('firstRow') ? 1 : 0)) % 2 === 0;
        const zones = [on('firstRow') && i === 0 && 'firstRow', on('lastRow') && i === rows.length - 1 && 'lastRow', on('firstCol') && j === 0 && 'firstCol', on('bandRow') && (band ? 'band1H' : 'band2H'), 'wholeTbl'].filter((x): x is string => !!x);
        const zone = zones.map((z) => kid(st, z)).filter((x): x is Element => !!x);
        let fill = cssFill(cp, L) ?? zone.map((z) => cssFill(kid(z, 'tcStyle', 'fill'), L) ?? refFill(kid(z, 'tcStyle', 'fillRef'), L)).find((x) => x !== undefined);
        const tc = zone.map((z) => kid(z, 'tcTxStyle')).filter((x): x is Element => !!x);
        let ink = tc.map((x) => color(x, L.theme, L.map)).find((x) => x);
        let bold = tc.some((x) => at(x, 'b') === 'on');
        // PowerPoint's own default style is often named without being stored.
        if (!st && id && id !== '{5940675A-B579-460E-94D1-54222C63F5DA}' && id !== '{2D5ABB26-0587-4C30-8999-92F81FD0307C}' && fill === undefined) {
          const head = zones[0] === 'firstRow';
          fill = head ? `#${acc}` : `color-mix(in srgb, #${acc} ${zones.includes('band1H') ? 28 : 14}%, white)`;
          if (head) { ink = [255, 255, 255, 1]; bold = true; }
        }
        const td = h('td', { colspan: at(c, 'gridSpan'), rowspan: at(c, 'rowSpan') });
        if (fill && fill !== 'none') td.style.background = fill;
        for (const [k, css, zk] of [['lnL', 'borderLeft', 'left'], ['lnR', 'borderRight', 'right'], ['lnT', 'borderTop', 'top'], ['lnB', 'borderBottom', 'bottom']] as const) {
          const l = kid(cp, k) ?? zone.map((z) => kid(z, 'tcStyle', 'tcBdr', zk, 'ln') ?? kid(z, 'tcStyle', 'tcBdr', /left|right/.test(zk) ? 'insideV' : 'insideH', 'ln')).find(Boolean);
          const v = cssFill(l, L);
          if (v && v !== 'none' && !v.includes('gradient')) td.style[css] = `${Math.max(0.75, (num(at(l, 'w')) ?? 12700) / EMU).toFixed(2)}px solid ${v}`;
          else if (!st && !kid(cp, k)) td.style[css] = '1px solid rgb(255 255 255 / .8)';
        }
        const x = text(kid(c, 'txBody'), L, [], '', null);
        if (x) {
          const m = (n: string, d: number) => `${(num(at(cp, n)) ?? d) / EMU}px`;
          x.className = '';
          x.style.cssText = `padding:${m('marT', 45720)} ${m('marR', 91440)} ${m('marB', 45720)} ${m('marL', 91440)};white-space:pre-wrap`;
          for (const q of x.querySelectorAll<HTMLElement>('span')) { if (bold && !q.style.fontWeight) q.style.fontWeight = '700'; }
          if (ink) { const own = new Set(kids(kid(c, 'txBody'), 'p').flatMap((p) => kids(p, 'r')).filter((q) => kid(q, 'rPr', 'solidFill')).map((q) => kid(q, 't')?.textContent)); for (const q of x.querySelectorAll<HTMLElement>('span')) if (!own.has(q.textContent)) q.style.color = paint(ink); }
          td.append(x);
        }
        td.style.verticalAlign = { ctr: 'middle', b: 'bottom' }[at(cp, 'anchor') ?? ''] ?? 'top';
        tr.append(td);
      });
      el.append(tr);
    });
    return el;
  };
  const chart = (target: string): HTMLElement => {
    const d = part(target).doc;
    const plot = all(d, 'plotArea')[0];
    const kind = kids(plot).find((x) => /Chart$/.test(x.localName))?.localName.replace(/3?D?Chart$/, '') ?? '';
    const title = all(all(d, 'title')[0] ?? d.createElement('x'), 't').map((x) => x.textContent).join('');
    const sers = all(d, 'ser').slice(0, 8);
    const points = (e: El) => { const out: string[] = []; for (const p of e ? all(e, 'pt') : []) { const i = num(at(p, 'idx')) ?? 0; if (i < 40) out[i] = kid(p, 'v')?.textContent ?? ''; } return out; };
    const cats = points(kid(sers[0], 'cat') ?? kid(sers[0], 'xVal'));
    const vals = sers.map((s) => points(kid(s, 'val') ?? kid(s, 'yVal')));
    const n = Math.min(40, Math.max(cats.length, ...vals.map((v) => v.length), 0));
    const tidy = (v: string | undefined) => (v !== undefined && v !== '' && Number.isFinite(+v) ? String(+(+v).toPrecision(6)) : v ?? '');
    return h('div', { class: 'data' }, h('strong', null, title || 'Chart'), h('p', null, `${{ bar: 'Bar chart', line: 'Line chart', pie: 'Pie chart', area: 'Area chart', scatter: 'Scatter chart', doughnut: 'Ring chart', radar: 'Radar chart' }[kind] ?? 'Chart'}, shown as its numbers`),
      n ? h('table', null, h('tr', null, h('th'), sers.map((s, i) => h('th', null, points(kid(s, 'tx')).join(' ') || `Series ${i + 1}`))), Array.from({ length: n }, (_, i) => h('tr', null, h('td', null, cats[i] ?? i + 1), vals.map((v) => h('td', null, tidy(v[i])))))) : null);
  };
  const graphic = (e: Element, L: Look, s: Space): HTMLElement | null => {
    const b = boxOf(kid(e, 'xfrm'), s);
    if (!b) return null;
    const box = place(b);
    const d = kid(e, 'graphic', 'graphicData');
    const tbl = kid(d, 'tbl');
    if (tbl) { box.style.height = 'auto'; const t = table(tbl, L); t.style.height = `${b.h}px`; box.append(t); return box; }
    const ref = kid(d, 'chart');
    if (ref) { const r = L.self.rel.get(rid(ref)); try { if (r) { box.append(chart(r.target)); return box; } } catch { /* fall through */ } }
    if (kid(d, 'relIds')) {
      // SmartArt keeps a drawn copy of itself as ordinary shapes.
      const want = [...L.self.rel.values()].filter((r) => r.type === 'diagramDrawing');
      const mine = L.self.rel.get(rid(kid(d, 'relIds'), 'dm'))?.target.replace(/\D+/g, '');
      const r = want.find((x) => x.target.replace(/\D+/g, '') === mine) ?? want[0];
      if (r) try { const p = part(r.target); const tree = all(p.doc, 'spTree')[0]; const inner = { ...L, self: p }; for (const x of draw(tree, inner, { ox: 0, oy: 0, sx: 1, sy: 1 }, 0)) box.append(x); return box; } catch { /* fall through */ }
    }
    const pic = all(e, 'pic')[0];
    if (pic) { const p = image(pic, L, s); if (p) return p; }
    box.append(h('span', { class: 'gone' }, kid(d, 'oleObj') || all(e, 'oleObj').length ? 'Embedded object' : 'Graphic not shown'));
    return box;
  };
  const draw = (tree: El, L: Look, s: Space, deep: number, skipPh = false): HTMLElement[] => {
    const out: HTMLElement[] = [];
    if (deep > 30) return out;
    for (let e of kids(tree)) {
      if (e.localName === 'AlternateContent') e = kids(kid(e, 'Choice'))[0] && !/graphicFrame/.test(kids(kid(e, 'Choice'))[0]!.localName) ? kids(kid(e, 'Choice'))[0]! : kids(kid(e, 'Fallback'))[0] ?? kids(kid(e, 'Choice'))[0] ?? e;
      if (skipPh && phOf(e)) continue;
      const nv = kids(e).find((x) => /^nv.*Pr$/.test(x.localName));
      if (at(kid(nv, 'cNvPr'), 'hidden') === '1') continue;
      let el: HTMLElement | null = null;
      try {
        if (e.localName === 'sp' || e.localName === 'cxnSp') el = shape(e, L, s);
        else if (e.localName === 'pic') el = image(e, L, s);
        else if (e.localName === 'graphicFrame') el = graphic(e, L, s);
        else if (e.localName === 'grpSp') {
          const x = kid(e, 'grpSpPr', 'xfrm');
          const b = boxOf(x, s);
          if (!b) { out.push(...draw(e, L, s, deep + 1)); continue; }
          const o = kid(x, 'chOff'), c = kid(x, 'chExt');
          const v = (q: El, n: string) => (num(at(q, n)) ?? 0) / EMU;
          el = place(b);
          if (b.fx || b.fy) el.style.transform += ` scale(${b.fx ? -1 : 1},${b.fy ? -1 : 1})`;
          el.append(...draw(e, L, { ox: v(o, 'x'), oy: v(o, 'y'), sx: b.w / (v(c, 'cx') || b.w || 1), sy: b.h / (v(c, 'cy') || b.h || 1) }, deep + 1));
        }
      } catch { /* one broken shape should not lose the slide */ }
      if (el) out.push(el);
    }
    return out;
  };

  // ---- the page
  const inner = h('div', { class: 'deck-in' });
  const col = h('div', { class: 'deck', tabindex: 0, role: 'region', 'aria-label': 'Slides' }, inner);
  const boxes: HTMLElement[] = [];
  const titles: string[] = [];
  let hidden = 0, noted = 0;
  const notes: HTMLElement[] = [];
  const none: Space = { ox: 0, oy: 0, sx: 1, sy: 1 };
  const fillSlide = (i: number) => {
    const box = boxes[i]!;
    if (box.dataset.done) return;
    box.dataset.done = '1';
    try {
      const L = look(slides[i]!);
      box.style.background = background(L);
      const root = (p: Part | undefined) => p?.doc.documentElement;
      const tree = (p: Part | undefined) => kid(root(p), 'cSld', 'spTree');
      const showM = at(root(L.slide), 'showMasterSp') !== '0';
      if (showM && L.master && at(root(L.layout), 'showMasterSp') !== '0') box.append(...draw(tree(L.master), { ...L, self: L.master }, none, 0, true));
      if (showM && L.layout) box.append(...draw(tree(L.layout), { ...L, self: L.layout }, none, 0, true));
      box.append(...draw(tree(L.slide), L, none, 0));
    } catch (e) { box.append(h('span', { class: 'gone' }, e instanceof Error ? e.message : 'This slide is damaged.')); }
  };
  for (let i = 0; i < slides.length; i++) {
    let title = '', say: string[] = [], off = false;
    try {
      const p = part(slides[i]!);
      off = at(p.doc.documentElement, 'show') === '0';
      const t = kids(kid(p.doc.documentElement, 'cSld', 'spTree'), 'sp').find((s) => /^(title|ctrTitle)$/.test(at(phOf(s), 'type') ?? ''));
      title = t ? kids(kid(t, 'txBody'), 'p').map((x) => all(x, 't').map((y) => y.textContent).join('')).join(' ').trim() : '';
      const n = by(p, 'notesSlide');
      if (n) say = all(n.doc, 'sp').filter((s) => at(phOf(s), 'type') === 'body').flatMap((s) => kids(kid(s, 'txBody'), 'p').map((x) => all(x, 't').map((y) => y.textContent).join(''))).filter((x) => x.trim());
    } catch { /* the slide itself will say what is wrong */ }
    if (off) hidden++;
    titles.push(title);
    const box = h('section', { class: 'slide', 'aria-label': `Slide ${i + 1}${title ? `: ${title}` : ''}`, 'data-n': i });
    box.style.width = `${W}px`; box.style.height = `${H}px`;
    boxes.push(box);
    inner.append(h('p', { class: 'slide-no dim' }, `${i + 1}${off ? ', hidden in the show' : ''}`), box);
    if (say.length) { noted++; const n = h('div', { class: 'slide-notes', hidden: true }, say.map((x) => h('p', null, x))); notes.push(n); inner.append(n); }
    if (i % 50 === 49) { await tick(); if (ctx.signal.aborted) return; }
  }
  ctx.facts([['Slides', slides.length], ['Hidden slides', hidden || ''], ['Slides with notes', noted || ''], ['Slide size', `${(W / 96 * 2.54).toFixed(1)} × ${(H / 96 * 2.54).toFixed(1)} cm`]]);
  if (hidden) ctx.finding('info', `${hidden === 1 ? 'One slide is' : `${hidden} slides are`} hidden, so ${hidden === 1 ? 'it does' : 'they do'} not appear when the deck is presented.`);
  const side = contents(titles.map((t, i) => ({ title: `${i + 1}. ${t || 'Untitled'}`, depth: 0, go: () => { fillSlide(i); boxes[i]!.previousElementSibling!.scrollIntoView(); } })), 'Slides');
  const say = h('button', { class: 'btn', 'aria-pressed': 'false', hidden: !noted, onclick: () => { const on = say.getAttribute('aria-pressed') !== 'true'; say.setAttribute('aria-pressed', String(on)); for (const n of notes) n.hidden = !on; } }, 'Notes');
  const bar = h('div', { class: 'tools', hidden: slides.length < 2 && !noted }, side.button, say, h('span', { class: 'dim' }, `${slides.length} ${slides.length === 1 ? 'slide' : 'slides'}`));
  ctx.root.append(h('div', { class: 'split' }, bar, h('div', { class: 'with-side' }, side.side, col)));
  fitWidth(col, inner, () => W, ctx.signal, 1.4);
  const see = new IntersectionObserver((l) => { for (const x of l) if (x.isIntersecting) { see.unobserve(x.target); fillSlide(+(x.target as HTMLElement).dataset.n!); } }, { root: col, rootMargin: '100% 0px' });
  boxes.forEach((b) => see.observe(b));
  ctx.signal.addEventListener('abort', () => see.disconnect());
  fillSlide(0);
};

function numeral(n: number, type: string): string {
  let s = String(n);
  if (/^alpha/i.test(type)) { s = ''; for (let k = n; k > 0; k = Math.floor((k - 1) / 26)) s = String.fromCharCode(97 + ((k - 1) % 26)) + s; if (/^alphaUc/.test(type)) s = s.toUpperCase(); }
  else if (/^roman/i.test(type)) { s = ''; let k = Math.min(n, 3999); for (const [v, r] of [[1000, 'm'], [900, 'cm'], [500, 'd'], [400, 'cd'], [100, 'c'], [90, 'xc'], [50, 'l'], [40, 'xl'], [10, 'x'], [9, 'ix'], [5, 'v'], [4, 'iv'], [1, 'i']] as const) while (k >= v) { s += r; k -= v; } if (/^romanUc/.test(type)) s = s.toUpperCase(); }
  return /ParenBoth$/.test(type) ? `(${s})` : /ParenR$/.test(type) ? `${s})` : /Plain$/.test(type) ? s : `${s}.`;
}
/** Bullets are often letters in a symbol font. Show what they look like. */
function symbol(c: string, font: string): string {
  if (!/wingding|symbol|webding/i.test(font)) return c;
  const k = String.fromCharCode(c.charCodeAt(0) & 0xff);
  return { '\u00a7': '\u25aa', '\u00d8': '\u27a2', '\u00fc': '\u2713', '\u00fb': '\u2717', v: '\u2756', q: '\u2751', n: '\u25a0', l: '\u25cf', o: '\u25a1', '\u00b7': '\u2022', '\u00e0': '\u2192', u: '\u25c6' }[k] ?? '\u2022';
}

/** Freeform outlines, with the small formula language they may use. */
function freePath(g: Element, w: number, ht: number): string {
  const W = w * EMU, H = ht * EMU;
  const v = new Map<string, number>([['w', W], ['h', H], ['l', 0], ['t', 0], ['r', W], ['b', H], ['hc', W / 2], ['vc', H / 2], ['wd2', W / 2], ['hd2', H / 2], ['wd4', W / 4], ['hd4', H / 4], ['ss', Math.min(W, H)], ['ls', Math.max(W, H)], ['cd2', 10800000], ['cd4', 5400000], ['cd8', 2700000], ['3cd4', 16200000]]);
  const n = (s: string | undefined): number => v.get(s ?? '') ?? (Number(s) || 0);
  const rad = (a: number) => (a / 60000) * (Math.PI / 180);
  for (const gd of [...kids(kid(g, 'avLst'), 'gd'), ...kids(kid(g, 'gdLst'), 'gd')].slice(0, 2000)) {
    const [op, ...q] = (at(gd, 'fmla') ?? '').trim().split(/\s+/);
    const [x, y, z] = [n(q[0]), n(q[1]), n(q[2])];
    const r = ({ val: () => x, '*/': () => (z ? (x * y) / z : 0), '+-': () => x + y - z, '+/': () => (z ? (x + y) / z : 0), '?:': () => (x > 0 ? y : z), abs: () => Math.abs(x), max: () => Math.max(x, y), min: () => Math.min(x, y), pin: () => Math.min(z, Math.max(x, y)), sqrt: () => Math.sqrt(Math.max(0, x)), mod: () => Math.hypot(x, y, z), sin: () => x * Math.sin(rad(y)), cos: () => x * Math.cos(rad(y)), tan: () => x * Math.tan(rad(y)), at2: () => (Math.atan2(y, x) * 180 * 60000) / Math.PI, cat2: () => x * Math.cos(Math.atan2(z, y)), sat2: () => x * Math.sin(Math.atan2(z, y)) } as Record<string, () => number>)[op ?? '']?.();
    v.set(at(gd, 'name') ?? '', r ?? 0);
  }
  let d = '';
  for (const p of kids(kid(g, 'pathLst'), 'path')) {
    const pw = num(at(p, 'w')) || W, ph = num(at(p, 'h')) || H;
    const X = (a: number) => ((a / pw) * w).toFixed(2), Y = (a: number) => ((a / ph) * ht).toFixed(2);
    let cx = 0, cy = 0;
    for (const c of kids(p)) {
      if (d.length > 2_000_000) break;
      const pts = kids(c, 'pt').map((q) => [n(at(q, 'x')), n(at(q, 'y'))] as const);
      const str = pts.map(([a, b]) => `${X(a)} ${Y(b)}`).join(' ');
      const last = pts.at(-1);
      if (c.localName === 'moveTo') d += `M${str}`; else if (c.localName === 'lnTo') d += `L${str}`; else if (c.localName === 'cubicBezTo') d += `C${str}`; else if (c.localName === 'quadBezTo') d += `Q${str}`; else if (c.localName === 'close') d += 'Z';
      else if (c.localName === 'arcTo') {
        const rx = n(at(c, 'wR')), ry = n(at(c, 'hR')), a = rad(n(at(c, 'stAng'))), sw = rad(n(at(c, 'swAng')));
        const ox = cx - rx * Math.cos(a), oy = cy - ry * Math.sin(a);
        const go = (t: number) => { cx = ox + rx * Math.cos(t); cy = oy + ry * Math.sin(t); d += `A${X(rx)} ${Y(ry)} 0 0 ${sw > 0 ? 1 : 0} ${X(cx)} ${Y(cy)}`; };
        // Two halves, so a full circle is not an empty arc.
        go(a + sw / 2); go(a + sw);
        continue;
      }
      if (last) [cx, cy] = last;
    }
  }
  return d || 'M0 0';
}
export default render;
