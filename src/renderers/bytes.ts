import type { Renderer } from '../frame/contract';
import { hex, material } from '../core/bytes';
import { h } from '../core/dom';
import './bytes.css';

const LINE = 22;
const PAGE = 64 * 1024;

/** Hex and text side by side. Reads only what is on screen, so any size opens at once. */
const render: Renderer = (ctx) => {
  const { file, signal } = ctx;
  let cols = 16;
  let rows = Math.ceil(file.size / cols);
  let sel = -1;
  const pages = new Map<number, Uint8Array>();
  const page = async (n: number) => {
    let p = pages.get(n);
    if (!p) {
      p = new Uint8Array(await file.slice(n * PAGE, (n + 1) * PAGE).arrayBuffer());
      if (pages.size > 64) pages.delete(pages.keys().next().value!);
      pages.set(n, p);
    }
    return p;
  };
  const read = async (from: number, to: number) => {
    to = Math.min(to, file.size);
    const out = new Uint8Array(Math.max(0, to - from));
    for (let n = Math.floor(from / PAGE); n * PAGE < to; n++) {
      const p = await page(n);
      const a = Math.max(from, n * PAGE);
      out.set(p.subarray(a - n * PAGE, Math.min(to, (n + 1) * PAGE) - n * PAGE), a - from);
    }
    return out;
  };

  const pad = h('div', { class: 'hex-pad' });
  const box = h('div', { class: 'hex', tabindex: 0, role: 'region', 'aria-label': 'Bytes' }, pad);
  const goto = h('input', { class: 'field mono', placeholder: '0x1f40', 'aria-label': 'Go to offset', size: 10 });
  const find = h('input', { class: 'field mono', type: 'search', placeholder: 'text or 4d 5a 90', 'aria-label': 'Find text or hex bytes' });
  const info = h('span', { class: 'mono dim', 'aria-live': 'polite' });
  const full = () => rows * LINE;
  const tall = () => Math.min(full(), 15_000_000);
  const real = () => {
    const vh = box.clientHeight || 600;
    return full() > tall() ? (box.scrollTop / Math.max(1, tall() - vh)) * (full() - vh) : box.scrollTop;
  };
  const to = (offset: number, centre = false) => {
    const y = Math.floor(offset / cols) * LINE - (centre ? box.clientHeight / 2 : 0);
    box.scrollTop = full() > tall() ? (y / (full() - box.clientHeight)) * (tall() - box.clientHeight) : y;
  };
  const w = Math.max(6, file.size.toString(16).length);

  let turn = 0;
  const draw = async () => {
    const mine = ++turn;
    const y = real();
    const a = Math.max(0, Math.floor(y / LINE) - 2);
    const z = Math.min(rows, a + Math.ceil((box.clientHeight || 600) / LINE) + 5);
    const b = await read(a * cols, z * cols);
    if (mine !== turn || signal.aborted) return;
    const block = h('div', { class: 'hex-block' });
    for (let r = a; r < z; r++) {
      const at = r * cols;
      const part = b.subarray(at - a * cols, at - a * cols + cols);
      const left = h('span', { class: 'hx' });
      const right = h('span', { class: 'tx' });
      part.forEach((v, i) => {
        const k = v === 0 ? 'z' : v >= 32 && v < 127 ? 't' : v < 128 ? 'm' : 'd';
        const on = at + i === sel ? ' on' : '';
        left.append(h('b', { class: k + on, 'data-o': at + i }, hex(v)));
        right.append(h('b', { class: k + on, 'data-o': at + i }, v >= 32 && v < 127 ? String.fromCharCode(v) : '·'));
      });
      block.append(h('div', { class: 'hr' }, h('i', null, hex(at, w)), left, right));
    }
    block.style.transform = `translateY(${box.scrollTop + a * LINE - y}px)`;
    pad.style.height = `${tall()}px`;
    pad.replaceChildren(block);
    window.dispatchEvent(new CustomEvent('sought', { detail: Math.min(1, (y / LINE) * cols / file.size) }));
  };
  const pick = async (o: number) => {
    sel = o;
    const b = await read(o, o + 8);
    const v = new DataView(b.buffer);
    const bits = [`0x${hex(o, w)}`, `u8 ${b[0]}`];
    if (b.length >= 2) bits.push(`u16 ${v.getUint16(0, true)}`);
    if (b.length >= 4) bits.push(`u32 ${v.getUint32(0, true)}`, `f32 ${Number(v.getFloat32(0, true).toPrecision(6))}`);
    info.textContent = bits.join('   ');
    void draw();
  };
  box.addEventListener('click', (e) => {
    const o = (e.target as HTMLElement).dataset?.o;
    if (o) void pick(+o);
  });
  box.addEventListener('keydown', (e) => {
    const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -cols, ArrowDown: cols }[e.key];
    if (!step || sel < 0) return;
    e.preventDefault();
    const n = Math.min(file.size - 1, Math.max(0, sel + step));
    const y = Math.floor(n / cols) * LINE - real();
    if (y < 0 || y > box.clientHeight - LINE * 2) to(n, true);
    void pick(n);
  });
  goto.onkeydown = (e) => {
    if (e.key !== 'Enter') return;
    const s = goto.value.trim();
    const n = /^(0x)?[0-9a-f]+$/i.test(s) ? parseInt(s, /^\d+$/.test(s) ? 10 : 16) : NaN;
    if (Number.isNaN(n) || n >= file.size) { info.textContent = 'No such offset'; return; }
    to(n, true);
    void pick(n);
  };
  let from = 0;
  find.oninput = () => { from = 0; };
  find.onkeydown = async (e) => {
    if (e.key !== 'Enter' || !find.value) return;
    const needle = parseNeedle(find.value);
    info.textContent = 'Searching';
    const at = await search(file, needle, from, signal);
    if (at < 0) { info.textContent = from ? 'No more matches. Press Enter to start again.' : 'Not found'; from = 0; return; }
    from = at + 1;
    to(at, true);
    void pick(at);
  };
  const seek = (e: Event) => to(Math.min(file.size - 1, Math.floor((e as CustomEvent<number>).detail * file.size)));
  window.addEventListener('seek', seek, { signal });
  let queued = false;
  box.addEventListener('scroll', () => { if (!queued) { queued = true; requestAnimationFrame(() => { queued = false; void draw(); }); } }, { passive: true });
  const ro = new ResizeObserver(() => {
    const c = box.clientWidth < 420 ? 4 : box.clientWidth < 700 ? 8 : box.clientWidth > 1240 ? 32 : 16;
    if (c !== cols) { const o = Math.floor(real() / LINE) * cols; cols = c; rows = Math.ceil(file.size / cols); pad.style.height = `${tall()}px`; to(o); }
    box.style.setProperty('--c', String(cols));
    void draw();
  });
  ro.observe(box);
  signal.addEventListener('abort', () => ro.disconnect());
  ctx.root.append(h('div', { class: 'split' }, h('div', { class: 'tools' }, goto, find, info), box));

  void file.slice(0, 1024 * 1024).arrayBuffer().then((x) => {
    const b = new Uint8Array(x);
    const e = material(b).density * 8;
    ctx.facts([['First bytes', [...b.subarray(0, 8)].map((v) => hex(v)).join(' ')], ['Entropy', `${e.toFixed(2)} bits per byte`]]);
    if (ctx.format.id === 'binary' && e > 7.95 && b.length > 4096) ctx.finding('info', 'The contents look random. The file is probably encrypted or compressed.');
  });
};

export function parseNeedle(s: string): Uint8Array {
  const t = s.trim();
  if (/^([0-9a-f]{2})(\s+[0-9a-f]{2})+$/i.test(t)) return Uint8Array.from(t.split(/\s+/), (x) => parseInt(x, 16));
  return new TextEncoder().encode(s);
}

export async function search(file: Blob, n: Uint8Array, from: number, signal?: AbortSignal): Promise<number> {
  const CH = 4 * 1024 * 1024;
  for (let at = from; at < file.size && !signal?.aborted; at += CH) {
    const b = new Uint8Array(await file.slice(at, at + CH + n.length - 1).arrayBuffer());
    let i = b.indexOf(n[0]!);
    while (i >= 0 && i + n.length <= b.length) {
      let j = 1;
      while (j < n.length && b[i + j] === n[j]) j++;
      if (j === n.length) return at + i;
      i = b.indexOf(n[0]!, i + 1);
    }
  }
  return -1;
}

export default render;
