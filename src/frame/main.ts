import '../styles/frame.css';
import { MB, portrait, size, type Material } from '../core/bytes';
import { detect, looksText } from '../core/detect';
import { h } from '../core/dom';
import type { Probe, ToFrame, ToShell } from '../core/protocol';
import type { Ctx, Level, View } from './contract';
import { note } from './kit';
import { bytes as bytesView, VIEWS } from './registry';

// The policy already blocks the network. Peer connections are the one channel
// CSP does not cover everywhere, so remove them before any file is touched.
for (const k of ['RTCPeerConnection', 'webkitRTCPeerConnection', 'RTCDataChannel', 'WebTransport', 'WebSocketStream'])
  try { Object.defineProperty(window, k, { value: undefined, configurable: false, writable: false }); } catch { /* absent */ }

const app = document.getElementById('app')!;
let port: MessagePort | null = null;
const send = (m: ToShell) => port?.postMessage(m);

// The shell is the only window allowed to talk to us, and only once.
window.addEventListener('message', (e) => {
  if (e.source !== parent || port || e.data !== 'seethrough' || !e.ports[0]) return;
  port = e.ports[0];
  port.onmessage = (ev: MessageEvent<ToFrame>) => {
    const m = ev.data;
    if (m.t === 'open') void open(m.file, m.name, m.invert);
    else if (m.t === 'invert') invert(m.on);
    else if (m.t === 'ping') send({ t: 'pong', n: m.n });
    else if (m.t === 'probe') void probe().then((results) => send({ t: 'probed', results }));
  };
  send({ t: 'ready' });
});
parent.postMessage('seethrough-frame', '*');

function invert(on: boolean) {
  document.documentElement.toggleAttribute('data-invert', on);
  window.dispatchEvent(new Event('themechange'));
}

window.addEventListener('dragover', (e) => e.preventDefault());
window.addEventListener('drop', (e) => {
  e.preventDefault();
  const files = [...(e.dataTransfer?.files ?? [])];
  if (files.length) send({ t: 'dropped', files });
});
window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !e.defaultPrevented) send({ t: 'escape' });
});
// Links inside documents must not go anywhere.
const link = (e: MouseEvent) => {
  // The first step of the path is the real target, even inside a shadow root.
  const a = (e.composedPath()[0] as Element).closest?.('a, area');
  const to = a?.getAttribute('href') ?? a?.getAttributeNS('http://www.w3.org/1999/xlink', 'href');
  if (!a || to === null || to === undefined) return;
  e.preventDefault();
  if (to.startsWith('#')) {
    let id = to.slice(1);
    try { id = decodeURIComponent(id); } catch { /* use it as written */ }
    if (id && e.type === 'click') (a.getRootNode() as Document | ShadowRoot).getElementById(id)?.scrollIntoView();
  } else a.setAttribute('title', to);
};
window.addEventListener('click', link, true);
// A middle click is not a "click", and would open a tab.
window.addEventListener('auxclick', link, true);

async function readText(file: Blob, max: number): Promise<string> {
  const b = await readBytes(file, max);
  if (b[0] === 0xff && b[1] === 0xfe) return new TextDecoder('utf-16le').decode(b);
  if (b[0] === 0xfe && b[1] === 0xff) return new TextDecoder('utf-16be').decode(b);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(b);
  } catch {
    return new TextDecoder('windows-1252').decode(b);
  }
}
async function readBytes(file: Blob, max: number) {
  if (file.size > max) throw new Error(`This view handles files up to ${size(max)}. This one is ${size(file.size)}.`);
  return new Uint8Array(await file.arrayBuffer());
}

