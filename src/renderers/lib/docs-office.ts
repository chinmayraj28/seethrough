import type { Ctx } from '../../frame/contract';
import { h } from '../../core/dom';
import { plural } from './docs-media';
import { host } from './docs-page';
import { rels, type Zip } from './docs-zip';
import { all } from './docs-xml';

/** What Word and PowerPoint packages have in common: macros, outside links, embedded objects, properties. */
export function inspectOffice(ctx: Ctx, zip: Zip, what: string): void {
  if (zip.names.some((n) => /vbaProject\.bin$/i.test(n))) ctx.finding('danger', `This ${what} contains macros. They were not run.`);
  if (zip.names.some((n) => /(^|\/)activeX\//i.test(n))) ctx.finding('warn', `This ${what} contains ActiveX controls. They were not started.`);
  const inside = zip.names.filter((n) => /\/embeddings\/[^/]+$/i.test(n) && !/\.(xlsx|xls)$/i.test(n));
  if (inside.length) ctx.finding('warn', `${plural(inside.length, 'embedded object')} ${inside.length === 1 ? 'is' : 'are'} packed inside this ${what}. The Contents view lists ${inside.length === 1 ? 'it' : 'them'}.`);
  const seen = new Set<string>();
  for (const n of zip.names) {
    const m = /^(.*?)_rels\/([^/]+)\.rels$/.exec(n);
    if (!m || seen.size > 20) continue;
    let map: ReturnType<typeof rels>;
    try { map = rels(zip, m[1]! + m[2]!); } catch { continue; }
    for (const r of map.values()) {
      if (!r.external || r.type === 'hyperlink') continue;
      const key = `${r.type} ${r.target}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const to = host(r.target) || r.target.slice(0, 120);
      if (r.type === 'attachedTemplate') {
        // Word stores the path of a plain local template too. Only an address on a server is a trap.
        if (/^(https?:|ftp:|\\\\|file:\/\/[^/])/i.test(r.target)) ctx.finding('danger', `This ${what} loads its template from ${to}. That can bring in macros. It was not loaded.`);
      } else if (/oleObject|frame|subDocument/i.test(r.type)) ctx.finding('danger', `This ${what} pulls in an object from ${to}. It was not loaded.`);
      else ctx.finding('warn', `This ${what} asks for ${/image/i.test(r.type) ? 'a picture' : 'a file'} from ${to}. It was not loaded.`);
    }
  }
  const text = (part: string, tag: string) => { try { return all(zip.xml(part), tag)[0]?.textContent?.trim() ?? ''; } catch { return ''; } };
  const day = (s: string) => s.replace('T', ' ').replace(/:\d\dZ?$/, '');
  if (zip.has('docProps/core.xml')) ctx.facts([
    ['Title', text('docProps/core.xml', 'title')], ['Author', text('docProps/core.xml', 'creator')], ['Last saved by', text('docProps/core.xml', 'lastModifiedBy')],
    ['Created', day(text('docProps/core.xml', 'created'))], ['Changed', day(text('docProps/core.xml', 'modified'))],
  ]);
  if (zip.has('docProps/app.xml')) ctx.facts([['Written with', text('docProps/app.xml', 'Application')], ['Company', text('docProps/app.xml', 'Company')]]);
}

/** Finds the main part by relationship, then by its usual name. */
export function mainPart(zip: Zip, usual: string): string {
  for (const r of rels(zip, '').values()) if (r.type === 'officeDocument' && zip.has(r.target)) return r.target;
  if (zip.has(usual)) return usual;
  throw new Error('The package opens, but the document inside it is missing.');
}

/** Keeps wide pages inside the view by scaling them down, never up. */
export function fitWidth(outer: HTMLElement, inner: HTMLElement, width: () => number, signal: AbortSignal, max = 1): void {
  const fit = () => {
    const room = outer.clientWidth - (outer.clientWidth > 760 ? 48 : 0), w = width();
    if (room > 0 && w > 0) inner.style.setProperty('zoom', String(Math.min(max, room / w)));
  };
  const ro = new ResizeObserver(fit);
  ro.observe(outer);
  signal.addEventListener('abort', () => ro.disconnect());
  fit();
}

export const box = (cls: string, text: string) => h('div', { class: cls }, text);
