import { clean, deadPage } from '../../frame/kit';
import { h } from '../../core/dom';
import { plural } from './docs-media';
import type { Ctx } from '../../frame/contract';
import './docs.css';

/** Finds a file that a page refers to. Returns a data: URL, or undefined when it is not inside the file. */
export type Resolve = (ref: string) => string | undefined;

export interface Kept {
  scripts: number;
  frames: number;
  /** Server name to number of things it would have been asked for. */
  remote: Map<string, number>;
  /** Pictures too small to see. */
  trackers: number;
  links: { text: string; href: string }[];
  /** Parts that only came alive when the cleaned page was read again. */
  hidden: number;
}
export const nothingKept = (): Kept => ({ scripts: 0, frames: 0, remote: new Map(), trackers: 0, links: [], hidden: 0 });

const LOADS = new Set(['src', 'srcset', 'poster', 'background', 'data', 'lowsrc', 'dynsrc', 'imagesrcset']);
const OK = /^(data:|blob:|#|about:)/i;

export const host = (u: string): string => {
  try { return new URL(u.startsWith('//') ? `https:${u}` : u).hostname; } catch { return ''; }
};
const isRemote = (u: string) => /^\s*(https?:|ftp:|\/\/)/i.test(u);
const count = (k: Kept, u: string) => {
  if (!isRemote(u)) return;
  const n = host(u.trim()) || 'an unnamed server';
  k.remote.set(n, (k.remote.get(n) ?? 0) + 1);
};

/** Rewrites url() and @import. Anything not inside the file becomes an empty picture. */
export function css(text: string, resolve: Resolve, k: Kept): string {
  return text
    .replace(/@import\s+(?:url\(\s*)?["']?([^"')\s;]+)["']?\s*\)?[^;]*;?/gi, (_, u: string) => {
      if (!resolve(u)) count(k, u);
      return '';
    })
    .replace(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^)]*?))\s*\)/gi, (_, a?: string, b?: string, c?: string) => {
      const u = (a ?? b ?? c ?? '').trim();
      if (OK.test(u)) return `url("${u.replace(/"/g, '%22')}")`;
      const r = resolve(u);
      if (r) return `url("${r}")`;
      count(k, u);
      return 'url("data:,")';
    })
    // An empty font would be reported as broken. A local one that does not exist is just skipped.
    .replace(/@font-face\s*\{[^}]*\}/gi, (m) => m.replace(/url\("data:,"\)(\s*format\([^)]*\))?/gi, 'local("none")'))
    // Text that would end the style element early.
    .replace(/<\/(?=style)/gi, '<\\/');
}

const fromData = (u: string): string => {
  const cut = u.indexOf(',');
  try {
    const s = u.slice(cut + 1);
    return u.slice(0, cut).endsWith(';base64') ? new TextDecoder().decode(Uint8Array.from(atob(s), (c) => c.charCodeAt(0))) : decodeURIComponent(s);
  } catch { return ''; }
};

/**
 * Takes everything out of a page that would run, submit or load, and counts it.
 * The parsed page is inert: nothing loads or runs while it is being edited.
 */
