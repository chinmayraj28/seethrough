import type { Renderer } from '../frame/contract';
import hljs from 'highlight.js/lib/common';
import { h } from '../core/dom';
import { size } from '../core/bytes';
import './code.css';

const LANG: Record<string, string> = {
  mjs: 'javascript', cjs: 'javascript', jsx: 'javascript', tsx: 'typescript', h: 'c', hpp: 'cpp', cc: 'cpp',
  bash: 'bash', zsh: 'bash', fish: 'bash', sh: 'bash', kt: 'kotlin', rs: 'rust', rb: 'ruby', py: 'python', pl: 'perl',
  svg: 'xml', html: 'xml', htm: 'xml', xhtml: 'xml', vue: 'xml', svelte: 'xml', geojson: 'json', topojson: 'json', gpx: 'xml', kml: 'xml',
  ipynb: 'json', jsonl: 'json', ndjson: 'json', har: 'json', webmanifest: 'json', toml: 'ini', cfg: 'ini', conf: 'ini', env: 'ini', yml: 'yaml',
  markdown: 'markdown', md: 'markdown', patch: 'diff', cs: 'csharp', m: 'objectivec', mm: 'objectivec', sass: 'scss',
  txt: 'plaintext', log: 'plaintext', csv: 'plaintext', srt: 'plaintext', eml: 'plaintext', rtf: 'plaintext',
};
const LINE = 21;

/** Text with line numbers and find. Only the lines on screen are in the page. */
const render: Renderer = async (ctx) => {
  const text = await ctx.text(256 * 1024 * 1024);
  const lines = text.split(/\r\n|\n|\r/);
  if (lines.length > 1 && lines.at(-1) === '') lines.pop();
  // A script says what it is on its first line, whatever its name is.
  const says = /^#!.*\b(python|node|perl|ruby|php|lua|\w*sh)\d?/.exec(text)?.[1];
  const lang = says ? (says.endsWith('sh') ? 'bash' : says === 'node' ? 'javascript' : says) : (LANG[ctx.ext] ?? ctx.ext);
  const known = lang !== 'plaintext' && hljs.getLanguage(lang);
  const colour = known && text.length < 1_500_000;
  let painted: string[] | null = null;
  if (colour) painted = splitMarkup(hljs.highlight(text.replace(/\r\n?/g, '\n'), { language: lang, ignoreIllegals: true }).value);
  ctx.facts([['Lines', lines.length.toLocaleString('en')], ['Longest line', `${lines.reduce((m, l) => Math.max(m, l.length), 0).toLocaleString('en')} characters`], ...(known ? [['Language', hljs.getLanguage(lang)!.name ?? lang] as [string, string]] : [])]);
  if (/[\u202a-\u202e\u2066-\u2069]/.test(text)) ctx.finding('warn', 'The text contains hidden characters that change reading order. Code can look different from what it does.');

  const gutter = `${String(lines.length).length + 1}ch`;
  const pad = h('div', { class: 'code-pad' });
  const box = h('div', { class: 'code', tabindex: 0, role: 'region', 'aria-label': 'Text' }, pad);
  box.style.setProperty('--g', gutter);
  const find = h('input', { class: 'field', type: 'search', placeholder: 'Find', 'aria-label': 'Find in text' });
  const where = h('span', { class: 'dim', 'aria-live': 'polite' });
  const wrap = h('button', { class: 'btn push', 'aria-pressed': 'false' }, 'Wrap lines');
  let hits: number[] = [];
  let hit = -1;
  let q = '';
  const full = lines.length * LINE;
  const tall = Math.min(full, 15_000_000);

  const wrapped = () => wrap.getAttribute('aria-pressed') === 'true';
  const row = (i: number) => {
    const c = h('code');
    // highlight.js escapes its input, so this only ever contains its own spans.
    if (painted) c.innerHTML = painted[i] ?? '';
    else c.textContent = lines[i]!.length > 20000 ? `${lines[i]!.slice(0, 20000)} … ${size(lines[i]!.length - 20000)} more` : lines[i]!;
    return h('div', { class: `ln${hits[hit] === i ? ' hit' : ''}` }, h('i', null, i + 1), c);
  };
  const draw = () => {
    if (wrapped()) return;
    const vh = box.clientHeight || 600;
    const real = full > tall ? (box.scrollTop / Math.max(1, tall - vh)) * (full - vh) : box.scrollTop;
    const a = Math.max(0, Math.floor(real / LINE) - 10);
    const z = Math.min(lines.length, a + Math.ceil(vh / LINE) + 20);
    const block = h('div', { class: 'code-block' });
    for (let i = a; i < z; i++) block.append(row(i));
    block.style.transform = `translateY(${box.scrollTop + a * LINE - real}px)`;
    pad.style.height = `${tall}px`;
    pad.replaceChildren(block);
  };
  const go = (n: number) => {
    if (!hits.length) return;
    hit = (n + hits.length) % hits.length;
    where.textContent = `${hit + 1} of ${hits.length.toLocaleString('en')}`;
    if (wrapped()) { paintWrapped(); box.querySelector('.hit')?.scrollIntoView({ block: 'center' }); return; }
    const y = hits[hit]! * LINE - box.clientHeight / 2;
    box.scrollTop = full > tall ? (y / (full - box.clientHeight)) * (tall - box.clientHeight) : y;
    draw();
  };
  const paintWrapped = () => {
    pad.style.height = '';
    pad.replaceChildren(...lines.map((_, i) => row(i)));
  };
  wrap.onclick = () => {
    const on = !wrapped();
    wrap.setAttribute('aria-pressed', String(on));
    box.classList.toggle('wrap', on);
    if (on) paintWrapped(); else draw();
  };
  wrap.hidden = lines.length > 20000;
  find.oninput = () => {
    q = find.value.toLowerCase();
    hits = [];
    hit = -1;
    if (q) for (let i = 0; i < lines.length; i++) if (lines[i]!.toLowerCase().includes(q)) hits.push(i);
    where.textContent = q && !hits.length ? 'Not found' : '';
    if (hits.length) go(0); else if (wrapped()) paintWrapped(); else draw();
  };
  find.onkeydown = (e) => { if (e.key === 'Enter') go(hit + (e.shiftKey ? -1 : 1)); };
  ctx.root.addEventListener('keydown', (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key === 'f') { e.preventDefault(); find.focus(); find.select(); }
  });
  let queued = false;
  box.addEventListener('scroll', () => { if (!queued) { queued = true; requestAnimationFrame(() => { queued = false; draw(); }); } }, { passive: true });
  const ro = new ResizeObserver(draw);
  ro.observe(box);
  ctx.signal.addEventListener('abort', () => ro.disconnect());
  ctx.root.append(h('div', { class: 'split' }, h('div', { class: 'tools' }, find, where, wrap), box));
  draw();
};

/** Cuts highlighted markup into lines, closing and reopening spans at each break. */
export function splitMarkup(html: string): string[] {
  const out: string[] = [];
  let open: string[] = [];
  let line = '';
  for (const part of html.split(/(<span[^>]*>|<\/span>|\n)/)) {
    if (part === '\n') { out.push(line + '</span>'.repeat(open.length)); line = open.join(''); }
    else {
      if (part.startsWith('<span')) open.push(part);
      else if (part === '</span>') open = open.slice(0, -1);
      line += part;
    }
  }
  out.push(line);
  return out;
}

export default render;
