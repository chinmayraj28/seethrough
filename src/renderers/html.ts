import type { Renderer } from '../frame/contract';
import { MB } from '../core/bytes';
import { dataUrl } from './lib/docs-media';
import { page, report, host } from './lib/docs-page';
import { parts, partText, type Part } from './lib/docs-mime';

const render: Renderer = async (ctx) => {
  const b = await ctx.bytes(96 * MB);
  const head = new TextDecoder('latin1').decode(b.subarray(0, 4096));
  const saved = ctx.ext === 'mhtml' || ctx.ext === 'mht' || (/^(from|mime-version|content-type|snapshot-content-location):/im.test(head) && /multipart\/related/i.test(head) && !/^\s*</.test(head));
  let html: string;
  let resolve: ((ref: string) => string | undefined) | undefined;
  if (saved) {
    const all = parts(b);
    const main = all.find((p) => p.type === 'text/html' || p.type === 'application/xhtml+xml');
    if (!main) throw new Error('This saved page has no web page inside it. It is probably cut short.');
    html = partText(main);
    const base = main.headers.get('content-location') ?? '';
    const map = new Map<string, Part>();
    for (const p of all) {
      const at = p.headers.get('content-location'), id = p.headers.get('content-id');
      if (at) map.set(at, p);
      if (id) map.set(`cid:${id.replace(/^<|>$/g, '')}`, p);
    }
    const done = new Map<Part, string>();
    let spent = 0;
    resolve = (ref) => {
      let full = ref;
      try { full = new URL(ref, base || undefined).href; } catch { /* relative without a base */ }
      const p = map.get(ref) ?? map.get(full);
      if (!p || (spent += p.body.length) > 256 * MB) return undefined;
      let u = done.get(p);
      if (!u) {
        // Style sheets refer to other parts, so point them at the packed copies too.
        const text = p.type === 'text/css' ? partText(p).replace(/url\(\s*["']?([^"')]+)["']?\s*\)/gi, (m, x: string) => {
          let y = x;
          try { y = new URL(x, p.headers.get('content-location')).href; } catch { /* leave it */ }
          const q = map.get(y);
          return q && q !== p && q.type !== 'text/css' ? `url("${dataUrl(q.body, q.type)}")` : m;
        }) : null;
        u = dataUrl(text === null ? p.body : new TextEncoder().encode(text), p.type);
        done.set(p, u);
      }
      return u;
    };
    ctx.facts([['Saved from', base], ['Saved parts', all.length]]);
  } else html = await ctx.text(96 * MB);

  const { frame, kept, doc } = page(html, resolve);
  report(ctx, kept);
  const pass = doc.querySelectorAll('input[type=password]').length;
  if (pass) ctx.finding('warn', 'This page has a password box. Pages sent as files are often fake sign-in pages. Nothing typed here can be sent.');
  if (kept.scripts && !doc.body.textContent?.trim() && !doc.querySelector('img, svg, canvas')) ctx.finding('info', 'This page builds its content with scripts, so it looks empty here. The Source view shows its code.');
  const out = new Set(kept.links.map((l) => host(l.href)).filter(Boolean));
  ctx.facts([['Title', doc.title], ['Scripts kept out', kept.scripts || ''], ['Links', kept.links.length || ''], ['Links lead to', [...out].slice(0, 20).join(', ')]]);
  ctx.root.append(frame);
};
export default render;