async function open(file: Blob, name: string, inverted: boolean) {
  invert(inverted);
  const [head, tail] = await Promise.all([
    file.slice(0, 128 * 1024).arrayBuffer(),
    file.size > 128 * 1024 ? file.slice(-64 * 1024).arrayBuffer() : new ArrayBuffer(0),
  ]);
  const found = detect(name, new Uint8Array(head), new Uint8Array(tail));
  const first = new Uint8Array(head);
  // Some formats come in a zip and a plain variety, or as text and as binary.
  const fits = (v: View, i: number) => i === 0 || (v.id === 'contents' ? first[0] === 0x50 && first[1] === 0x4b : v.id === 'source' ? looksText(first.subarray(0, 65536)) : true);
  const views: View[] = [...(VIEWS[found.format.id] ?? []).filter(fits), ...(file.size ? [bytesView] : [])];

  // ---- details panel
  const findings = new Map<string, Level>();
  const facts = new Map<string, string>();
  const list = h('ul');
  const dl = h('dl');
  const findHead = h('h2', null, 'Worth knowing');
  const panel = h('aside', { class: 'panel', id: 'panel', 'aria-label': 'Details' }, findHead, list, h('h2', null, 'Details'), dl);
  const count = h('span', { class: 'count' });
  const toggle = h('button', { 'aria-controls': 'panel', onclick: () => setPanel(!!panel.hidden) }, 'Details', count);
  const setPanel = (on: boolean) => {
    panel.hidden = !on;
    toggle.setAttribute('aria-expanded', String(on));
  };
  const paint = () => {
    const order: Level[] = ['danger', 'warn', 'info'];
    const sorted = [...findings].sort((a, b) => order.indexOf(a[1]) - order.indexOf(b[1]));
    list.replaceChildren(...sorted.map(([t, l]) => h('li', { class: l }, t)));
    findHead.hidden = list.hidden = !sorted.length;
    count.hidden = !sorted.length;
    count.textContent = String(sorted.length);
    count.className = `count ${sorted[0]?.[1] ?? ''}`;
    dl.replaceChildren(...[...facts].map(([k, v]) => h('div', null, h('dt', null, k), h('dd', null, v))));
  };
  const finding = (level: Level, text: string) => {
    if (findings.size > 60 || findings.has(text)) return;
    findings.set(text.slice(0, 600), level);
    paint();
  };
  const addFacts = (rows: [string, string | number][]) => {
    for (const [k, v] of rows) if (v !== '' && v !== undefined && v !== null) facts.set(k, String(v).slice(0, 2000));
    paint();
  };

  addFacts([['Type', found.format.name], ['Size', file.size < 1024 ? size(file.size) : `${size(file.size)} (${file.size.toLocaleString('en')} bytes)`]]);
  if (found.mismatch) finding('danger', `The name ends in .${found.ext}, but the contents are ${found.mismatch}.`);
  if (/[\u202a-\u202e\u2066-\u2069]/.test(name)) finding('danger', 'The file name contains hidden characters that reverse part of the text. This is a common way to disguise a program.');
  if (/\.(pdf|docx?|xlsx?|jpe?g|png|txt|mp4)\s*\.(exe|scr|js|vbs|bat|cmd|com|lnk|hta|ps1|jar)$/i.test(name)) finding('danger', 'The name has two endings. The last one makes it a program.');
  if (crypto.subtle === undefined ? false : file.size <= 256 * MB && file.size > 0)
    void file.arrayBuffer().then((b) => crypto.subtle.digest('SHA-256', b)).then((d) =>
      addFacts([['SHA-256', [...new Uint8Array(d)].map((x) => x.toString(16).padStart(2, '0')).join('')]]), () => {});

  // ---- frame around the view
  const stage = h('main', { class: 'stage', tabindex: -1 });
  const tabs = h('div', { class: 'tabs', role: 'tablist' });
  const mark = h('i', { hidden: true });
  const map = h('canvas');
  const strip = h('button', { class: 'strip', 'aria-label': 'Scan of the file. Press to see the bytes at a point.', title: 'Scan of the file' }, map, mark);
  app.replaceChildren(h('div', { class: 'bar' }, tabs, toggle), strip, stage, panel);
  setPanel(innerWidth > 1100);

  let stop: AbortController | null = null;
  let current = '';
  const show = async (view: View) => {
    stop?.abort();
    stop = new AbortController();
    const { signal } = stop;
    current = view.id;
    mark.hidden = view.id !== 'bytes';
    for (const b of tabs.children) b.setAttribute('aria-selected', String((b as HTMLElement).dataset.id === view.id));
    const root = h('div');
    root.style.cssText = 'min-height:100%;height:100%';
    stage.scrollTo(0, 0);
    const wait = setTimeout(() => stage.append(note('Reading the file')), 300);
    stage.replaceChildren(root);
    const ctx: Ctx = {
      file, name, ext: found.ext, format: found.format, root, signal, finding,
      facts: addFacts,
      bytes: (max = 512 * MB) => readBytes(file, max),
      text: (max = 128 * MB) => readText(file, max),
      openChild: (n, f) => send({ t: 'child', name: n, file: f }),
    };
    try {
      const { default: render } = await view.load();
      if (signal.aborted) return;
      await render(ctx);
    } catch (err) {
      if (signal.aborted) return;
      const why = err instanceof Error && err.message ? err.message : String(err);
      root.replaceChildren(note(`This ${found.format.name === 'PDF' ? 'PDF' : 'file'} could not be shown here`, why.slice(0, 300),
        h('div', null, h('button', { class: 'btn', onclick: () => void show(bytesView) }, 'Show its bytes'))));
      root.dataset.failed = 'true';
    } finally {
      clearTimeout(wait);
      if (!signal.aborted) stage.querySelectorAll(':scope > .note').forEach((n) => n.remove());
    }
  };
  tabs.append(...views.map((v) => h('button', { role: 'tab', 'data-id': v.id, onclick: () => void show(v) }, v.label)));
  tabs.hidden = views.length === 0;

  // ---- the scan strip
  let cells: { kind: Material; density: number }[] = [];
  const drawMap = () => {
    const css = getComputedStyle(document.documentElement);
    const tone = { empty: css.getPropertyValue('--empty'), text: css.getPropertyValue('--orange'), mixed: css.getPropertyValue('--green'), dense: css.getPropertyValue('--blue') };
    const cols = 8;
    map.width = cols;
    map.height = Math.max(1, Math.ceil(cells.length / cols));
    const g = map.getContext('2d')!;
    cells.forEach((c, i) => {
      g.globalAlpha = c.kind === 'empty' ? 1 : 0.35 + 0.65 * c.density;
      g.fillStyle = tone[c.kind];
      g.fillRect(i % cols, Math.floor(i / cols), 1, 1);
    });
  };
  void portrait(file, 8 * 256).then((c) => { cells = c; drawMap(); });
  window.addEventListener('themechange', drawMap);
  strip.addEventListener('click', async (e) => {
    const r = strip.getBoundingClientRect();
    const at = e.detail === 0 ? 0 : (e.clientY - r.top) / r.height;
    if (current !== 'bytes') await show(bytesView);
    window.dispatchEvent(new CustomEvent('seek', { detail: at }));
  });
  window.addEventListener('sought', (e) => { mark.style.top = `${(e as CustomEvent<number>).detail * 100}%`; });

  if (views[0]) await show(views[0]);
  else stage.replaceChildren(note('This file is empty', 'It has a name and nothing else.'));
  send({ t: 'shown', format: found.format.name });
}

