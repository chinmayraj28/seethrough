import type { Renderer } from '../frame/contract';
import { h } from '../core/dom';
import { openArchive, type Entry } from './lib/unpack';
import { baseName, blob, imageType } from './lib/docs-media';
import { all, parseXml } from './lib/docs-xml';
import './comic.css';

const render: Renderer = async (ctx) => {
  const { entries } = await openArchive(await ctx.bytes(1024 * 1024 * 1024), ctx.name);
  const by = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });
  const pages = entries.filter((e) => !e.dir && /\.(jpe?g|png|gif|webp|avif|bmp|jfif)$/i.test(e.path) && !/(^|\/)(__MACOSX\/|\.)/.test(e.path)).sort((a, b) => by.compare(a.path, b.path));
  if (!pages.length) throw new Error('There are no pictures in this comic.');
  if (pages.some((p) => p.locked)) throw new Error('This comic is locked with a password.');
  const facts: [string, string | number][] = [['Pages', pages.length]];
  const about = entries.find((e) => /(^|\/)ComicInfo\.xml$/i.test(e.path));
  let right = false;
  if (about) try {
    const d = parseXml(new TextDecoder().decode(await about.read()));
    const t = (n: string) => all(d, n)[0]?.textContent?.trim() ?? '';
    facts.push(['Series', [t('Series'), t('Number') && `number ${t('Number')}`].filter(Boolean).join(', ')], ['Title', t('Title')], ['Writer', t('Writer')], ['Artist', t('Penciller')], ['Publisher', t('Publisher')], ['Year', t('Year')], ['Summary', t('Summary')]);
    right = /YesAndRightToLeft/i.test(t('Manga'));
    if (right) facts.push(['Reading order', 'Right to left']);
  } catch { /* extra information only */ }
  ctx.facts(facts);

  const scroll = h('div', { class: 'comic', tabindex: 0, role: 'region', 'aria-label': 'Pages' });
  const boxes = pages.map((p, i) => h('div', { class: 'comic-page', 'data-n': i, title: baseName(p.path) }));
  scroll.append(...boxes);
  const live = new Map<number, string>();
  const drop = (i: number) => { URL.revokeObjectURL(live.get(i)!); live.delete(i); boxes[i]!.replaceChildren(); };
  const load = async (i: number, e: Entry) => {
    if (live.has(i)) return;
    live.set(i, '');
    try {
      const b = await e.read();
      const u = URL.createObjectURL(blob(b, imageType(b) || 'image/jpeg'));
      if (ctx.signal.aborted || !live.has(i)) { URL.revokeObjectURL(u); return; }
      live.set(i, u);
      const img = h('img', { src: u, alt: `Page ${i + 1}` });
      img.onload = () => { boxes[i]!.style.aspectRatio = `${img.naturalWidth} / ${img.naturalHeight}`; boxes[i]!.style.setProperty('--r', String(img.naturalWidth / img.naturalHeight)); };
      img.onerror = () => boxes[i]!.replaceChildren(h('p', null, `Page ${i + 1} is damaged.`));
      boxes[i]!.replaceChildren(img);
    } catch (err) { boxes[i]!.replaceChildren(h('p', null, err instanceof Error ? err.message : `Page ${i + 1} could not be read.`)); }
  };
  const no = h('input', { class: 'field mono comic-no', inputmode: 'numeric', value: 1, 'aria-label': 'Page number' });
  let now = 0;
  const go = (i: number) => { if (i >= 0 && i < boxes.length) scroll.scrollTop = boxes[i]!.offsetTop - 8; };
  no.onkeydown = (e) => { if (e.key === 'Enter') go(parseInt(no.value, 10) - 1); };
  const see = new IntersectionObserver((list) => { for (const x of list) if (x.isIntersecting) { const i = +(x.target as HTMLElement).dataset.n!; void load(i, pages[i]!); for (const j of live.keys()) if (Math.abs(j - i) > 15 && live.get(j)) drop(j); } }, { root: scroll, rootMargin: '150% 0px' });
  boxes.forEach((b) => see.observe(b));
  scroll.addEventListener('scroll', () => {
    const y = scroll.scrollTop + scroll.clientHeight / 3;
    let lo = 0, hi = boxes.length - 1;
    while (lo < hi) { const m = (lo + hi + 1) >> 1; if (boxes[m]!.offsetTop <= y) lo = m; else hi = m - 1; }
    now = lo;
    if (document.activeElement !== no) no.value = String(lo + 1);
  }, { passive: true });
  const fit = h('button', { class: 'btn push', 'aria-pressed': 'false', onclick: () => { const i = now; const on = scroll.classList.toggle('whole'); fit.setAttribute('aria-pressed', String(on)); go(i); } }, 'Whole page');
  ctx.root.addEventListener('keydown', (e) => {
    if ((e.target as HTMLElement).localName === 'input' || e.metaKey || e.ctrlKey) return;
    const step = { ArrowRight: right ? -1 : 1, ArrowLeft: right ? 1 : -1 }[e.key];
    if (step) { e.preventDefault(); go(now + step); }
  });
  ctx.root.append(h('div', { class: 'split' }, h('div', { class: 'tools' },
    h('button', { class: 'btn', onclick: () => go(now - 1) }, 'Previous'), h('button', { class: 'btn', onclick: () => go(now + 1) }, 'Next'),
    no, h('span', { class: 'dim' }, `of ${pages.length}`), fit), scroll));
  ctx.signal.addEventListener('abort', () => { see.disconnect(); for (const u of live.values()) if (u) URL.revokeObjectURL(u); });
  await load(0, pages[0]!);
};
export default render;
