import DOMPurify from 'dompurify';
import { h } from '../core/dom';

/**
 * A scrolling grid that only draws visible cells, so a million rows is fine.
 * A cell may be `{ text, num: true }` for a number that is already formatted.
 * `row(i)` may be async; rows are asked for in small blocks as they scroll in.
 */
export function grid(opts: {
  columns: string[];
  rows: number;
  row: (i: number) => readonly unknown[] | Promise<readonly unknown[]>;
  onRow?: (i: number, column: number) => void;
}): HTMLElement {
  const H = 28;
  const MAXH = 15_000_000; // browsers clip taller elements
  const { columns, rows } = opts;
  const idxW = Math.max(48, String(rows).length * 9 + 22);
  const widths = columns.map((c) => Math.min(320, Math.max(90, c.length * 9 + 24)));
  const el = h('div', { class: 'grid', tabindex: 0, role: 'table', 'aria-rowcount': rows, 'aria-colcount': columns.length });
  const space = h('div', { class: 'space' });
  el.append(space);
  const cache = new Map<number, readonly unknown[]>();
  let selected = -1;
  let sized = false;
  let queued = false;
  const full = (rows + 1) * H;
  const tall = Math.min(full, MAXH);

  const lefts = () => {
    let x = idxW;
    return widths.map((w) => { const l = x; x += w; return l; });
  };
  const show = (v: unknown): [string, string] => {
    if (v === null || v === undefined) return ['', 'nil'];
    if (typeof v === 'number' || typeof v === 'bigint') return [String(v), 'num'];
    if (v instanceof Date) return [isNaN(+v) ? 'invalid date' : v.toISOString().replace('T', ' ').replace(/\.000Z$/, ''), ''];
    if (v instanceof Uint8Array) return [`${v.length} bytes`, 'nil'];
    if (typeof v === 'object' && 'num' in v && 'text' in v) return [String(v.text).slice(0, 500), 'num'];
    if (typeof v === 'object') return [JSON.stringify(v, (_, x) => (typeof x === 'bigint' ? String(x) : x)).slice(0, 500), ''];
    return [String(v).slice(0, 500).replace(/\r?\n/g, ' ↵ '), ''];
  };

  const draw = async () => {
    queued = false;
    const vh = el.clientHeight || 600;
    const range = Math.max(1, tall - vh);
    const real = full > MAXH ? (el.scrollTop / range) * (full - vh) : el.scrollTop;
    const first = Math.max(0, Math.floor(real / H));
    const last = Math.min(rows, first + Math.ceil(vh / H) + 2);
    const need: Promise<void>[] = [];
    for (let i = first; i < last; i++) {
      if (cache.has(i)) continue;
      const r = opts.row(i);
      if (r instanceof Promise) need.push(r.then((x) => void cache.set(i, x)));
      else cache.set(i, r);
    }
    if (need.length) {
      await Promise.all(need);
      if (!queued) schedule();
      return;
    }
    if (cache.size > 4000) for (const k of cache.keys()) if (k < first - 1000 || k > last + 1000) cache.delete(k);
    if (!sized) {
      sized = true;
      for (let i = first; i < last; i++) cache.get(i)?.forEach((v, c) => {
        if (c < widths.length) widths[c] = Math.min(320, Math.max(widths[c]!, show(v)[0].length * 8.6 + 24));
      });
    }
    const L = lefts();
    space.style.width = `${(L.at(-1) ?? idxW) + (widths.at(-1) ?? 0)}px`;
    space.style.height = `${tall}px`;
    const x0 = el.scrollLeft;
    const x1 = x0 + el.clientWidth;
    const top = el.scrollTop;
    const out: HTMLElement[] = [];
    const cell = (cls: string, x: number, y: number, w: number, text: string) => {
      const c = h('div', { class: `cell ${cls}`, title: text.length > 30 ? text : undefined }, text);
      c.style.cssText = `left:${x}px;top:${y}px;width:${w}px`;
      out.push(c);
      return c;
    };
    const vis = columns.map((_, c) => c).filter((c) => L[c]! + widths[c]! > x0 && L[c]! < x1);
    for (let i = first; i < last; i++) {
      const y = top + (i + 1) * H - real;
      const r = cache.get(i) ?? [];
      for (const c of vis) {
        const [t, k] = show(r[c]);
        const el = cell(`${k}${i === selected ? ' on' : ''}`, L[c]!, y, widths[c]!, t);
        el.dataset.r = String(i);
        el.dataset.c = String(c);
      }
      cell('idx', x0, y, idxW, String(i + 1)).dataset.r = String(i);
    }
    for (const c of vis) cell('head', L[c]!, top, widths[c]!, columns[c]!);
    cell('head idx', x0, top, idxW, '').style.zIndex = '3';
    space.replaceChildren(...out);
  };
  const schedule = () => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => void draw());
  };
  el.addEventListener('scroll', schedule, { passive: true });
  el.addEventListener('click', (e) => {
    const { r, c } = (e.target as HTMLElement).dataset;
    if (r === undefined) return;
    selected = +r;
    opts.onRow?.(selected, c === undefined ? -1 : +c);
    schedule();
  });
  new ResizeObserver(schedule).observe(el);
  schedule();
  return el;
}

