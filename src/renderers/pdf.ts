import type { Ctx, Renderer } from '../frame/contract';
import type { PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist';
import { note } from '../frame/kit';
import { h } from '../core/dom';
import { size } from '../core/bytes';
import { scanPdf } from './lib/docs-pdfscan';
import { blob, plural } from './lib/docs-media';
import { contents, type Mark } from './lib/docs-ui';
import './pdf.css';

type Load = () => Promise<Uint8Array>;
const cmaps = import.meta.glob<Uint8Array>('/node_modules/pdfjs-dist/cmaps/*.bcmap', { query: '?bytes', import: 'default' });
const fonts = import.meta.glob<Uint8Array>('/node_modules/pdfjs-dist/standard_fonts/*.{pfb,ttf}', { query: '?bytes', import: 'default' });
const wasm = import.meta.glob<Uint8Array>(['/node_modules/pdfjs-dist/wasm/openjpeg.wasm', '/node_modules/pdfjs-dist/wasm/jbig2.wasm', '/node_modules/pdfjs-dist/wasm/qcms_bg.wasm'], { query: '?bytes', import: 'default' });

/** pdf.js wants to download its data files. The frame has no network, so hand them over from script chunks. */
class Packed {
  async fetch({ kind, filename }: { kind: string; filename: string }): Promise<Uint8Array> {
    const set: Record<string, Load> = kind === 'cMapUrl' ? cmaps : kind === 'standardFontDataUrl' ? fonts : wasm;
    const key = Object.keys(set).find((k) => k.endsWith(`/${filename}`));
    if (!key) throw new Error(`No built-in file ${filename}.`);
    return (await set[key]!()).slice();
  }
}

const GAP = 16;

const render: Renderer = async (ctx) => {
  await showPdf(ctx, await ctx.bytes());
};

export async function showPdf(ctx: Ctx, data: Uint8Array): Promise<void> {
  const { signal } = ctx;
  const signs = scanPdf(data);
  // The legacy build carries what older browsers lack. Its worker half runs on this thread.
  const [pdfjs, worker] = await Promise.all([import('pdfjs-dist/legacy/build/pdf.mjs'), import('pdfjs-dist/legacy/build/pdf.worker.mjs')]);
  (globalThis as { pdfjsWorker?: unknown }).pdfjsWorker = worker;
  if (signal.aborted) return;

  const task = pdfjs.getDocument({
    data: data.slice(), verbosity: 0, BinaryDataFactory: Packed, useWorkerFetch: false,
    cMapUrl: 'packed/', standardFontDataUrl: 'packed/', wasmUrl: 'packed/',
    enableXfa: false, disableWorkerRendering: true, isEvalSupported: false,
  } as Parameters<typeof pdfjs.getDocument>[0]);
  signal.addEventListener('abort', () => void task.destroy());

  const plain = (e: unknown): Error => {
    const n = (e as Error)?.name;
    if (n === 'InvalidPDFException') return new Error('The PDF is damaged or cut short. Its page list cannot be found.');
    if (n === 'PasswordException') return new Error('The PDF is locked in a way this view cannot open.');
    return e instanceof Error ? e : new Error(String(e));
  };

  // A locked file waits for a person, so do not hold up the frame while it does.
  let asked: () => void = () => {};
  const locked = new Promise<'locked'>((r) => { asked = () => r('locked'); });
  task.onPassword = (send: (p: string) => void, reason: number) => {
    ctx.facts([['Password', 'Needed to open']]);
    const field = h('input', { class: 'field', type: 'password', autocomplete: 'off', 'aria-label': 'Password' });
    const form = h('div', { class: 'pdf-lock' }, field, h('button', { class: 'btn', onclick: () => go() }, 'Open'));
    const go = () => { if (field.value) send(field.value); };
    field.onkeydown = (e) => { if (e.key === 'Enter') go(); };
    const wrong = reason === pdfjs.PasswordResponses.INCORRECT_PASSWORD;
    ctx.root.replaceChildren(note(wrong ? 'That password did not work' : 'This PDF is locked', 'Enter its password to read it. The password stays on this device.', form));
    if (navigator.userActivation?.isActive) field.focus();
    asked();
  };
  const opened = task.promise.then((doc) => view(ctx, doc, pdfjs, signs), (e: unknown) => { throw plain(e); });
  const first = await Promise.race([opened, locked]);
  if (first === 'locked') void opened.catch((e: Error) => { if (!signal.aborted) ctx.root.replaceChildren(note('This PDF could not be shown here', e.message)); });
}

interface Sheet { box: HTMLElement; w: number; h: number; page?: PDFPageProxy; at: number; stop?: () => void; layer?: { textDivs: HTMLElement[]; textContentItemsStr: string[] } }

async function view(ctx: Ctx, doc: PDFDocumentProxy, pdfjs: typeof import('pdfjs-dist'), signs: ReturnType<typeof scanPdf>): Promise<void> {
  const { signal } = ctx;
  if (!doc.numPages) throw new Error('This PDF has no pages.');
  const firstPage = await doc.getPage(1);
  const base = firstPage.getViewport({ scale: 1 });
  const sheets: Sheet[] = [];
  const list = h('div', { class: 'pdf-list' });
  const scroll = h('div', { class: 'pdf', tabindex: 0, role: 'region', 'aria-label': 'Pages' }, list);
  for (let i = 0; i < doc.numPages; i++) {
    const box = h('div', { class: 'pdf-page', 'data-n': i, role: 'group', 'aria-label': `Page ${i + 1}` });
    sheets.push({ box, w: 0, h: 0, at: 0 });
    dims(sheets[i]!, base.width, base.height);
    list.append(box);
  }

  // ---- zoom
  let scale = 1;
  let fitted = true;
  const pct = h('button', { class: 'btn', title: 'Fit to width', onclick: () => { fitted = true; fit(); } }, '100%');
  const setScale = (s: number) => {
    s = Math.min(6, Math.max(0.1, s));
    const top = scroll.scrollTop < 8;
    const mid = (scroll.scrollTop + scroll.clientHeight / 2) / Math.max(1, list.scrollHeight);
    scale = s;
    list.style.setProperty('--total-scale-factor', String(s));
    pct.textContent = `${Math.round(s * 100)}%`;
    scroll.scrollTop = top ? 0 : mid * list.scrollHeight - scroll.clientHeight / 2;
    for (const x of sheets) if (x.at && x.at !== s) x.at = -1;
    later();
  };
  const fit = () => {
    const room = scroll.clientWidth - (scroll.clientWidth > 700 ? 64 : 16);
    if (room > 0) setScale(Math.min(room / base.width, Math.max(1, 1000 / base.width)));
  };
  const zoom = (k: number) => { fitted = false; setScale(scale * k); };

  // ---- drawing: one page at a time, nearest to the middle of the view first
  let busy = false;
  let timer = 0;
  const later = () => { clearTimeout(timer); timer = window.setTimeout(() => void work(), 40); };
  const near = (): number[] => {
    const a = scroll.scrollTop - scroll.clientHeight * 0.7, z = scroll.scrollTop + scroll.clientHeight * 1.7;
    let lo = 0, hi = sheets.length - 1;
    while (lo < hi) { const m = (lo + hi) >> 1; const b = sheets[m]!.box; if (b.offsetTop + b.offsetHeight < a) lo = m + 1; else hi = m; }
    const out: number[] = [];
    for (let i = lo; i < sheets.length && sheets[i]!.box.offsetTop < z; i++) out.push(i);
    const c = scroll.scrollTop + scroll.clientHeight / 2;
    const far = (i: number) => { const b = sheets[i]!.box; return Math.max(0, b.offsetTop - c, c - b.offsetTop - b.offsetHeight); };
    return out.sort((p, q) => far(p) - far(q));
  };
  const work = async () => {
    if (busy || signal.aborted) return;
    busy = true;
    try {
      for (;;) {
        const want = near();
        const i = want.find((n) => sheets[n]!.at !== scale);
        if (i === undefined || signal.aborted) break;
        await draw(i);
        for (let j = 0; j < sheets.length; j++) if (sheets[j]!.at && Math.abs(j - want[0]!) > 12) drop(sheets[j]!);
      }
    } finally { busy = false; }
  };
  const drop = (s: Sheet) => { s.box.replaceChildren(); s.at = 0; s.layer = undefined; s.page?.cleanup(); };
  const draw = async (i: number) => {
    const s = sheets[i]!;
    const mine = scale;
    try {
      s.page ??= await doc.getPage(i + 1);
      const one = s.page.getViewport({ scale: 1 });
      if (one.width !== s.w || one.height !== s.h) dims(s, one.width, one.height);
      let k = mine * Math.min(3, devicePixelRatio || 1);
      const area = one.width * one.height * k * k;
      if (area > 24e6) k *= Math.sqrt(24e6 / area);
      const vp = s.page.getViewport({ scale: k });
      const c = document.createElement('canvas');
      c.width = Math.max(1, Math.floor(vp.width));
      c.height = Math.max(1, Math.floor(vp.height));
      const job = s.page.render({ canvas: c, viewport: vp });
      s.stop = () => job.cancel();
      await job.promise;
      s.at = mine;
      const old = s.box.querySelector('canvas');
      if (old) old.replaceWith(c); else s.box.prepend(c);
      if (!s.layer) {
        const layer = h('div', { class: 'textLayer' });
        const t = new pdfjs.TextLayer({ textContentSource: s.page.streamTextContent(), container: layer, viewport: one });
        s.box.querySelector('.textLayer')?.remove();
        s.box.append(layer);
        await t.render();
        s.layer = t;
        await links(s, i);
        if (hits.some((x) => x.page === i)) paint();
      }
    } catch (e) {
      if ((e as Error)?.name === 'RenderingCancelledException' || signal.aborted) return;
      s.at = mine;
      s.box.replaceChildren(h('p', { class: 'pdf-bad' }, `Page ${i + 1} could not be drawn. It is probably damaged.`));
    }
  };

  // ---- links
  let programs = 0;
  const links = async (s: Sheet, i: number) => {
    const notes = await s.page!.getAnnotations().catch(() => []);
    for (const a of notes as { subtype: string; rect: number[]; url?: string; unsafeUrl?: string; dest?: unknown; action?: string }[]) {
      if (a.subtype !== 'Link' || !(a.url || a.unsafeUrl || a.dest)) continue;
      const vp = s.page!.getViewport({ scale: 1 });
      const [x1, y1] = vp.convertToViewportPoint(a.rect[0]!, a.rect[1]!) as [number, number];
      const [x2, y2] = vp.convertToViewportPoint(a.rect[2]!, a.rect[3]!) as [number, number];
      const to = a.url ?? a.unsafeUrl;
      const el = to
        ? h('a', { class: 'pdf-link', href: to, title: to, 'aria-label': `Link to ${to}` })
        : h('button', { class: 'pdf-link', 'aria-label': 'Go to another page', onclick: () => void jump(a.dest) });
      el.style.cssText = `left:${(Math.min(x1, x2) / s.w) * 100}%;top:${(Math.min(y1, y2) / s.h) * 100}%;width:${(Math.abs(x2 - x1) / s.w) * 100}%;height:${(Math.abs(y2 - y1) / s.h) * 100}%`;
      s.box.append(el);
      if (to && !/^(https?|mailto|tel|ftp):/i.test(to) && programs++ < 5) ctx.finding('danger', `A link on page ${i + 1} opens ${to.slice(0, 120)} on your computer. It is switched off here.`);
    }
  };
  const jump = async (dest: unknown) => {
    const d = typeof dest === 'string' ? await doc.getDestination(dest) : (dest as unknown[]);
    if (!Array.isArray(d)) return;
    const i = typeof d[0] === 'number' ? d[0] : await doc.getPageIndex(d[0] as never).catch(() => -1);
    if (i >= 0) go(i);
  };

  // ---- moving about
  const pageNo = h('input', { class: 'field mono pdf-no', inputmode: 'numeric', value: 1, 'aria-label': 'Page number' });
  const current = () => {
    const y = scroll.scrollTop + scroll.clientHeight / 3;
    let lo = 0, hi = sheets.length - 1;
    while (lo < hi) { const m = (lo + hi + 1) >> 1; if (sheets[m]!.box.offsetTop <= y) lo = m; else hi = m - 1; }
    return lo;
  };
  const go = (i: number) => {
    i = Math.min(sheets.length - 1, Math.max(0, i));
    scroll.scrollTop = sheets[i]!.box.offsetTop - GAP;
    later();
  };
  pageNo.onkeydown = (e) => { if (e.key === 'Enter') { const n = parseInt(pageNo.value, 10); if (n > 0) go(n - 1); } };
  pageNo.onblur = () => { pageNo.value = String(current() + 1); };
  scroll.addEventListener('scroll', () => {
    if (document.activeElement !== pageNo) pageNo.value = String(current() + 1);
    later();
  }, { passive: true });
  scroll.addEventListener('wheel', (e) => { if (e.ctrlKey) { e.preventDefault(); zoom(Math.exp(-e.deltaY * 0.01)); } }, { passive: false });

  // ---- find
  const find = h('input', { class: 'field pdf-find', type: 'search', placeholder: 'Find', 'aria-label': 'Find in document' });
  const where = h('span', { class: 'dim', 'aria-live': 'polite' });
  const texts: (string | undefined)[] = [];
  let hits: { page: number; at: number }[] = [];
  let hit = -1;
  let turn = 0;
  const marks = 'highlights' in CSS ? (CSS as unknown as { highlights: Map<string, unknown> }).highlights : undefined;
  const search = async () => {
    const q = find.value.toLowerCase();
    const mine = ++turn;
    hits = []; hit = -1;
    marks?.delete('pdf-hit'); marks?.delete('pdf-now');
    where.textContent = '';
    if (!q) return;
    for (let i = 0; i < sheets.length && hits.length < 5000; i++) {
      if (texts[i] === undefined) {
        const c = await (await doc.getPage(i + 1)).getTextContent().catch(() => null);
        texts[i] = (c?.items ?? []).map((t) => ('str' in t ? t.str : '')).join('').toLowerCase();
        if (mine !== turn || signal.aborted) return;
        if (i % 20 === 0) where.textContent = `Page ${i + 1}`;
      }
      const t = texts[i]!;
      for (let p = t.indexOf(q); p >= 0; p = t.indexOf(q, p + q.length)) hits.push({ page: i, at: p });
    }
    if (!hits.length) { where.textContent = 'Not found'; return; }
    const from = current();
    step(Math.max(0, hits.findIndex((x) => x.page >= from)));
  };
  const step = (n: number) => {
    if (!hits.length) return;
    hit = (n + hits.length) % hits.length;
    where.textContent = `${hit + 1} of ${hits.length.toLocaleString('en')}`;
    const { page } = hits[hit]!;
    const b = sheets[page]!.box;
    if (!sheets[page]!.layer || b.offsetTop > scroll.scrollTop + scroll.clientHeight || b.offsetTop + b.offsetHeight < scroll.scrollTop) go(page);
    paint(true);
  };
  const paint = (move = false) => {
    if (!marks) return;
    const H = (globalThis as unknown as { Highlight: new (...r: Range[]) => unknown }).Highlight;
    const every: Range[] = [], one: Range[] = [];
    hits.forEach((x, n) => {
      const l = sheets[x.page]!.layer;
      const r = l && range(l, x.at, find.value.length);
      if (r) (n === hit ? one : every).push(r);
    });
    marks.set('pdf-hit', new H(...every));
    marks.set('pdf-now', new H(...one));
    if (one[0] && move) {
      const r = one[0].getBoundingClientRect(), v = scroll.getBoundingClientRect();
      if (r.top < v.top || r.bottom > v.bottom) scroll.scrollTop += r.top - v.top - v.height / 2;
      if (r.left < v.left || r.right > v.right) scroll.scrollLeft += r.left - v.left - v.width / 2;
    }
  };
  let typing = 0;
  find.oninput = () => { clearTimeout(typing); typing = window.setTimeout(() => void search(), 200); };
  find.onkeydown = (e) => { if (e.key === 'Enter') { if (hits.length) step(hit + (e.shiftKey ? -1 : 1)); else void search(); } };
  ctx.root.addEventListener('keydown', (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key === 'f') { e.preventDefault(); find.focus(); find.select(); }
    else if ((e.target as HTMLElement).localName !== 'input' && !e.metaKey && !e.ctrlKey) {
      if (e.key === '+' || e.key === '=') zoom(1.2);
      else if (e.key === '-') zoom(1 / 1.2);
      else if (e.key === '0') { fitted = true; fit(); }
    }
  });

  // ---- contents and attachments
  const toc: Mark[] = [];
  type Node = { title: string; dest: unknown; items: Node[] };
  const walk = (items: Node[], depth: number) => { for (const o of items) { if (toc.length > 5000 || depth > 20) return; toc.push({ title: o.title, depth, go: () => void jump(o.dest) }); walk(o.items ?? [], depth + 1); } };
  walk(((await doc.getOutline().catch(() => null)) ?? []) as Node[], 0);
  const side = contents(toc);
  const files = [...((await doc.getAttachments().catch(() => null)) ?? new Map())] as [string, { filename?: string; rawFilename?: string; content?: Uint8Array; description?: string }][];
  const drawer = h('div', { class: 'pdf-files', hidden: true });
  const clip = h('button', { class: 'btn', 'aria-pressed': 'false', onclick: () => { drawer.hidden = !drawer.hidden; clip.setAttribute('aria-pressed', String(!drawer.hidden)); } }, plural(files.length, 'attachment'));
  clip.hidden = !files.length;
  for (const [id, f] of files.slice(0, 500)) {
    const name = f.filename || f.rawFilename || id;
    const row = h('button', { class: 'link', onclick: async () => {
      const c = f.content ?? ((await doc.getAttachmentContent(id).catch(() => null)) as Uint8Array | { content?: Uint8Array } | null);
      const bytes = c instanceof Uint8Array ? c : c?.content;
      if (bytes) ctx.openChild(name, blob(bytes)); else row.after(' could not be read');
    } }, name);
    drawer.append(h('p', null, row, f.description ? ` ${f.description}` : '', f.content ? h('span', { class: 'dim' }, ` ${size(f.content.length)}`) : null));
  }

  ctx.root.replaceChildren(h('div', { class: 'split' },
    h('div', { class: 'tools' }, side.button,
      h('span', { class: 'pdf-group' }, pageNo, h('span', { class: 'dim' }, `of ${doc.numPages.toLocaleString('en')}`)),
      h('span', { class: 'pdf-group' },
        h('button', { class: 'btn', 'aria-label': 'Zoom out', onclick: () => zoom(1 / 1.2) }, '−'), pct,
        h('button', { class: 'btn', 'aria-label': 'Zoom in', onclick: () => zoom(1.2) }, '+')),
      clip, find, where, drawer),
    h('div', { class: 'with-side' }, side.side, scroll)));
  const ro = new ResizeObserver(() => { if (fitted) fit(); else later(); });
  ro.observe(scroll);
  signal.addEventListener('abort', () => { ro.disconnect(); clearTimeout(timer); clearTimeout(typing); turn++; marks?.delete('pdf-hit'); marks?.delete('pdf-now'); for (const s of sheets) s.stop?.(); });
  fit();
  await work();
  void facts(ctx, doc, signs, files.map(([id, f]) => f.filename || id), base).catch(() => {});
}

