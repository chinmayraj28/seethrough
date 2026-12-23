import '../styles/shell.css';
import { h } from '../core/dom';
import { FORMATS } from '../core/formats';
import type { Probe } from '../core/protocol';
import { belt } from './belt';
import { fromDrop, fromPaste } from './files';
import { sealed } from './sealed';
import { viewer } from './viewer';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const root = document.documentElement;
const problem = $('problem');

// ---- colours
const invert = $<HTMLButtonElement>('invert');
function setInvert(on: boolean, keep = false) {
  root.toggleAttribute('data-invert', on);
  invert.setAttribute('aria-pressed', String(on));
  document.querySelector('meta[name=theme-color]')!.setAttribute('content', on ? '#060c10' : '#f1f5f4');
  if (keep) try { localStorage.setItem('invert', on ? '1' : '0'); } catch { /* private window */ }
  window.dispatchEvent(new Event('themechange'));
}
let saved: string | null = null;
try { saved = localStorage.getItem('invert'); } catch { /* private window */ }
setInvert(saved ? saved === '1' : matchMedia('(prefers-color-scheme: dark)').matches);
invert.onclick = () => setInvert(!root.hasAttribute('data-invert'), true);

// ---- opening files
const line = belt($('belt'), (file) => void sample(file));
const view = viewer($('view'), $('home'), (open) => line.run(!open));
const openAll = (files: File[]) => {
  problem.textContent = '';
  view.open(files.map((f) => ({ name: f.name, file: f })));
};
async function sample(name: string) {
  problem.textContent = '';
  try {
    const r = await fetch(`/samples/${name}`);
    if (!r.ok) throw new Error();
    view.open([{ name, file: await r.blob() }]);
  } catch {
    problem.textContent = `${name} could not be loaded. Check your connection and try again.`;
  }
}

const pick = $<HTMLInputElement>('pick');
pick.onchange = () => { const files = [...(pick.files ?? [])]; pick.value = ''; openAll(files); };
window.addEventListener('paste', (e) => {
  if ((e.target as Element).matches?.('input')) return;
  const files = e.clipboardData ? fromPaste(e.clipboardData) : [];
  if (files.length) { e.preventDefault(); openAll(files); }
});

const drop = $('drop');
let over = 0;
const holds = (e: DragEvent) => e.dataTransfer?.types.includes('Files');
window.addEventListener('dragenter', (e) => { if (holds(e)) { e.preventDefault(); over++; drop.hidden = false; } });
window.addEventListener('dragleave', (e) => { if (holds(e) && --over <= 0) { over = 0; drop.hidden = true; } });
window.addEventListener('dragover', (e) => { if (holds(e)) { e.preventDefault(); e.dataTransfer!.dropEffect = 'copy'; } });
window.addEventListener('drop', (e) => {
  if (!e.dataTransfer || !holds(e)) return;
  e.preventDefault();
  over = 0;
  drop.hidden = true;
  void fromDrop(e.dataTransfer).then((files) => {
    if (files.length) openAll(files);
    else problem.textContent = 'That folder has no files in it.';
  });
});

// Installed as an app, the system can hand files over directly.
(window as unknown as { launchQueue?: { setConsumer(f: (p: { files?: { getFile(): Promise<File> }[] }) => void): void } }).launchQueue
  ?.setConsumer((p) => { if (p.files?.length) void Promise.all(p.files.map((f) => f.getFile())).then(openAll); });

// ---- the list of file types
const kinds = FORMATS.filter((f) => !f.hide).flatMap((f) => f.exts.map((e) => ({ e, name: f.name, mat: f.mat })));
const seen = new Map(kinds.map((k) => [k.e, k]));
const list = [...seen.values()].sort((a, b) => a.e.localeCompare(b.e, 'en', { numeric: true }));
$('count').textContent = String(list.length);
const find = $<HTMLInputElement>('find'), found = $('found');
const items = list.map((k) => h('li', { class: k.mat, 'data-e': k.e }, k.e));
$('wall').append(...items);
const tell = (e: string) => { const k = seen.get(e); found.textContent = k ? `Yes. ${k.name}.` : ''; };
function search() {
  const q = find.value.trim().toLowerCase().replace(/^.*\./, '');
  let hits = 0;
  for (const li of items) { const e = li.dataset.e!; const on = !q || e.startsWith(q); if (on) hits++; li.classList.toggle('off', !on); li.classList.toggle('hit', e === q); }
  if (!q) found.textContent = '';
  else if (seen.has(q)) tell(q);
  else found.textContent = hits ? '' : `Not by name. A .${q} file is recognised by its contents, or shown as bytes.`;
}
find.oninput = search;
$('wall').addEventListener('click', (e) => { const x = (e.target as HTMLElement).dataset.e; if (x) { find.value = x; search(); } });

// ---- the break-in test
const tries: Record<string, string> = {
  network: 'Send your file to another website',
  home: 'Send it to this website',
  image: 'Hide it in the address of an image',
  socket: 'Open a live connection',
  page: 'Read the page around it',
  storage: 'Use saved site data',
  cookies: 'Read cookies',
  eval: 'Run text as code',
  inline: 'Add a script to itself',
  popup: 'Open a new window',
  top: 'Send this tab somewhere else',
};
const attack = $<HTMLButtonElement>('attack'), attacks = $('attacks');
const row = (id: string, r?: Probe) => h('li', { class: r ? (r.blocked ? 'held' : 'broke') : null }, h('span', null, tries[id] ?? id), h('b', { title: r?.detail }, r ? (r.blocked ? 'Blocked' : 'Got through') : 'Not tried'));
attacks.append(...Object.keys(tries).map((id) => row(id)));
attack.onclick = () => {
  attack.disabled = true;
  attack.textContent = 'Attacking';
  const done = (label: string) => { attack.disabled = false; attack.textContent = label; clearTimeout(limit); frame.close(); };
  const frame = sealed('Break-in test', (m) => {
    if (m.t === 'ready') frame.send({ t: 'probe' });
    else if (m.t === 'probed') {
      m.results.forEach((r, i) => setTimeout(() => {
        attacks.children[Object.keys(tries).indexOf(r.id)]?.replaceWith(row(r.id, r));
        if (i === m.results.length - 1) done('Attack it again');
      }, i * 70));
    }
  }, () => done('Try to break out'));
  const limit = setTimeout(() => done('It timed out. Try again'), 40_000);
  frame.el.className = 'ghost';
  frame.el.tabIndex = -1;
  document.body.append(frame.el);
};
