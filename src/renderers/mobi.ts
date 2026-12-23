import type { Renderer } from '../frame/contract';
import { url } from '../frame/kit';
import { anchors, parseMobi } from './lib/docs-mobi';
import { blob, imageType } from './lib/docs-media';
import { chapter, closeTags } from './lib/docs-shadow';
import { book } from './lib/docs-ui';

const render: Renderer = async (ctx) => {
  const m = parseMobi(await ctx.bytes());
  const raw = m.kf8 ? m.html : anchors(m.html);
  const dec = new TextDecoder(m.utf8 ? 'utf-8' : 'windows-1252');
  let html = dec.decode(raw);
  if (!/<(p|div|br|h\d|html|body)\b/i.test(html)) html = html.split(/\r?\n/).map((l) => `<p>${l.replace(/&/g, '&amp;').replace(/</g, '&lt;') || '&nbsp;'}</p>`).join('');
  const urls = new Map<number, string | undefined>();
  const picture = (n: number): string | undefined => {
    if (urls.has(n)) return urls.get(n);
    const r = m.records[n];
    const t = r ? imageType(r) : '';
    const u = t ? url(blob(r!, t), ctx.signal) : undefined;
    urls.set(n, u);
    return u;
  };
  const resolve = (ref: string) => {
    const k = /^kindle:embed:([0-9A-V]+)/i.exec(ref) ?? /^rec:(\d+)/.exec(ref);
    if (!k) return undefined;
    return picture(m.firstImage + (ref.startsWith('rec') ? +k[1]! : parseInt(k[1]!, 32)) - 1);
  };
  html = closeTags(html)
    .replace(/<img\b([^>]*?)\brecindex=["']?0*(\d+)["']?/gi, '<img$1 src="rec:$2"')
    .replace(/\bfilepos=["']?0*(\d+)["']?/gi, 'href="#fp$1"')
    .replace(/<\/?(html|body|head)\b[^>]*>|<guide>[\s\S]*?<\/guide>|<\?xml[^>]*\?>|<!DOCTYPE[^>]*>/gi, '')
    .replace(/<title>[\s\S]*?<\/title>/gi, '');
  // Old books mark page breaks. KF8 books keep one skeleton per chapter, with ids that start a new part.
  const cuts = m.kf8 ? /(?=<(?:h1|h2)\b)/i : /<mbp:pagebreak[^>]*>(?:\s*<\/mbp:pagebreak>)?/i;
  const parts: string[] = [];
  for (const s of html.split(cuts)) {
    const words = s.replace(/<[^>]*>/g, '').trim().length;
    if (!words && !/<img/i.test(s) && !/id=/.test(s)) continue;
    // Tiny pieces join the one before, so a chapter is worth a page turn.
    if (parts.length && m.kf8 && parts.at(-1)!.replace(/<[^>]*>/g, '').trim().length < 400) parts[parts.length - 1] += s; else if (parts.length < 5000) parts.push(s); else parts[parts.length - 1] += s;
  }
  if (!parts.length) throw new Error('This book has no text in it.');
  const place = new Map<string, number>();
  parts.forEach((p, i) => { for (const x of p.matchAll(/\b(?:id|name)=["']([^"']+)["']/g)) if (!place.has(x[1]!)) place.set(x[1]!, i); });
  const words = (s: string) => new DOMParser().parseFromString(s, 'text/html').body.textContent?.replace(/\s+/g, ' ').trim() ?? '';
  const toc = parts.map((p, i) => {
    const t = /<h[1-4]\b[^>]*>([\s\S]*?)<\/h[1-4]>/i.exec(p);
    return { title: (t && words(t[1]!)) || words(p.slice(0, 1500)).slice(0, 60) || (i ? 'Picture' : 'Cover'), depth: 0, chapter: i };
  });
  ctx.facts([['Title', m.title], ...m.meta, ['Kindle format', m.kf8 ? 'KF8 (AZW3)' : `MOBI ${m.version || 'PalmDOC'}`], ['Parts', parts.length]]);
  const cover = m.cover >= 0 ? picture(m.firstImage + m.cover) : undefined;
  if (cover && !/<img/i.test(parts[0]!)) { parts[0] = `<p><img src="${cover}" alt="Cover"></p>${parts[0]}`; }
  const reader = book(ctx.root, parts.map((p, i) => ({
    title: toc[i]!.title,
    show: () => chapter(p, resolve, (ref) => { const i2 = place.get(ref.replace(/^#/, '')); if (i2 !== undefined) void reader.open(i2, ref.slice(1)); }).node,
  })), toc);
  await reader.open(0);
};
export default render;
