import { portrait, size, type Material } from '../core/bytes';
import { h } from '../core/dom';
import { plainName } from './files';
import { sealed, type Sealed } from './sealed';

interface Item { name: string; file: Blob; frame: Sealed; seen: number; timer: number; spot: string | null }
export interface Source { name: string; file: Blob }

const MAX_DEPTH = 16;

// Moves to one exact history entry. A file can add entries of its own by moving
// about inside its frame, so counting steps back would land in the wrong place.
interface Nav { currentEntry: { key: string } | null; traverseTo(key: string): { committed: Promise<unknown>; finished: Promise<unknown> } }
const nav = (window as unknown as { navigation?: Nav }).navigation;
const go = (n: Nav, key: string) => { const r = n.traverseTo(key); r.committed.catch(() => {}); return r.finished; };
const here = () => nav?.currentEntry?.key ?? null;

export function viewer(host: HTMLElement, home: HTMLElement, onOpen: (open: boolean) => void) {
  let trail: Item[] = [];
  let queue: Source[] = [];
  let at = 0;
  let back: Element | null = null;
  let lastChild = 0, lastDrop = 0;
  let start: string | null = null;
  let moving: Promise<unknown> | null = null;

  const names = h('nav', { class: 'trail', 'aria-label': 'Open file' });
  const turns = h('div', { class: 'turns' });
  const copy = h('button', { class: 'plain', onclick: save }, 'Save a copy');
  const close = h('button', { class: 'plain', onclick: () => shutTo(0) }, 'Close');
  // The page goes full screen, never the frame, so a file cannot cover the bar above it.
  const full = h('button', { class: 'plain full', hidden: !document.fullscreenEnabled, onclick: () => void (document.fullscreenElement ? document.exitFullscreen() : host.requestFullscreen()).catch(() => {}) }, 'Full screen');
  document.addEventListener('fullscreenchange', () => { full.textContent = document.fullscreenElement ? 'Exit full screen' : 'Full screen'; });
  const slow = h('div', { class: 'slow', role: 'status', hidden: true }, h('span', null, 'This file is taking a while.'), h('button', { class: 'plain', onclick: () => shutTo(0) }, 'Stop'));
  const stage = h('div', { class: 'frames' });
  host.append(h('header', { class: 'top' }, names, turns, full, copy, close), stage, slow);

  const inverted = () => document.documentElement.hasAttribute('data-invert');
  window.addEventListener('themechange', () => trail.forEach((i) => i.frame.send({ t: 'invert', on: inverted() })));

  function paint() {
    const top = trail.at(-1);
    names.replaceChildren(...trail.flatMap((it, i) => {
      const last = i === trail.length - 1;
      const el = last ? h('span', { 'aria-current': 'page', title: it.name }, it.name) : h('button', { class: 'plain', title: it.name, onclick: () => shutTo(i + 1) }, it.name);
      return i ? [h('i', { 'aria-hidden': 'true' }, '/'), el] : [el];
    }));
    turns.hidden = queue.length < 2 || trail.length > 1;
    turns.replaceChildren(
      h('button', { class: 'plain', disabled: at === 0, onclick: () => step(-1) }, 'Previous'),
      h('span', null, `${at + 1} of ${queue.length}`),
      h('button', { class: 'plain', disabled: at === queue.length - 1, onclick: () => step(1) }, 'Next'));
    trail.forEach((it, i) => { it.frame.el.hidden = i !== trail.length - 1; });
    document.title = top ? `${top.name} in Seethrough` : "Seethrough: see what's inside any file";
    slow.hidden = true;
  }

  function add(src: Source) {
    const name = plainName(src.name);
    const scan = sweep(src.file, name);
    const item: Item = {
      name, file: src.file, seen: performance.now(), timer: 0, spot: null,
      frame: sealed(`Contents of ${name}`, (m) => {
        item.seen = performance.now();
        if (!trail.includes(item)) return;
        const top = item === trail.at(-1);
        if (m.t === 'ready') item.frame.send({ t: 'open', file: src.file, name: src.name, invert: inverted() });
        else if (m.t === 'shown') { void scan.finish(); item.frame.el.classList.add('ready'); if (top) item.frame.el.focus(); }
        else if (m.t === 'escape' && top) shutTo(trail.length - 1);
        else if (m.t === 'dropped' && top) {
          if (performance.now() - lastDrop < 1000) return;
          lastDrop = performance.now();
          open(m.files.map((f) => ({ name: f.name, file: f })));
        }
        else if (m.t === 'child' && top) {
          // A frame can only ask for one new frame at a time, and only so deep.
          const now = performance.now();
          if (trail.length >= MAX_DEPTH || now - lastChild < 400) return;
          lastChild = now;
          history.pushState({ n: trail.length + 1 }, '');
          add({ name: m.name, file: m.file });
        }
      }, (why) => { clearInterval(item.timer); scan.fail(why); if (trail.includes(item)) stage.append(scan.el); }),
    };
    let n = 0;
    item.timer = window.setInterval(() => {
      item.frame.send({ t: 'ping', n: n++ });
      if (item === trail.at(-1)) slow.hidden = performance.now() - item.seen < 9000;
    }, 2500);
    item.spot = here();
    stage.append(item.frame.el, scan.el);
    trail.push(item);
    paint();
  }
  function drop(it: Item) { clearInterval(it.timer); it.frame.close(); }
  function trim(n: number) { while (trail.length > n) drop(trail.pop()!); stage.querySelectorAll('.sweep').forEach((e) => e.remove()); }

  function open(files: Source[], which = 0) {
    if (!files.length) return;
    if (moving) { void moving.then(() => open(files, which)); return; }
    queue = files; at = which;
    if (!trail.length) { back = document.activeElement; start = here(); history.pushState({ n: 1 }, ''); } else history.replaceState({ n: 1 }, '');
    trim(0);
    host.hidden = false;
    home.inert = true;
    document.documentElement.classList.add('viewing');
    onOpen(true);
    add(files[which]!);
  }
  function step(d: number) { if (queue[at + d]) open(queue, at + d); }

  /** Leaves `n` files open. The frames go at once, and history is put right after. */
  function shutTo(n: number) {
    if (n >= trail.length) return;
    const gone = trail.length - n;
    const spot = n ? trail[n - 1]!.spot : start;
    trim(n);
    settle();
    const done = nav && spot ? go(nav, spot) : new Promise((ok) => { window.addEventListener('popstate', ok, { once: true }); history.go(-gone); });
    const mine: Promise<unknown> = Promise.race([done, new Promise((ok) => setTimeout(ok, 600))]).catch(() => {}).then(() => { if (moving === mine) moving = null; });
    moving = mine;
  }
  function settle() {
    paint();
    const top = trail.at(-1);
    if (top) { top.frame.el.focus(); return; }
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
    if (host.hidden) return;
    host.hidden = true;
    home.inert = false;
    // The second half of a double click on Close must not land on what is under it.
    home.style.pointerEvents = 'none';
    setTimeout(() => { home.style.pointerEvents = ''; }, 400);
    document.documentElement.classList.remove('viewing');
    onOpen(false);
    if (back instanceof HTMLElement) back.focus({ preventScroll: true });
  }
  function save() {
    const it = trail.at(-1);
    if (!it) return;
    // Always a plain download, never something the browser would open.
    const url = URL.createObjectURL(new Blob([it.file], { type: 'application/octet-stream' }));
    h('a', { href: url, download: it.name }).click();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  }
  window.addEventListener('popstate', (e) => {
    // While Close is tidying up, what is open has already been decided.
    if (moving) return;
    trim(Math.min(trail.length, Number((e.state as { n?: number } | null)?.n) || 0));
    settle();
  });
  // The page was reloaded while a file was open. The file is gone, so start clean.
  if (history.state?.n) history.replaceState(null, '');
  window.addEventListener('keydown', (e) => { if (e.key === 'Escape' && trail.length && !document.fullscreenElement) shutTo(trail.length - 1); });
  return { open, get busy() { return trail.length > 0; } };
}

