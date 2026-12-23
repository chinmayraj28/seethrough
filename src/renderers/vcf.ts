import type { Renderer } from '../frame/contract';
import { url } from '../frame/kit';
import { h } from '../core/dom';
import { MB } from '../core/bytes';
import { contentLines, moment, pieces, unescape, type Line } from './lib/docs-lines';
import { blob, imageType, plural, unbase64 } from './lib/docs-media';
import './cards.css';

const KIND: Record<string, string> = { cell: 'Mobile', home: 'Home', work: 'Work', fax: 'Fax', pager: 'Pager', main: 'Main', other: 'Other', iphone: 'iPhone' };
const LABEL: Record<string, string> = { TEL: 'Phone', EMAIL: 'Email', ADR: 'Address', URL: 'Website', BDAY: 'Birthday', ANNIVERSARY: 'Anniversary', NOTE: 'Note', TITLE: 'Job', ROLE: 'Role', NICKNAME: 'Nickname', IMPP: 'Chat', CATEGORIES: 'Groups', GEO: 'Position', TZ: 'Time zone', 'X-SOCIALPROFILE': 'Profile', LANG: 'Language', GENDER: 'Gender' };

const render: Renderer = async (ctx) => {
  const cards: Line[][] = [];
  let now: Line[] | null = null;
  for (const l of contentLines(await ctx.text(128 * MB))) {
    if (l.name === 'BEGIN' && /^vcard$/i.test(l.value.trim())) { now = []; continue; }
    if (l.name === 'END') { if (now) cards.push(now); now = null; continue; }
    now?.push(l);
  }
  if (now?.length) cards.push(now);
  if (!cards.length) throw new Error('No contact cards were found in this file.');
  ctx.facts([['Contacts', cards.length.toLocaleString('en')], ['vCard version', cards[0]!.find((l) => l.name === 'VERSION')?.value ?? '']]);
  const list = h('div', { class: 'cards' });
  const name = (c: Line[]) => {
    const get = (n: string) => c.find((l) => l.name === n)?.value;
    const n = pieces(get('N') ?? '');
    return unescape(get('FN') ?? '') || [n[3], n[1], n[2], n[0], n[4]].filter(Boolean).join(' ') || pieces(get('ORG') ?? '').filter(Boolean).join(', ') || pieces(get('EMAIL') ?? '')[0] || 'No name';
  };
  const remote = new Set<string>();
  const card = (c: Line[]) => {
    const photo = c.find((l) => l.name === 'PHOTO' || l.name === 'LOGO');
    let pic: HTMLElement | null = null;
    if (photo) {
      const m = /^data:[^,]*;base64,(.*)$/s.exec(photo.value);
      if (/^https?:/i.test(photo.value)) { try { remote.add(new URL(photo.value).hostname); } catch { /* not an address */ } }
      else { const b = unbase64(m ? m[1]! : photo.value); const t = imageType(b); if (t) pic = h('img', { src: url(blob(b, t), ctx.signal), alt: '', loading: 'lazy' }); }
    }
    const org = c.find((l) => l.name === 'ORG');
    const rows = c.filter((l) => LABEL[l.name] && l.value.replace(/;/g, '').trim()).map((l) => {
      const own = l.group && c.find((x) => x.name === 'X-ABLABEL' && x.group === l.group)?.value.replace(/^_\$!<|>!\$_$/g, '');
      const kinds = (l.params.TYPE ?? '').toLowerCase().split(',').map((t) => KIND[t]).filter(Boolean);
      const v = l.name === 'ADR' ? pieces(l.value).filter(Boolean).join('\n') : l.name === 'BDAY' || l.name === 'ANNIVERSARY' ? moment(l)?.text.replace(/^\w+, /, '') ?? unescape(l.value) : unescape(l.value).replace(/^(tel|geo|x-apple):/i, '');
      return h('div', null, h('dt', null, own || [LABEL[l.name], kinds.length ? `(${kinds.join(', ').toLowerCase()})` : ''].join(' ').trim()), h('dd', null, v));
    });
    return h('article', { class: 'card' }, h('header', null, pic, h('div', null, h('h2', null, name(c)), org ? h('p', { class: 'dim' }, pieces(org.value).filter(Boolean).join(', ')) : null)), h('dl', null, rows));
  };
  const find = h('input', { class: 'field', type: 'search', placeholder: 'Filter contacts', 'aria-label': 'Filter contacts' });
  const text = cards.map((c) => c.filter((l) => l.name !== 'PHOTO').map((l) => l.value).join(' ').toLowerCase());
  const more = h('p', { class: 'dim cards-more' });
  const paint = () => {
    const q = find.value.trim().toLowerCase();
    const hit = cards.filter((_, i) => !q || text[i]!.includes(q));
    list.replaceChildren(...hit.slice(0, 500).map(card));
    more.textContent = hit.length > 500 ? `Showing 500 of ${hit.length.toLocaleString('en')}. Filter to see others.` : hit.length ? '' : 'No contact matches.';
  };
  find.oninput = paint;
  paint();
  if (remote.size) ctx.finding('warn', `A contact photo is on a server (${[...remote].slice(0, 3).join(', ')}). It was not loaded.`);
  if (cards.length > 1) ctx.root.append(h('div', { class: 'tools' }, find, h('span', { class: 'dim' }, plural(cards.length, 'contact'))));
  ctx.root.append(list, more);
};
export default render;