/** Puts a canvas, image or video-like element on a pan-and-zoom surface. */
export function picture(el: HTMLElement, w: number, ht: number, signal: AbortSignal, opts: { pixelated?: boolean } = {}): HTMLElement {
  const plate = h('div', { class: 'plate' }, el);
  plate.style.width = `${w}px`;
  plate.style.height = `${ht}px`;
  let k = 1, x = 0, y = 0, touched = false;
  const label = h('button', { class: 'btn', title: 'Fit to window', onclick: () => fit() }, '100%');
  const put = () => {
    plate.style.transform = `translate(${x}px, ${y}px) scale(${k})`;
    label.textContent = `${Math.round(k * 100)}%`;
    el.style.imageRendering = opts.pixelated || k >= 4 ? 'pixelated' : '';
  };
  const at = (cx: number, cy: number, to: number) => {
    to = Math.min(64, Math.max(0.01, to));
    x = cx - ((cx - x) * to) / k;
    y = cy - ((cy - y) * to) / k;
    k = to;
    touched = true;
    put();
  };
  const mid = (z: number) => at(box.clientWidth / 2, box.clientHeight / 2, k * z);
  const box = h('div', { class: 'pic', tabindex: 0, role: 'group', 'aria-label': 'Picture' }, plate,
    h('div', { class: 'zoom' },
      h('button', { class: 'btn', 'aria-label': 'Zoom out', onclick: () => mid(1 / 1.4) }, '−'),
      label,
      h('button', { class: 'btn', 'aria-label': 'Zoom in', onclick: () => mid(1.4) }, '+')));
  const fit = () => {
    const pad = 32;
    const bw = box.clientWidth - pad * 2, bh = box.clientHeight - pad * 2;
    if (bw <= 0 || bh <= 0) return;
    k = Math.min(bw / w, bh / ht, Math.max(1, Math.min(8, 240 / Math.max(w, ht))));
    x = (box.clientWidth - w * k) / 2;
    y = (box.clientHeight - ht * k) / 2;
    touched = false;
    put();
  };
  const ptr = new Map<number, { x: number; y: number }>();
  box.addEventListener('pointerdown', (e) => {
    if ((e.target as HTMLElement).closest('button, input')) return;
    box.setPointerCapture(e.pointerId);
    ptr.set(e.pointerId, { x: e.offsetX, y: e.offsetY });
  });
  box.addEventListener('pointermove', (e) => {
    const p = ptr.get(e.pointerId);
    if (!p) return;
    const r = box.getBoundingClientRect();
    const n = { x: e.clientX - r.left, y: e.clientY - r.top };
    const o = { x: p.x, y: p.y };
    if (e.movementX || e.movementY || ptr.size > 1) {
      if (ptr.size === 1) { x += e.movementX; y += e.movementY; touched = true; put(); }
      else {
        const other = [...ptr].find(([id]) => id !== e.pointerId)![1];
        const d0 = Math.hypot(o.x - other.x, o.y - other.y), d1 = Math.hypot(n.x - other.x, n.y - other.y);
        if (d0 > 0) at((n.x + other.x) / 2, (n.y + other.y) / 2, (k * d1) / d0);
      }
    }
    ptr.set(e.pointerId, n);
  });
  for (const t of ['pointerup', 'pointercancel'] as const) box.addEventListener(t, (e) => void ptr.delete(e.pointerId));
  box.addEventListener('wheel', (e) => {
    e.preventDefault();
    const r = box.getBoundingClientRect();
    if (e.ctrlKey || !e.shiftKey) at(e.clientX - r.left, e.clientY - r.top, k * Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.002)));
    else { x -= e.deltaY; put(); }
  }, { passive: false });
  box.addEventListener('dblclick', (e) => {
    if ((e.target as HTMLElement).closest('button')) return;
    const r = box.getBoundingClientRect();
    if (k < 1) at(e.clientX - r.left, e.clientY - r.top, 1); else fit();
  });
  box.addEventListener('keydown', (e) => {
    const step: Record<string, () => void> = { '+': () => mid(1.4), '=': () => mid(1.4), '-': () => mid(1 / 1.4), '0': fit,
      ArrowLeft: () => { x += 60; put(); }, ArrowRight: () => { x -= 60; put(); }, ArrowUp: () => { y += 60; put(); }, ArrowDown: () => { y -= 60; put(); } };
    if (!step[e.key] || e.metaKey || e.ctrlKey) return;
    e.preventDefault();
    step[e.key]!();
  });
  const ro = new ResizeObserver(() => { if (!touched) fit(); });
  ro.observe(box);
  signal.addEventListener('abort', () => ro.disconnect());
  return box;
}

