import type { Renderer } from '../frame/contract';
import { url } from '../frame/kit';
import { h } from '../core/dom';
import { decode, openZip, resolvePath } from './lib/docs-zip';
import { all, at, kid, kids } from './lib/docs-xml';
import { blob, dataUrl, imageType } from './lib/docs-media';
import { nothingKept, report } from './lib/docs-page';
import { chapter } from './lib/docs-shadow';
import { book } from './lib/docs-ui';

const render: Renderer = async (ctx) => {
  const zip = openZip(await ctx.bytes());
  if (!zip.has('META-INF/container.xml')) throw new Error('This book is damaged. The file that says where it starts is missing.');
  const opfPath = at(all(zip.xml('META-INF/container.xml'), 'rootfile')[0], 'full-path') ?? '';
  if (!zip.has(opfPath)) throw new Error('This book is damaged. Its table of parts is missing.');
  const opf = zip.xml(opfPath);
  const un = (s: string) => { try { return decodeURIComponent(s); } catch { return s; } };
  const from = (base: string, ref: string) => resolvePath(base, un(ref.split('#')[0]!));

  const items = new Map<string, { path: string; type: string; props: string }>();
  for (const i of all(opf, 'item')) items.set(at(i, 'id') ?? '', { path: from(opfPath, at(i, 'href') ?? ''), type: at(i, 'media-type') ?? '', props: at(i, 'properties') ?? '' });
  const spine = all(opf, 'itemref').map((r) => items.get(at(r, 'idref') ?? '')).filter((x): x is NonNullable<typeof x> => !!x && zip.has(x.path));
  if (!spine.length) throw new Error('This book has no chapters that can be read.');

  // Fonts are often scrambled. That is normal; scrambled chapters are copy protection.
  const locked = new Set<string>();
  if (zip.has('META-INF/encryption.xml')) for (const e of all(zip.xml('META-INF/encryption.xml'), 'EncryptedData')) {
    const u = at(all(e, 'CipherReference')[0], 'URI');
    if (u) locked.add(un(u));
  }
  if (spine.some((s) => locked.has(s.path))) { ctx.facts([['Copy protection', 'Yes']]); throw new Error('This book is copy protected. Its chapters are encrypted for one reader or device.'); }

  const text = (n: string) => all(opf, n).map((e) => e.textContent?.trim() ?? '').filter(Boolean).join(', ');
  ctx.facts([['Title', all(opf, 'title')[0]?.textContent?.trim() ?? ''], ['Author', text('creator')], ['Language', text('language')], ['Publisher', text('publisher')], ['Published', all(opf, 'date')[0]?.textContent?.slice(0, 10) ?? ''], ['Chapters', spine.length], ['EPUB version', at(opf.documentElement, 'version') ?? '']]);

  const place = new Map(spine.map((s, i) => [s.path, i]));
  const toc: { title: string; depth: number; chapter: number; anchor?: string }[] = [];
  const add = (title: string, ref: string, base: string, depth: number) => {
    const i = place.get(from(base, ref));
    if (i !== undefined && toc.length < 5000) toc.push({ title: title.replace(/\s+/g, ' ').trim(), depth, chapter: i, anchor: ref.includes('#') ? un(ref.slice(ref.indexOf('#') + 1)) : undefined });
  };
  try {
    const nav = [...items.values()].find((x) => /\bnav\b/.test(x.props));
    const ncx = items.get(at(all(opf, 'spine')[0], 'toc') ?? '') ?? [...items.values()].find((x) => x.type.includes('ncx'));
    if (nav && zip.has(nav.path)) {
      const d = new DOMParser().parseFromString(zip.text(nav.path), 'text/html');
      const n = [...d.querySelectorAll('nav')].find((x) => /toc/.test(x.getAttribute('epub:type') ?? x.getAttribute('role') ?? '')) ?? d.querySelector('nav');
      const walk = (ol: Element | null | undefined, depth: number) => { if (depth < 20) for (const li of kids(ol, 'li')) { const a = kid(li, 'a'); if (a) add(a.textContent ?? '', a.getAttribute('href') ?? '', nav.path, depth); walk(kid(li, 'ol'), depth + 1); } };
      walk(n?.querySelector('ol'), 0);
    }
    if (!toc.length && ncx && zip.has(ncx.path)) {
      const walk = (p: Element | undefined, depth: number) => { if (depth < 20) for (const n of kids(p, 'navPoint')) { add(kid(n, 'navLabel', 'text')?.textContent ?? '', at(kid(n, 'content'), 'src') ?? '', ncx.path, depth); walk(n, depth + 1); } };
      walk(all(zip.xml(ncx.path), 'navMap')[0], 0);
    }
  } catch { /* a broken contents list should not close the book */ }
  if (!toc.length) spine.forEach((_, i) => toc.push({ title: `Part ${i + 1}`, depth: 0, chapter: i }));

  const urls = new Map<string, string | undefined>();
  const sum = nothingKept();
  const file = (path: string): string | undefined => {
    if (urls.has(path)) return urls.get(path);
    let u: string | undefined;
    if (zip.has(path) && !locked.has(path)) try {
      const b = zip.read(path), t = imageType(b);
      u = /\.css$/i.test(path) ? dataUrl(new TextEncoder().encode(rebase(decode(b), path)), 'text/css') : t ? url(blob(b, t), ctx.signal) : undefined;
    } catch { /* missing pictures are shown as missing */ }
    urls.set(path, u);
    return u;
  };
  // Addresses in a style sheet are relative to the sheet, not to the chapter.
  const rebase = (css: string, path: string): string => css.replace(/@import\s+(?:url\()?["']?([^"');]+)["']?\)?[^;]*;/g, (_, r: string) => { const p = from(path, r); return p !== path && zip.has(p) ? rebase(zip.text(p).replace(/@import[^;]+;/g, ''), p) : ''; })
    .replace(/url\(\s*["']?([^"')]+)["']?\s*\)/g, (m, r: string) => (/^(data|https?):/i.test(r) ? m : `url("${file(from(path, r)) ?? 'data:,'}")`));

  const reader = book(ctx.root, spine.map((s) => ({
    title: s.path,
    show: () => {
      if (/^image\//.test(s.type)) { const u = file(s.path); return h('div', { class: 'sheet' }, u ? h('img', { src: u, alt: 'Page', style: { 'max-width': '100%' } }) : 'This page could not be read.'); }
      const { node, kept } = chapter(zip.text(s.path), (ref) => file(from(s.path, ref)), (ref) => {
        const i = ref.startsWith('#') ? place.get(s.path) : place.get(from(s.path, ref));
        if (i !== undefined) void reader.open(i, ref.includes('#') ? un(ref.slice(ref.indexOf('#') + 1)) : undefined);
      });
      sum.scripts += kept.scripts;
      for (const [k, n] of kept.remote) sum.remote.set(k, (sum.remote.get(k) ?? 0) + n);
      if (kept.scripts || kept.remote.size) report(ctx, kept, 'chapter');
      return node;
    },
  })), toc);
  await reader.open(0);
};
export default render;
