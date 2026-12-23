import { zipSync } from 'fflate';
import type { Renderer } from '../frame/contract';
import { h } from '../core/dom';
import { MB } from '../core/bytes';
import { openZip, rels } from './lib/docs-zip';
import { blob, plural } from './lib/docs-media';
import { fitWidth, inspectOffice, mainPart } from './lib/docs-office';
import { all, at } from './lib/docs-xml';
import sheetText from './docx.css?inline';
import { GONE } from './lib/docs-shadow';

const render: Renderer = async (ctx) => {
  const zip = openZip(await ctx.bytes(), { all: 512 * MB });
  const main = mainPart(zip, 'word/document.xml');
  const doc = zip.xml(main);
  if (!all(doc, 'body').length) throw new Error('The package opens, but there is no Word document in it.');
  inspectOffice(ctx, zip, 'document');
  look(ctx, doc, zip, main);

  // docx-preview unzips without limits, so give it a copy that was unpacked under ours.
  const parts: Record<string, Uint8Array> = {};
  for (const n of zip.names) if (!/vbaProject|\/embeddings\/|\/activeX\/|customXml\//i.test(n)) try { parts[n] = zip.read(n); } catch (e) { if (/\.(xml|rels)$/i.test(n)) throw e; }
  const safe = blob(zipSync(parts, { level: 0 }));

  const { renderAsync } = await import('docx-preview');
  if (ctx.signal.aborted) return;
  const styles = h('div', { hidden: true });
  const body = h('div', { class: 'docx-body' });
  // The library copies names from the file into style rules without checking
  // them, so its output lives where those rules cannot reach the app.
  const inside = h('div');
  const root = inside.attachShadow({ mode: 'open' });
  const own = new CSSStyleSheet();
  own.replaceSync(sheetText + GONE);
  root.adoptedStyleSheets = [own];
  root.append(styles, body);
  const scroll = h('div', { tabindex: 0, role: 'region', 'aria-label': 'Document' }, inside);
  scroll.style.cssText = 'height:100%;overflow:auto;background:var(--paper-2)';
  ctx.root.append(scroll);
  try {
    await renderAsync(safe, body, styles, {
      inWrapper: false, breakPages: true, ignoreLastRenderedPageBreak: false, useBase64URL: true,
      renderAltChunks: false, renderComments: false, renderChanges: false, experimental: true, debug: false,
    });
  } catch {
    throw new Error('The document is damaged. Its contents do not follow the Word format.');
  }
  for (const a of body.querySelectorAll('a[href]')) if (!/^(https?:|mailto:|tel:|#)/i.test(a.getAttribute('href')!)) a.removeAttribute('href');
  for (const i of body.querySelectorAll('img')) {
    if (!/^data:/.test(i.src)) i.removeAttribute('src');
    i.addEventListener('error', () => i.replaceWith(h('span', { class: 'gone' }, 'Picture in a format browsers cannot draw')), { once: true });
  }
  bands(body);
  // List counters start at the root, which in here is the host.
  for (const s of styles.querySelectorAll('style')) if (/^\s*:root\s*\{/m.test(s.textContent!)) s.textContent = s.textContent!.replace(/^(\s*):root(\s*\{)/gm, '$1:host$2');
  // Word draws its bullets with symbol fonts, which browsers do not have.
  for (const s of styles.querySelectorAll('style')) s.textContent = s.textContent!.replace(/content:\s*"([^"]*)"/g, (m, t: string) => (/[\uf000-\uf0ff]/.test(t) ? `content:"${t.replace(/[\uf000-\uf0ff]/g, (c) => BULLET[c.charCodeAt(0) & 0xff] ?? '\u2022')}"` : m));
  fonts(styles, ctx.signal);
  const pages = body.querySelectorAll<HTMLElement>('section.docx');
  // A document may leave its page size out. Word then uses its own.
  for (const p of pages) if (!p.style.width) { p.style.width = '21cm'; p.style.minHeight = '29.7cm'; p.style.padding ||= '2.54cm'; }
  if (!body.textContent?.trim() && !body.querySelector('img, svg')) body.append(h('p', { class: 'sheet' }, 'This document is empty.'));
  fitWidth(scroll, body, () => Math.max(...[...pages].slice(0, 50).map((p) => p.offsetWidth), 1), ctx.signal);
};

/** Fonts named in a shadow root are ignored, so the document's own are added by hand. None may take the place of the app's. */
function fonts(styles: HTMLElement, signal: AbortSignal) {
  for (const s of styles.querySelectorAll('style')) for (const r of s.sheet?.cssRules ?? []) {
    if (!(r instanceof CSSFontFaceRule)) continue;
    const family = r.style.getPropertyValue('font-family').replace(/["']/g, '').trim(), src = r.style.getPropertyValue('src');
    if (!family || /b612/i.test(family) || !/^url\("?data:/.test(src)) continue;
    try {
      const f = new FontFace(family, src, { weight: r.style.getPropertyValue('font-weight') || 'normal', style: r.style.getPropertyValue('font-style') || 'normal' });
      document.fonts.add(f);
      signal.addEventListener('abort', () => document.fonts.delete(f));
    } catch { /* a name or source the browser does not accept */ }
  }
}

const BULLET: Record<number, string> = { 0xa7: '\u25aa', 0xb7: '\u2022', 0xd8: '\u27a2', 0xfc: '\u2713', 0x76: '\u2756', 0x71: '\u2751', 0x6e: '\u25a0', 0x6f: '\u25cb', 0xe0: '\u2192', 0xa8: '\u25a1' };
/** Table styles colour the header row and every other row. Word files often leave it to the reader to work out which those are. */
function bands(body: HTMLElement) {
  for (const t of body.querySelectorAll('table')) {
    const rows = [...t.rows], top = t.classList.contains('first-row') ? 1 : 0;
    rows.forEach((r, i) => {
      if (i === 0 && top) r.classList.add('first-row');
      else r.classList.add((i - top) % 2 ? 'even-row' : 'odd-row');
      if (i === rows.length - 1 && t.classList.contains('last-row')) r.classList.add('last-row');
      const cells = [...r.cells];
      if (t.classList.contains('first-col')) cells[0]?.classList.add('first-col');
      if (cells.length > 1 && t.classList.contains('last-col')) cells.at(-1)!.classList.add('last-col');
    });
  }
}

function look(ctx: Parameters<Renderer>[0], doc: Document, zip: ReturnType<typeof openZip>, main: string) {
  const who = new Set([...all(doc, 'ins'), ...all(doc, 'del')].map((e) => at(e, 'author')).filter((x): x is string => !!x));
  if (who.size) ctx.finding('info', `Tracked changes by ${[...who].slice(0, 5).join(', ')} are stored in this document. The view shows the text with insertions kept and deletions left out.`);
  const notes = [...rels(zip, main).values()].find((r) => r.type === 'comments');
  if (notes && zip.has(notes.target)) {
    const c = all(zip.xml(notes.target), 'comment');
    if (c.length) {
      ctx.finding('info', `${plural(c.length, 'comment')} by ${[...new Set(c.map((x) => at(x, 'author') ?? 'someone'))].slice(0, 5).join(', ')} ${c.length === 1 ? 'is' : 'are'} stored in this document. The Details panel shows ${c.length === 1 ? 'it' : 'them'}.`);
      ctx.facts([['Comments', c.map((x) => `${at(x, 'author') ?? 'Someone'}: ${x.textContent?.trim() ?? ''}`).join('\n')]]);
    }
  }
  const hidden = all(doc, 'vanish').filter((v) => at(v, 'val') !== '0' && at(v, 'val') !== 'false' && v.parentElement?.parentElement?.textContent?.trim());
  if (hidden.length) ctx.finding('warn', 'Some text in this document is marked as hidden.');
  const codes = all(doc, 'instrText').map((e) => e.textContent ?? '').join('') + all(doc, 'fldSimple').map((e) => at(e, 'instr') ?? '').join(' ');
  if (/\bDDE(AUTO)?\b/.test(codes)) ctx.finding('danger', 'A field in this document tries to start another program. It was not run.');
  if (/\bINCLUDE(TEXT|PICTURE)\s+"?(https?:|\\\\)/i.test(codes)) ctx.finding('warn', 'A field in this document loads something from a server. It was not loaded.');
  if (all(doc, 'altChunk').length) ctx.finding('info', 'Part of this document is another file placed inside it. That part is not shown.');
  const words = (doc.documentElement.textContent?.match(/[\p{L}\p{N}]+/gu) ?? []).length;
  ctx.facts([['Words', `about ${words.toLocaleString('en')}`]]);
}

export default render;
