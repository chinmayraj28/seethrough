import { h, svg } from '../../core/dom';
import { size } from '../../core/bytes';
import { hexdump, num, pause } from './data-bin';
import { model as generic, toText, type Kids, type Model } from './data-values';
import { copyButton, sniffExt } from './data-ui';
import './data-ui.css';

const ROW = 24;
const GROUP = 1000;

interface Row {
  key: string | null;
  value: unknown;
  /** Path of this row. Groups carry their parent's path. */
  path: string;
  depth: number;
  kids: Kids | null;
  /** Set on "0 to 999" rows that split long lists. */
  range?: [number, number];
  open: boolean;
}

export interface TreeOptions {
  root: unknown;
  rootPath?: string;
  rootLabel?: string | null;
  model?: Model;
  /** Levels opened at the start. */
  depth?: number;
  signal?: AbortSignal;
  openChild?: (name: string, file: Blob) => void;
  /** Extra controls for the toolbar. */
  tools?: Node[];
}

/** A tree that creates rows only when a branch opens and draws only the rows on screen. */
export function tree(o: TreeOptions): HTMLElement {
  const m = o.model ?? generic;
  const rows: Row[] = [];
  let sel = 0;

  const make = (key: string | null, value: unknown, path: string, depth: number): Row => ({ key, value, path, depth, kids: m.kids(value), open: false });
  const under = (r: Row): Row[] => {
    const k = r.kids!;
    const [a, z] = r.range ?? [0, k.n];
    const out: Row[] = [];
    if (z - a > GROUP * 2) {
      const step = z - a > GROUP * GROUP ? GROUP * GROUP : GROUP;
      for (let i = a; i < z; i += step) out.push({ key: null, value: r.value, path: r.path, depth: r.depth + 1, kids: k, range: [i, Math.min(z, i + step)], open: false });
      return out;
    }
    for (let i = a; i < z; i++) { const c = k.at(i); out.push(make(c.key, c.value, r.path + c.seg, r.depth + 1)); }
    return out;
  };
  const open = (i: number) => {
    const r = rows[i]!;
    if (r.open || !r.kids) return;
    r.open = true;
    const more = under(r);
    rows.splice(i + 1, 0, ...more);
    if (sel > i) sel += more.length;
  };
  const shut = (i: number) => {
    const r = rows[i]!;
    if (!r.open) return;
    r.open = false;
    let n = 0;
    while (i + 1 + n < rows.length && rows[i + 1 + n]!.depth > r.depth) n++;
    rows.splice(i + 1, n);
    if (sel > i) sel = sel <= i + n ? i : sel - n;
  };
  const parentOf = (i: number) => { let j = i - 1; while (j >= 0 && rows[j]!.depth >= rows[i]!.depth) j--; return j; };
  /** Opens levels breadth first, within a budget, so a large file still starts quickly. */
  const openTo = (depth: number, max: number) => {
    for (let i = 0; i < rows.length && rows.length < max; i++) {
      const r = rows[i]!;
      if (r.depth < depth && r.kids && rows.length + Math.min(r.kids.n, GROUP * 2) < max) open(i);
    }
  };
  rows.push(make(o.rootLabel ?? null, o.root, o.rootPath ?? '$', 0));
  open(0);
  openTo(o.depth ?? 2, 160);

  // ---- page
  const pad = h('div', { class: 'tv-pad' });
  const box = h('div', { class: 'tv-box', tabindex: 0, role: 'tree', 'aria-label': 'Contents' }, pad);
  const find = h('input', { class: 'field', type: 'search', placeholder: 'Find', 'aria-label': 'Find a name or value' });
  const where = h('span', { class: 'dim', 'aria-live': 'polite' });
  const foot = h('div', { class: 'tv-foot' });
  const arrow = () => svg('svg', { viewBox: '0 0 8 8' }, svg('path', { d: 'M1.5 0 L7 4 L1.5 8 Z' }));

  const draw = () => {
    const vh = box.clientHeight || 600;
    const full = rows.length * ROW, tall = Math.min(full, 15_000_000);
    const real = full > tall ? (box.scrollTop / Math.max(1, tall - vh)) * (full - vh) : box.scrollTop;
    const a = Math.max(0, Math.floor(real / ROW) - 6);
    const z = Math.min(rows.length, a + Math.ceil(vh / ROW) + 14);
    const block = h('div', { class: 'tv-block' });
    for (let i = a; i < z; i++) {
      const r = rows[i]!;
      const el = h('div', { class: `tv-row${i === sel ? ' on' : ''}${r.open ? ' open' : ''}`, id: `tv${i}`, role: 'treeitem', 'aria-level': r.depth + 1, 'aria-expanded': r.kids ? String(r.open) : undefined, 'aria-selected': String(i === sel), 'data-i': i });
      el.style.paddingLeft = `${8 + Math.min(r.depth, 60) * 18}px`;
      el.append(h('i', null, r.kids && arrow()));
      if (r.range) el.append(h('span', { class: 'dim' }, `${num(r.range[0])} to ${num(r.range[1] - 1)}`));
      else {
        const d = m.describe(r.value);
        if (r.key !== null) el.append(h('span', { class: 'k' }, r.key.length > 200 ? `${r.key.slice(0, 200)}…` : r.key));
        if (d.text) el.append(r.key !== null && h('span', { class: 'c' }, ': ') || '', h('span', { class: d.cls }, d.text));
        if (d.type && !(r.open && r.kids)) el.append(h('span', { class: 'ty' }, d.type));
      }
      block.append(el);
    }
    block.style.transform = `translateY(${box.scrollTop + a * ROW - real}px)`;
    pad.style.height = `${tall}px`;
    pad.replaceChildren(block);
    box.setAttribute('aria-activedescendant', `tv${sel}`);
  };
  const reveal = (centre = false) => {
    const vh = box.clientHeight || 600, full = rows.length * ROW, tall = Math.min(full, 15_000_000);
    const k = full > tall ? (tall - vh) / (full - vh) : 1;
    const y = sel * ROW, top = box.scrollTop / k;
    if (centre && (y < top || y > top + vh - ROW)) box.scrollTop = (y - vh / 2) * k;
    else if (y < top) box.scrollTop = y * k;
    else if (y > top + vh - ROW) box.scrollTop = (y - vh + ROW) * k;
  };
  const describe = () => {
    const r = rows[sel]!;
    const d = m.describe(r.value);
    const path = h('input', { class: 'field mono', readonly: true, value: r.path, 'aria-label': 'Path of the selected item' });
    path.onfocus = () => path.select();
    const line = h('div', { class: 'tv-path' }, path, copyButton('Copy path', () => r.path),
      copyButton('Copy value', () => (d.bytes ? hexdump(d.bytes, 0, 1 << 20) : typeof r.value === 'string' ? r.value : (toText(r.value, m) ?? 'This part is too large to copy.'))));
    const long = !r.range && d.full !== undefined && (d.full.length > 90 || /[\n\r]/.test(d.full));
    foot.replaceChildren(line);
    if (d.bytes?.length && o.openChild) {
      const b = d.bytes;
      line.append(h('button', { class: 'btn', onclick: () => o.openChild!(`${(r.key ?? 'data').replace(/[^\w.-]+/g, '_').slice(0, 60)}.${sniffExt(b)}`, new Blob([b as BlobPart])) }, 'Open as a file'));
    }
    if (d.bytes?.length) foot.append(h('pre', { class: 'tv-full', style: 'white-space:pre' }, hexdump(d.bytes, 0, 4096)));
    else if (long) foot.append(h('pre', { class: 'tv-full', tabindex: 0 }, d.full!.length > 100_000 ? `${d.full!.slice(0, 100_000)}… ${size(d.full!.length - 100_000)} more` : d.full!));
  };
  const pick = (i: number, centre = false) => {
    sel = Math.min(rows.length - 1, Math.max(0, i));
    describe();
    reveal(centre);
    draw();
  };
  box.addEventListener('click', (e) => {
    const row = (e.target as Element).closest<HTMLElement>('.tv-row');
    if (!row) return;
    const i = +row.dataset.i!;
    if (rows[i]!.kids && ((e.target as Element).closest('i') || sel === i || rows[i]!.range)) { if (rows[i]!.open) shut(i); else open(i); }
    pick(i);
  });
  box.addEventListener('keydown', (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const r = rows[sel]!;
    const page = Math.max(1, Math.floor(box.clientHeight / ROW) - 1);
    const act: Record<string, () => void> = {
      ArrowDown: () => pick(sel + 1), ArrowUp: () => pick(sel - 1), PageDown: () => pick(sel + page), PageUp: () => pick(sel - page), Home: () => pick(0), End: () => pick(rows.length - 1),
      ArrowRight: () => { if (r.kids && !r.open) { open(sel); pick(sel); } else pick(sel + 1); },
      ArrowLeft: () => { if (r.open) { shut(sel); pick(sel); } else pick(Math.max(0, parentOf(sel))); },
      Enter: () => { if (r.open) shut(sel); else open(sel); pick(sel); },
    };
    if (!act[e.key]) return;
    e.preventDefault();
    act[e.key]!();
  });

  // ---- find: walks every value, a slice at a time, and remembers where matches are
  let hits: number[][] = [];
  let hit = -1;
  let turn = 0;
  const go = (n: number) => {
    if (!hits.length) return;
    hit = (n + hits.length) % hits.length;
    let i = 0;
    for (const step of hits[hit]!) {
      open(i);
      while (rows[i + 1]?.range) {
        let j = i + 1;
        while (!(rows[j]!.range && step >= rows[j]!.range![0] && step < rows[j]!.range![1])) {
          const d = rows[j]!.depth;
          do j++; while (rows[j]!.depth > d);
        }
        i = j;
        open(i);
      }
      const base = rows[i]!.range?.[0] ?? 0, depth = rows[i]!.depth + 1;
      let left = step - base, j = i + 1;
      while (left > 0) { j++; if (rows[j]!.depth === depth) left--; }
      i = j;
    }
    where.textContent = `${num(hit + 1)} of ${num(hits.length)}${hits.length >= 10000 ? ' or more' : ''}`;
    pick(i, true);
  };
  const search = async (q: string) => {
    const mine = ++turn;
    hits = [];
    hit = -1;
    where.textContent = '';
    if (!q) { draw(); return; }
    q = q.toLowerCase();
    const stack: { k: Kids; i: number }[] = [];
    const root = m.kids(o.root);
    if (root) stack.push({ k: root, i: 0 });
    let t = performance.now(), n = 0;
    while (stack.length && hits.length < 10000) {
      const top = stack.at(-1)!;
      if (top.i >= top.k.n) { stack.pop(); if (stack.length) stack.at(-1)!.i++; continue; }
      const c = top.k.at(top.i);
      const ks = m.kids(c.value);
      const on = (c.key !== null && c.key.toLowerCase().includes(q)) || m.words(c.value).toLowerCase().includes(q);
      if (on) hits.push(stack.map((s) => s.i));
      if (hits.length === 1 && hit < 0) { go(0); }
      if (ks && stack.length < 5000) stack.push({ k: ks, i: 0 });
      else top.i++;
      if (++n % 512 === 0 && performance.now() - t > 24) {
        where.textContent = `Looking, ${num(hits.length)} found`;
        await pause();
        if (mine !== turn || o.signal?.aborted) return;
        t = performance.now();
      }
    }
    if (mine !== turn) return;
    where.textContent = hits.length ? `${num(Math.max(0, hit) + 1)} of ${num(hits.length)}${hits.length >= 10000 ? ' or more' : ''}` : 'Not found';
  };
  let timer = 0;
  find.oninput = () => { clearTimeout(timer); timer = window.setTimeout(() => void search(find.value), 180); };
  find.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); go(hit + (e.shiftKey ? -1 : 1)); } };

  const el = h('div', { class: 'tv' },
    h('div', { class: 'tools' }, find, where,
      h('button', { class: 'btn push', onclick: () => { openTo(1e9, 20000); pick(sel); } }, 'Open all'),
      h('button', { class: 'btn', onclick: () => { shut(0); open(0); pick(0); box.scrollTop = 0; } }, 'Close all'), o.tools ?? []),
    box, foot);
  el.addEventListener('keydown', (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key === 'f') { e.preventDefault(); find.focus(); find.select(); }
  });
  let queued = false;
  box.addEventListener('scroll', () => { if (!queued) { queued = true; requestAnimationFrame(() => { queued = false; draw(); }); } }, { passive: true });
  const ro = new ResizeObserver(draw);
  ro.observe(box);
  o.signal?.addEventListener('abort', () => { ro.disconnect(); turn++; });
  describe();
  return el;
}