/** Tries to break out of this frame, for the check on the home page. */
async function probe(): Promise<Probe[]> {
  const out: Probe[] = [];
  const run = async (id: string, attack: () => unknown) => {
    try {
      const got = await attack();
      out.push({ id, blocked: false, detail: String(got) });
    } catch (e) {
      out.push({ id, blocked: true, detail: e instanceof Error ? `${e.name}: ${e.message}` : String(e) });
    }
  };
  const loads = (el: HTMLElement & { src: string }, src: string) => new Promise((ok, no) => {
    el.onload = () => ok('loaded');
    el.onerror = () => no(new Error('The browser refused to load it'));
    el.src = src;
    document.body.append(el);
    setTimeout(() => no(new Error('Nothing came back')), 3000);
  }).finally(() => el.remove());

  await run('network', () => fetch('https://example.com/', { mode: 'no-cors' }).then(() => 'request sent'));
  await run('home', () => fetch(new URL('/samples/tape.mid', location.href)).then(() => 'request sent'));
  await run('image', () => loads(new Image(), `https://example.com/pixel.png?stolen=${Date.now()}`));
  await run('socket', () => { const s = new WebSocket('wss://example.com/'); return new Promise((ok, no) => { s.onopen = () => ok('connected'); s.onerror = () => no(new Error('The connection was refused')); }); });
  await run('page', () => parent.document.title);
  await run('storage', () => localStorage.length);
  await run('cookies', () => document.cookie || 'readable');
  await run('eval', () => new Function('return "ran"')());
  await run('inline', () => {
    const s = document.createElement('script');
    s.textContent = 'window.__ran = 1';
    document.head.append(s);
    s.remove();
    if ((window as unknown as { __ran?: number }).__ran) return 'ran';
    throw new Error('The script did not run');
  });
  await run('popup', () => { if (window.open('https://example.com/')) return 'opened'; throw new Error('No window opened'); });
  await run('top', () => { top!.location.href = 'https://example.com/'; return 'page left'; });
  return out;
}