/** Passes the file through the scanner while its viewer gets ready. */
function sweep(file: Blob, name: string) {
  const c = h('canvas', { 'aria-hidden': 'true' });
  const say = h('p', { role: 'status' }, `Scanning ${name}, ${size(file.size)}`);
  const el = h('div', { class: 'sweep' }, c, say);
  const cols = innerWidth < 700 ? 40 : 96, rows = 28;
  const g = c.getContext('2d')!;
  const s = 12;
  c.width = cols * s; c.height = rows * s;
  const css = getComputedStyle(document.documentElement);
  const tone: Record<Material, string> = { empty: css.getPropertyValue('--empty'), text: css.getPropertyValue('--orange'), mixed: css.getPropertyValue('--green'), dense: css.getPropertyValue('--blue') };
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const start = performance.now(), long = calm ? 0 : 650;
  let over = false, failed = false;
  void portrait(file, cols * rows).then((cells) => {
    let x = 0;
    const per = Math.ceil(cells.length / cols);
    const tick = () => {
      const to = calm ? cols : Math.min(cols, Math.ceil(((performance.now() - start) / long) * cols));
      for (; x < to; x++) for (let y = 0; y < per; y++) {
        const k = cells[x * per + y];
        if (!k) continue;
        g.globalAlpha = k.kind === 'empty' ? 1 : 0.3 + 0.7 * k.density;
        g.fillStyle = tone[k.kind];
        g.fillRect(x * s, Math.floor((rows - per) / 2 + y) * s, s, s);
      }
      if (x < cols && !over) requestAnimationFrame(tick);
    };
    tick();
  }, () => {});
  return {
    el,
    finish: async () => {
      await new Promise((r) => setTimeout(r, Math.max(0, long - (performance.now() - start))));
      over = true;
      el.classList.add('done');
      setTimeout(() => { if (!failed) el.remove(); }, 260);
    },
    fail: (why: string) => { failed = over = true; el.classList.remove('done'); say.textContent = why; },
  };
}
