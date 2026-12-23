import type { Renderer } from '../frame/contract';
import { size } from '../core/bytes';
import { extOf } from '../core/detect';
import { byExt } from '../core/formats';
import { h } from '../core/dom';
import { note } from '../frame/kit';
import { openAny, type Entry } from './lib/unpack';
import './archive.css';

/** Folder by folder listing. Opening an entry starts a new sealed frame for it. */
const render: Renderer = async (ctx) => {
  const a = await openAny(ctx.file, ctx.name);
  const files = a.entries.filter((e) => !e.dir);
  const total = files.reduce((n, e) => n + e.size, 0);
  ctx.facts([['Packed with', a.kind], ['Files inside', files.length.toLocaleString('en')], ['Unpacked size', size(total)], ...(a.comment ? [['Comment', a.comment] as [string, string]] : [])]);
  if (files.some((e) => e.locked)) ctx.finding('warn', 'Some files are locked with a password. Their names are visible, their contents are not.');
  if (a.entries.some((e) => /(^|[/\\])\.\.([/\\]|$)/.test(e.path) || /^([/\\]|[a-z]:)/i.test(e.path))) ctx.finding('danger', 'Some paths try to write outside the folder you would unpack into. Careless unpackers can be tricked into replacing other files.');
  if (total > 200 * 1024 * 1024 && total / Math.max(1, ctx.file.size) > 200) ctx.finding('danger', `This archive grows ${Math.round(total / ctx.file.size).toLocaleString('en')} times when unpacked. It may be a decompression bomb.`);
  const programs = ctx.format.id === 'archive' && /^(zip|rar|7z|)$/.test(ctx.ext) ? files.filter((e) => /\.(exe|scr|bat|cmd|com|vbs|js|jse|wsf|hta|lnk|ps1|msi)$/i.test(e.path)) : [];
  if (programs.length) ctx.finding('warn', programs.length === 1 ? `It contains a program: ${programs[0]!.path}` : `It contains ${programs.length} programs or scripts.`);
  if (!files.length) { ctx.root.append(note('This archive is empty')); return; }

  // Build folders from paths. Many archives never list their folders.
  interface Dir { name: string; dirs: Map<string, Dir>; files: { name: string; e: Entry }[]; size: number; count: number }
  const mk = (name: string): Dir => ({ name, dirs: new Map(), files: [], size: 0, count: 0 });
  const root = mk('');
  for (const e of files) {
    const parts = e.path.split(/[/\\]/).filter((p) => p && p !== '.');
    const leaf = parts.pop() ?? e.path;
    let d = root;
    d.size += e.size; d.count++;
    for (const p of parts.slice(0, 100)) {
      let n = d.dirs.get(p);
      if (!n) d.dirs.set(p, (n = mk(p)));
      d = n;
      d.size += e.size; d.count++;
    }
    d.files.push({ name: leaf, e });
  }

  const body = h('tbody');
  const crumbs = h('nav', { class: 'crumbs', 'aria-label': 'Folder' });
  const find = h('input', { class: 'field push', type: 'search', placeholder: 'Find a file', 'aria-label': 'Find a file' });
  const status = h('span', { class: 'dim', role: 'status' });
  let path: Dir[] = [root];
  // Skip folders that only wrap one other folder.
  while (path.at(-1)!.files.length === 0 && path.at(-1)!.dirs.size === 1) path.push([...path.at(-1)!.dirs.values()][0]!);

  const open = async (e: Entry, name: string) => {
    status.textContent = `Unpacking ${name}`;
    try {
      const b = await e.read();
      if (ctx.signal.aborted) return;
      status.textContent = '';
      ctx.openChild(name, new Blob([b as BlobPart]));
    } catch (err) {
      status.textContent = err instanceof Error ? err.message : 'It could not be unpacked.';
    }
  };
  const when = (d?: Date) => (d && !Number.isNaN(+d) && +d > 0 ? d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '');
  const fileRow = (name: string, e: Entry) => h('tr', null,
    h('td', null, h('button', { class: `link mat-${byExt.get(extOf(name))?.mat ?? 'none'}`, onclick: () => void open(e, name) }, name), e.link ? h('span', { class: 'dim' }, ` links to ${e.link}`) : null, e.locked ? h('span', { class: 'dim' }, ' locked') : null),
    h('td', { class: 'dim when' }, when(e.date)), h('td', { class: 'r' }, e.link ? '' : size(e.size)));
  const cmp = new Intl.Collator('en', { numeric: true }).compare;
  const draw = () => {
    const q = find.value.trim().toLowerCase();
    if (q) {
      const hits = files.filter((e) => e.path.toLowerCase().includes(q)).slice(0, 1000);
      crumbs.replaceChildren(h('span', null, hits.length ? `${hits.length === 1000 ? 'First 1,000' : hits.length} found` : 'Nothing found'));
      body.replaceChildren(...hits.map((e) => fileRow(e.path, e)));
      return;
    }
    const d = path.at(-1)!;
    crumbs.replaceChildren(...path.flatMap((x, i) => {
      const label = x.name || 'All files';
      const el = i === path.length - 1 ? h('span', { 'aria-current': 'page' }, label) : h('button', { class: 'link', onclick: () => { path = path.slice(0, i + 1); draw(); } }, label);
      return i ? [h('span', { class: 'dim', 'aria-hidden': 'true' }, '/'), el] : [el];
    }));
    const dirs = [...d.dirs.values()].sort((x, y) => cmp(x.name, y.name));
    const list = d.files.sort((x, y) => cmp(x.name, y.name)).slice(0, 5000);
    body.replaceChildren(
      ...dirs.map((x) => h('tr', null, h('td', null, h('button', { class: 'link folder', onclick: () => { path = [...path, x]; draw(); ctx.root.querySelector('.pack')?.scrollTo(0, 0); } }, `${x.name}/`)), h('td', { class: 'dim when' }, `${x.count.toLocaleString('en')} ${x.count === 1 ? 'file' : 'files'}`), h('td', { class: 'r' }, size(x.size)))),
      ...list.map((x) => fileRow(x.name, x.e)));
    if (d.files.length > 5000) body.append(h('tr', null, h('td', { colspan: 3, class: 'dim' }, `${(d.files.length - 5000).toLocaleString('en')} more. Use find to reach them.`)));
  };
  find.oninput = draw;
  draw();
  ctx.root.append(h('div', { class: 'split' }, h('div', { class: 'tools' }, crumbs, status, find),
    h('div', { class: 'pack' }, h('table', { class: 'rows' }, h('thead', null, h('tr', null, h('th', null, 'Name'), h('th', { class: 'when' }, 'Changed'), h('th', { class: 'r' }, 'Size'))), body))));
};

export default render;
