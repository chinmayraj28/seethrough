import { Marked } from 'marked';
import { paint } from './docs-code';
import { safe, type Kept, type Resolve } from './docs-page';

const md = new Marked({ gfm: true, async: false });
md.use({ renderer: { checkbox: ({ checked }) => (checked ? '\u2611 ' : '\u2610 ') } });

/** Footnotes, which the markdown library does not know. Code blocks are left alone. */
function footnotes(text: string): string {
  if (!/^\[\^[^\]]+\]:/m.test(text)) return text;
  const notes = new Map<string, string>();
  const bits = text.split(/(^ {0,3}(?:```|~~~)[\s\S]*?^ {0,3}(?:```|~~~)[ \t]*$)/m);
  for (let i = 0; i < bits.length; i += 2) bits[i] = bits[i]!.replace(/^\[\^([^\]\s]+)\]:[ \t]*(.*(?:\n(?:[ \t]{2,}|\t).+)*)/gm, (_, id: string, t: string) => { notes.set(id, t.replace(/\n\s+/g, ' ')); return ''; });
  const order: string[] = [];
  for (let i = 0; i < bits.length; i += 2) bits[i] = bits[i]!.replace(/\[\^([^\]\s]+)\]/g, (m, id: string) => {
    if (!notes.has(id)) return m;
    if (!order.includes(id)) order.push(id);
    const n = order.indexOf(id) + 1;
    return `<sup><a href="#note-${n}">${n}</a></sup>`;
  });
  return `${bits.join('')}\n\n---\n\n${order.map((id, i) => `${i + 1}. <span id="note-${i + 1}"></span>${notes.get(id)}`).join('\n')}\n`;
}

/** Markdown to clean nodes, with heading anchors and coloured code. */
export function markdown(text: string, resolve?: Resolve): { node: DocumentFragment; kept: Kept; heads: HTMLElement[] } {
  let html: string;
  try { html = md.parse(footnotes(text)) as string; } catch { throw new Error('This text is nested too deeply to lay out. The Source view shows it.'); }
  const { node, kept } = safe(html, resolve);
  const used = new Map<string, number>();
  const heads = [...node.querySelectorAll<HTMLElement>('h1, h2, h3, h4, h5, h6')];
  for (const e of heads) {
    const base = (e.textContent ?? '').toLowerCase().trim().replace(/[^\p{L}\p{N}\s_-]/gu, '').replace(/\s/g, '-');
    const n = used.get(base) ?? 0;
    used.set(base, n + 1);
    if (!e.id) e.id = n ? `${base}-${n}` : base;
  }
  paint(node);
  return { node, kept, heads };
}