export function strip(html: string, resolve: Resolve = () => undefined): { doc: Document; kept: Kept } {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const k = nothingKept();
  for (const e of [...doc.querySelectorAll('script, noscript, iframe, frame, object, embed, applet, portal, fencedframe, base, meta, link, template')]) {
    const t = e.localName;
    if (t === 'script') {
      if (!/json|template/i.test(e.getAttribute('type') ?? '')) k.scripts++;
      e.remove();
    } else if (t === 'link') {
      const rel = e.getAttribute('rel') ?? '', href = e.getAttribute('href') ?? '';
      const got = /stylesheet/i.test(rel) ? resolve(href) : undefined;
      if (got) {
        const s = doc.createElement('style');
        s.textContent = fromData(got);
        const media = e.getAttribute('media');
        if (media) s.setAttribute('media', media);
        e.replaceWith(s);
        continue;
      }
      if (/stylesheet|preload|icon|prefetch/i.test(rel)) count(k, href);
      e.remove();
    } else if (t === 'noscript') {
      // Scripts never run here, so this is what the page wants to show.
      if (/googletag|facebook\.com\/tr/i.test(e.innerHTML)) { e.remove(); continue; }
      e.replaceWith(...e.childNodes);
    } else if (t === 'meta' || t === 'base' || t === 'template') e.remove();
    else {
      count(k, e.getAttribute('src') ?? e.getAttribute('data') ?? '');
      k.frames++;
      e.remove();
    }
  }
  for (const s of doc.querySelectorAll('style')) s.textContent = css(s.textContent ?? '', resolve, k);
  for (const e of [...doc.querySelectorAll('*')]) {
    const link = e.localName === 'a' || e.localName === 'area';
    for (const a of [...e.attributes]) {
      const n = a.localName.toLowerCase();
      const u = a.value.trim();
      if (n.startsWith('on')) { e.removeAttributeNode(a); k.scripts++; }
      else if (n === 'style') { if (/url\(|@import/i.test(u)) a.value = css(u, resolve, k); }
      else if (n === 'href' && link) {
        e.removeAttributeNode(a);
        if (/^javascript:/i.test(u)) k.scripts++;
        else if (u.startsWith('#')) e.setAttribute('data-in', u);
        else if (u) {
          k.links.push({ text: (e.textContent ?? '').trim().slice(0, 300), href: u });
          e.setAttribute('data-to', u);
          e.setAttribute('title', u.slice(0, 500));
        }
      } else if (['ping', 'action', 'formaction', 'http-equiv', 'srcdoc', 'autofocus'].includes(n)) e.removeAttributeNode(a);
      else if (LOADS.has(n) || n === 'href') {
        if (OK.test(u)) continue;
        const set = n.endsWith('srcset');
        const got = set ? undefined : resolve(u);
        if (got) { a.value = got; continue; }
        e.removeAttributeNode(a);
        if (!u || (set && e.hasAttribute('src'))) continue;
        const first = set ? u.split(/\s/)[0]! : u;
        count(k, first);
        const w = parseFloat(e.getAttribute('width') ?? '99'), t = parseFloat(e.getAttribute('height') ?? '99');
        if (isRemote(first) && e.localName === 'img' && (w <= 2 || t <= 2 || /display:\s*none|(^|[^-])(width|height):\s*[01]px/i.test(e.getAttribute('style') ?? ''))) {
          k.trackers++;
          e.remove();
          break;
        }
      }
    }
  }
  return { doc, kept: k };
}

const BASE = 'a[data-to]{color:#174fa5;text-decoration:underline}img:not([src]){outline:1px dashed #9aa7ad;outline-offset:-1px;color:#4a5f6b;font:13px/1.4 sans-serif}';

/** A stripped page in a frame with every permission off. */
export function page(html: string, resolve?: Resolve, extra = ''): { frame: HTMLIFrameElement; kept: Kept; doc: Document } {
  const { doc, kept } = strip(html, resolve);
  // A plain "#x" would leave the page, because its base address is the app's.
  for (const a of doc.querySelectorAll('[data-in]')) a.setAttribute('href', `about:srcdoc${a.getAttribute('data-in')}`);
  const s = doc.createElement('style');
  s.textContent = BASE + extra;
  doc.head.prepend(s);
  return { frame: deadPage((doc.doctype ? '<!DOCTYPE html>' : '') + doc.documentElement.outerHTML, (n) => { kept.hidden += n; }), kept, doc };
}

/**
 * clean() tests every attribute as if it were an address, so it also drops plain
 * ones such as colspan and viewBox. These carry no address, so they are kept
 * under a data name and put back when their value is plain.
 */
const PLAIN = new Map('width height colspan rowspan span start reversed align valign dir lang border cellpadding cellspacing bgcolor color size face type datetime viewBox preserveAspectRatio x y x1 y1 x2 y2 cx cy r rx ry d points transform fill stroke stroke-width stroke-linecap stroke-linejoin stroke-dasharray stroke-opacity fill-opacity fill-rule opacity offset stop-color stop-opacity gradientUnits gradientTransform font-size font-family font-weight text-anchor dx dy'.split(' ').map((n) => [n.toLowerCase(), n]));
export function tidy(doc: Document, keep = false): DocumentFragment {
  for (const e of doc.body.querySelectorAll('*')) for (const a of [...e.attributes]) if (PLAIN.has(a.localName.toLowerCase())) e.setAttribute(`data-kept-${a.localName}`, a.value);
  const node = clean(doc.body.innerHTML, keep);
  for (const e of node.querySelectorAll('*')) for (const a of [...e.attributes]) {
    if (!a.name.startsWith('data-kept-')) continue;
    e.removeAttribute(a.name);
    const n = PLAIN.get(a.name.slice(10));
    if (n && (e.localName !== 'a') && (/^[^:<>\\&]*$/.test(a.value)) && !/url\s*\(/i.test(a.value)) e.setAttribute(n, a.value);
  }
  return node;
}

/** Untrusted markup for the app's own page. Pictures that are not in the file become a line of text. */
export function safe(html: string, resolve?: Resolve): { node: DocumentFragment; kept: Kept } {
  const { doc, kept } = strip(html, resolve);
  for (const a of doc.querySelectorAll('[data-to], [data-in]')) a.setAttribute('href', (a.getAttribute('data-to') ?? a.getAttribute('data-in'))!);
  const node = tidy(doc);
  for (const i of node.querySelectorAll('img:not([src])')) i.replaceWith(h('span', { class: 'gone' }, i.getAttribute('alt') || 'Picture not in this file'));
  return { node, kept };
}

/** Plain sentences about what was kept out. */
export function report(ctx: Ctx, k: Kept, what = 'page'): void {
  if (k.hidden) ctx.finding('danger', `This ${what} hides markup that is built to slip past a cleaner. It was found and removed.`);
  const n = [...k.remote.values()].reduce((a, b) => a + b, 0);
  if (k.scripts) ctx.finding('info', `This ${what} contains ${plural(k.scripts, 'script')}. ${k.scripts === 1 ? 'It was' : 'They were'} not run.`);
  if (n) {
    const hosts = [...k.remote.keys()];
    ctx.finding('warn', `This ${what} asks for ${plural(n, 'file')} from ${hosts.slice(0, 4).join(', ')}${hosts.length > 4 ? ` and ${plural(hosts.length - 4, 'other server')}` : ''}. Nothing was loaded.`);
  }
  if (k.trackers) ctx.finding('warn', `This ${what} contains ${plural(k.trackers, 'invisible picture')} that would tell its sender when you open it. ${k.trackers === 1 ? 'It was' : 'They were'} not loaded.`);
  if (k.frames) ctx.finding('info', `This ${what} embeds ${plural(k.frames, 'other page or plug-in', 'other pages or plug-ins')}. ${k.frames === 1 ? 'It was' : 'They were'} left out.`);
}