function dims(s: Sheet, w: number, ht: number) {
  s.w = w; s.h = ht;
  s.box.style.setProperty('--w', String(w));
  s.box.style.setProperty('--h', String(ht));
}

/** Turns an offset in the page's joined text into a DOM range over the text layer. */
function range(l: { textDivs: HTMLElement[]; textContentItemsStr: string[] }, at: number, len: number): Range | undefined {
  const r = document.createRange();
  let n = 0, open = false;
  for (let i = 0; i < l.textContentItemsStr.length; i++) {
    const end = n + l.textContentItemsStr[i]!.length;
    const t = l.textDivs[i]?.firstChild;
    if (t && !open && at < end) { r.setStart(t, Math.min(at - n, t.textContent!.length)); open = true; }
    if (t && open && at + len <= end) { r.setEnd(t, Math.min(at + len - n, t.textContent!.length)); return r; }
    n = end;
  }
  return undefined;
}

async function facts(ctx: Ctx, doc: PDFDocumentProxy, signs: ReturnType<typeof scanPdf>, files: string[], base: { width: number; height: number }) {
  const mm = (n: number) => Math.round((n / 72) * 25.4);
  const meta = await doc.getMetadata().catch(() => null);
  const i = (meta?.info ?? {}) as Record<string, string | boolean | undefined>;
  const date = (s: unknown) => {
    const m = /^D:(\d{4})(\d\d)?(\d\d)?(\d\d)?(\d\d)?/.exec(String(s ?? ''));
    return m ? `${m[1]}-${m[2] ?? '01'}-${m[3] ?? '01'}${m[4] ? ` ${m[4]}:${m[5] ?? '00'}` : ''}` : '';
  };
  const say = (x: unknown) => (/^\(?(unspecified|anonymous|untitled)\)?$/i.test(String(x ?? '')) ? '' : String(x ?? ''));
  ctx.facts([
    ['Pages', doc.numPages.toLocaleString('en')], ['Page size', `${mm(base.width)} × ${mm(base.height)} mm`],
    ['Title', say(i.Title)], ['Author', say(i.Author)], ['Subject', say(i.Subject)],
    ['Written with', say(i.Creator)], ['PDF made by', say(i.Producer)],
    ['Created', date(i.CreationDate)], ['Changed', date(i.ModDate)], ['PDF version', String(i.PDFFormatVersion ?? '')],
    ['Encrypted', i.EncryptFilterName ? 'Yes' : ''], ['Signed', signs.signed ? 'Carries a digital signature. It is not checked here.' : ''],
  ]);
  const js = new Map<string, unknown>();
  for (const [k, v] of (await doc.getJSActions().catch(() => null)) ?? []) js.set(String(k), v);
  const code = [...js.values()].flat().map(String).filter(Boolean);
  if (js.size || signs.js) {
    const auto = signs.auto || js.has('OpenAction');
    ctx.finding('danger', `This PDF contains JavaScript${auto ? ' set to run when the file opens' : ''}. It was not run.`);
    if (code.length) ctx.facts([['JavaScript', code.join('\n').slice(0, 1000)]]);
  }
  if (signs.launch) ctx.finding('danger', 'This PDF asks the reader to start another program or file. That was not allowed.');
  if (signs.submit) ctx.finding('warn', 'A form in this PDF sends what is typed into it to a server.');
  if (signs.media) ctx.finding('info', 'This PDF contains embedded video, sound or 3D content that is not played here.');
  if (files.length) ctx.finding(files.some((f) => /\.(exe|scr|js|vbs|bat|cmd|com|lnk|hta|ps1|jar|docm|xlsm|iso|img)$/i.test(f)) ? 'danger' : 'info', `${plural(files.length, 'file')} ${files.length === 1 ? 'is' : 'are'} attached inside this PDF: ${files.slice(0, 5).join(', ')}${files.length > 5 ? ' and more' : ''}.`);
}

export default render;
