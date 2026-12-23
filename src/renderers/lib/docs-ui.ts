import { h } from '../../core/dom';
import './docs.css';

export interface Mark { title: string; depth: number; go: () => void }

/** A list of headings beside the content, with its on/off button. Covers the content on small screens. */
export function contents(marks: Mark[], label = 'Contents'): { button: HTMLButtonElement; side: HTMLElement; current(i: number): void } {
  const links = marks.slice(0, 5000).map((m) => {
    const b = h('button', { class: 'mark', onclick: () => { m.go(); if (innerWidth < 760) set(false); } }, m.title.trim() || 'Untitled');
    b.style.paddingLeft = `${16 + Math.min(6, m.depth) * 14}px`;
    return b;
  });
  const side = h('nav', { class: 'side', 'aria-label': label, hidden: true }, links);
  const button = h('button', { class: 'btn', 'aria-pressed': 'false', onclick: () => set(!!side.hidden) }, label);
  const set = (on: boolean) => {
    side.hidden = !on;
    button.setAttribute('aria-pressed', String(on));
    if (on) side.querySelector('[aria-current]')?.scrollIntoView({ block: 'nearest' });
  };
  if (innerWidth > 1000 && marks.length > 1) set(true);
  button.hidden = marks.length < 2;
  return {
    button, side,
    current: (i) => links.forEach((l, j) => { if (i === j) { l.setAttribute('aria-current', 'true'); if (!side.hidden) l.scrollIntoView({ block: 'nearest' }); } else l.removeAttribute('aria-current'); }),
  };
}

export interface Chapter { title: string; show: () => Node | Promise<Node> }

/** Chapter by chapter reading, shared by every kind of book. */
export function book(root: HTMLElement, chapters: Chapter[], toc: { title: string; depth: number; chapter: number; anchor?: string }[]): { open(i: number, anchor?: string): Promise<void> } {
  const body = h('div', { class: 'book-body', tabindex: 0, role: 'region', 'aria-label': 'Chapter' });
  const where = h('span', { class: 'dim', 'aria-live': 'polite' });
  let now = -1;
  const open = async (i: number, anchor?: string) => {
    if (i < 0 || i >= chapters.length) return;
    if (i !== now) {
      now = i;
      let node: Node;
      try { node = await chapters[i]!.show(); } catch (e) { node = h('p', { class: 'sheet' }, e instanceof Error ? e.message : 'This chapter could not be read.'); }
      if (now !== i) return;
      body.replaceChildren(node);
      body.scrollTop = 0;
    }
    prev.disabled = i === 0;
    next.disabled = i === chapters.length - 1;
    where.textContent = `${i + 1} of ${chapters.length}`;
    let mark = -1;
    toc.forEach((t, j) => { if (t.chapter <= i && (mark < 0 || t.chapter > toc[mark]!.chapter || (anchor !== undefined && t.chapter === i && t.anchor === anchor))) mark = j; });
    list.current(mark);
    if (anchor) (find(body, anchor))?.scrollIntoView();
  };
  const list = contents(toc.map((t) => ({ title: t.title, depth: t.depth, go: () => void open(t.chapter, t.anchor) })));
  const prev = h('button', { class: 'btn', onclick: () => void open(now - 1) }, 'Previous');
  const next = h('button', { class: 'btn', onclick: () => void open(now + 1) }, 'Next');
  root.addEventListener('keydown', (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey || (e.target as HTMLElement).localName === 'input') return;
    if (e.key === 'ArrowLeft') void open(now - 1); else if (e.key === 'ArrowRight') void open(now + 1);
  });
  root.append(h('div', { class: 'split' }, h('div', { class: 'tools' }, list.button, prev, next, where), h('div', { class: 'with-side' }, list.side, body)));
  return { open };
}

function find(body: HTMLElement, id: string): Element | undefined {
  for (const r of [body, ...[...body.querySelectorAll('*')].map((e) => e.shadowRoot).filter((x) => x !== null)]) {
    for (const e of r.querySelectorAll('[id], [name]')) if (e.id === id || e.getAttribute('name') === id) return e;
  }
  return undefined;
}