export function canvas(w: number, ht: number, rgba?: Uint8ClampedArray | Uint8Array): HTMLCanvasElement {
  if (!(w > 0 && ht > 0) || w * ht > 268_000_000) throw new Error(`This picture is ${w} × ${ht} pixels, which is more than a browser can draw.`);
  const c = document.createElement('canvas');
  c.width = w;
  c.height = ht;
  if (rgba) c.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(rgba.buffer as ArrayBuffer, rgba.byteOffset, w * ht * 4), w, ht), 0, 0);
  return c;
}

/** Object URL that is released when the view closes. */
export function url(b: Blob, signal: AbortSignal): string {
  const u = URL.createObjectURL(b);
  signal.addEventListener('abort', () => URL.revokeObjectURL(u));
  return u;
}

// The policy would block remote pictures anyway. Dropping the address first keeps
// the console quiet and leaves the alt text in place.
DOMPurify.addHook('uponSanitizeAttribute', (el, a) => {
  if ((a.attrName === 'src' || a.attrName === 'poster' || el.nodeName.toLowerCase() === 'image') && /^\s*(https?:)?\/\//i.test(a.attrValue)) a.keepAttr = false;
});

/**
 * Cleans untrusted HTML for direct insertion. Scripts, forms, frames and remote
 * loads are removed. Class names go too, because a file could otherwise borrow
 * the app's own and draw a false details panel. `keep` is for shadow roots,
 * where the app's styles do not reach.
 */
export function clean(html: string, keep = false): DocumentFragment {
  const out = DOMPurify.sanitize(html, {
    RETURN_DOM_FRAGMENT: true,
    FORBID_TAGS: ['style', 'form', 'input', 'button', 'textarea', 'select', 'iframe', 'object', 'embed', 'link', 'meta', 'base'],
    FORBID_ATTR: ['style', 'srcset', 'action', 'formaction', 'ping'],
    // DOMPurify tests every attribute against the pattern below unless it is listed here.
    ADD_URI_SAFE_ATTR: ['width', 'height', 'colspan', 'rowspan', 'align', 'valign', 'start', 'dir', 'lang', 'scope', 'viewBox', 'd', 'x', 'y', 'x1', 'x2', 'y1', 'y2', 'cx', 'cy', 'r', 'rx', 'ry', 'points', 'transform', 'fill', 'stroke', 'stroke-width', 'opacity'],
    ALLOWED_URI_REGEXP: /^(?:https?:|mailto:|#|data:image\/|blob:)/i,
  });
  if (out && !keep) for (const e of out.querySelectorAll('[class], [id]')) {
    const code = /(?:^|\s)(language-[\w+#.-]+)/.exec(e.getAttribute('class') ?? '')?.[1];
    if (code) e.setAttribute('class', code); else e.removeAttribute('class');
    if (e.id && document.getElementById(e.id)) e.removeAttribute('id');
  }
  return out ?? document.createDocumentFragment();
}

const LIVE = 'script, iframe, frame, object, embed, applet, portal, fencedframe, base, meta, link, template';

/**
 * Browsers skim a page for things to fetch before they build it, and the skim can
 * see a tag where the finished page has a comment or plain text. Once every
 * real element with one of these names is gone, any left is text and is written as text.
 */
export const mute = (html: string): string =>
  html.replace(/<(?=\/?(?:script|iframe|frame|object|embed|applet|portal|fencedframe|base|meta|link|template)\b)/gi, '&lt;');

/**
 * Markup can change meaning each time it is written out and parsed again, so a
 * page that was clean once may not be clean when a frame parses it. This repeats
 * the round trip until the exact text the frame will get parses to a page with
 * nothing live in it. Muting a tag also changes the text, and can let out what was
 * inside its attributes, so muted text goes round again like any other.
 *
 * The doctype is always there because a frame filled from text never uses the old
 * parsing rules, and this parser does without one. Then a table inside a paragraph
 * would be checked in one place and shown in another.
 */
export function settle(html: string): { html: string; cut: number } {
  let cut = 0;
  if (!html.startsWith('<!DOCTYPE html>')) html = `<!DOCTYPE html>${html}`;
  for (let i = 0; i < 8; i++) {
    const d = new DOMParser().parseFromString(html, 'text/html');
    let n = 0;
    for (const e of d.querySelectorAll(LIVE)) { e.remove(); n++; }
    for (const e of d.querySelectorAll('a, area')) for (const a of [...e.attributes])
      if (a.localName.toLowerCase() === 'href' && !/^(about:srcdoc)?#/.test(a.value)) { e.removeAttributeNode(a); n++; }
    if (!n) {
      const quiet = mute(html);
      if (quiet === html) return { html, cut };
      html = quiet;
      continue;
    }
    cut += n;
    html = `<!DOCTYPE html>${d.documentElement.outerHTML}`;
  }
  throw new Error('This page is built to change each time it is read, so it cannot be shown safely. The Source view shows its text.');
}

/**
 * Shows a whole untrusted web page with its own styles, in a second frame with
 * every permission off: no scripts, no forms, no navigation, no network.
 */
export function deadPage(html: string, onCut?: (n: number) => void): HTMLIFrameElement {
  const last = settle(html);
  if (last.cut) onCut?.(last.cut);
  const f = h('iframe', { sandbox: '', title: 'Page', referrerpolicy: 'no-referrer' });
  f.style.cssText = 'display:block;width:100%;height:100%;border:0;background:#fff';
  f.srcdoc = last.html;
  return f;
}

export function note(title: string, body?: string, ...more: Node[]): HTMLElement {
  return h('div', { class: 'note' }, h('strong', null, title), body && h('span', null, body), ...more);
}
