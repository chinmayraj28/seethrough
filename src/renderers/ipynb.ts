import type { Renderer } from '../frame/contract';
import { h } from '../core/dom';
import { MB } from '../core/bytes';
import { markdown } from './lib/docs-md';
import { colour } from './lib/docs-code';
import { nothingKept, report, safe, type Kept } from './lib/docs-page';
import { blob, imageType, plural, tick, unbase64 } from './lib/docs-media';
import { url } from '../frame/kit';
import './ipynb.css';

type Text = string | string[] | undefined;
interface Output { output_type?: string; name?: string; stream?: string; text?: Text; data?: Record<string, unknown>; traceback?: string[]; ename?: string; evalue?: string; png?: string; jpeg?: string; svg?: Text; html?: Text }
interface Cell { cell_type?: string; source?: Text; input?: Text; outputs?: Output[]; execution_count?: number | null; prompt_number?: number; attachments?: Record<string, Record<string, string>>; level?: number }
const join = (t: unknown): string => (Array.isArray(t) ? t.map(String).join('') : typeof t === 'string' ? t : '');
/** Removes the colour codes a terminal would use. */
export const plainAnsi = (s: string) => s.replace(/\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07]*(\x07|\x1b\\)|\x1b[@-Z\\-_]/g, '');

const render: Renderer = async (ctx) => {
  let nb: { cells?: Cell[]; worksheets?: { cells?: Cell[] }[]; metadata?: { kernelspec?: { display_name?: string; language?: string }; language_info?: { name?: string; version?: string } }; nbformat?: number };
  try { nb = JSON.parse(await ctx.text(256 * MB)) as typeof nb; } catch { throw new Error('This notebook is damaged or cut short. Its JSON does not add up.'); }
  const cells = nb?.cells ?? nb?.worksheets?.flatMap((w) => w.cells ?? []);
  if (!Array.isArray(cells)) throw new Error('This file has no notebook cells in it.');
  const lang = nb.metadata?.language_info?.name ?? nb.metadata?.kernelspec?.language ?? 'python';
  const sum = nothingKept();
  const add = (k: Kept) => { sum.scripts += k.scripts; sum.frames += k.frames; sum.trackers += k.trackers; for (const [n, c] of k.remote) sum.remote.set(n, (sum.remote.get(n) ?? 0) + c); };
  const page = h('div', { class: 'nb' });
  ctx.root.append(page);
  let errors = 0, code = 0, order = 0, shuffled = false;
  let i = 0;
  for (const c of cells) {
    if (!c || typeof c !== 'object') continue;
    if (++i % 40 === 0) { await tick(); if (ctx.signal.aborted) return; }
    const src = join(c.source ?? c.input);
    if (c.cell_type === 'markdown' || c.cell_type === 'heading') {
      let made: ReturnType<typeof markdown>;
      try { made = markdown(c.cell_type === 'heading' ? `${'#'.repeat(c.level ?? 1)} ${src}` : src, (ref) => {
        const a = /^attachment:/.test(ref) ? c.attachments?.[decodeURIComponent(ref.slice(11))] : undefined;
        const [type, data] = Object.entries(a ?? {})[0] ?? [];
        return type && /^image\/(png|jpe?g|gif|webp)$/.test(type) ? `data:${type};base64,${data!.replace(/\s/g, '')}` : undefined;
      }); } catch { page.append(h('pre', { class: 'nb-raw' }, src)); continue; }
      add(made.kept);
      page.append(h('div', { class: 'nb-md prose' }, made.node));
      continue;
    }
    if (c.cell_type !== 'code') { page.append(h('pre', { class: 'nb-raw' }, src)); continue; }
    code++;
    const n = c.execution_count ?? c.prompt_number;
    if (n) { if (n < order) shuffled = true; order = n; }
    const el = h('code', null, src);
    colour(el, /^%%(bash|sh)/.test(src) ? 'bash' : /^%%(html)/.test(src) ? 'xml' : lang);
    page.append(h('div', { class: 'nb-code' }, h('span', { class: 'nb-n', title: n ? `Run number ${n}` : 'Not run' }, n ? `[${n}]` : '[ ]'), h('pre', null, el)));
    for (const o of (Array.isArray(c.outputs) ? c.outputs : []).slice(0, 500)) {
      const out = output(o);
      if (out) page.append(h('div', { class: 'nb-out' }, out));
    }
  }
  report(ctx, sum, 'notebook');
  if (errors) ctx.finding('info', `${plural(errors, 'cell')} ended in an error when this notebook was last run.`);
  ctx.facts([['Cells', cells.length], ['Code cells', code], ['Language', `${lang} ${nb.metadata?.language_info?.version ?? ''}`.trim()], ['Kernel', nb.metadata?.kernelspec?.display_name ?? ''], ['Run order', shuffled ? 'Cells were not run from top to bottom.' : '']]);
  if (!cells.length) page.append(h('p', { class: 'dim' }, 'This notebook has no cells.'));

  function text(s: string, cls = ''): HTMLElement {
    s = plainAnsi(s);
    const long = s.length > 200_000;
    return h('pre', { class: cls }, long ? `${s.slice(0, 200_000)}\n\n${(s.length - 200_000).toLocaleString('en')} more characters are in the Source view.` : s);
  }
  function output(o: Output): Node | null {
    const kind = o.output_type;
    if (kind === 'stream') return text(join(o.text), (o.name ?? o.stream) === 'stderr' ? 'err' : '');
    if (kind === 'error' || kind === 'pyerr') { errors++; return text(o.traceback?.length ? o.traceback.join('\n') : `${o.ename}: ${o.evalue}`, 'err'); }
    const d: Record<string, unknown> = o.data ?? { 'image/png': o.png, 'image/jpeg': o.jpeg, 'image/svg+xml': o.svg, 'text/html': o.html, 'text/plain': o.text };
    for (const t of ['image/png', 'image/jpeg', 'image/gif', 'image/webp']) {
      const s = join(d[t]);
      if (!s) continue;
      const b = unbase64(s);
      if (imageType(b)) return h('img', { src: url(blob(b, t), ctx.signal), alt: join(d['text/plain']).slice(0, 200) || 'Output picture', loading: 'lazy' });
    }
    const vec = join(d['image/svg+xml']);
    if (vec) return h('img', { src: url(new Blob([vec], { type: 'image/svg+xml' }), ctx.signal), alt: 'Output picture', loading: 'lazy' });
    const web = join(d['text/html']);
    if (web) {
      const { node, kept } = safe(web);
      add(kept);
      if (node.textContent?.trim() || node.querySelector('img, svg')) return h('div', { class: 'nb-html prose' }, node);
    }
    const md = join(d['text/markdown']);
    if (md) { const r = markdown(md); add(r.kept); return h('div', { class: 'nb-html prose' }, r.node); }
    const tex = join(d['text/latex']);
    if (d['text/plain'] !== undefined) return text(join(d['text/plain']));
    if (tex) return text(tex);
    const js = d['application/json'];
    if (js !== undefined) return text(JSON.stringify(js, null, 2));
    const other = Object.keys(d).filter((k) => d[k] !== undefined);
    return other.length ? h('p', { class: 'dim' }, `Interactive output (${other[0]}) is not shown.`) : null;
  }
};
export default render;
