import type { Renderer } from '../frame/contract';
import { h } from '../core/dom';
import { MB } from '../core/bytes';
import { contentLines, moment, repeats, unescape, type Line, type Moment } from './lib/docs-lines';
import { plural } from './lib/docs-media';
import './cards.css';

interface Item { kind: string; lines: Line[]; alarms: number; start?: Moment; end?: Moment }

const render: Renderer = async (ctx) => {
  const lines = contentLines(await ctx.text(128 * MB));
  const items: Item[] = [];
  const stack: string[] = [];
  let now: Item | null = null;
  let cal = '';
  for (const l of lines) {
    if (l.name === 'BEGIN') {
      const k = l.value.trim().toUpperCase();
      stack.push(k);
      if (/^V(EVENT|TODO|JOURNAL)$/.test(k)) { now = { kind: k, lines: [], alarms: 0 }; items.push(now); }
      if (k === 'VALARM' && now) now.alarms++;
      if (items.length > 200_000) break;
      continue;
    }
    if (l.name === 'END') { const k = stack.pop(); if (k && now?.kind === k) now = null; continue; }
    if (now && stack.at(-1) === now.kind) now.lines.push(l);
    else if (stack.at(-1) === 'VCALENDAR') { if (l.name === 'X-WR-CALNAME') cal = unescape(l.value); if (l.name === 'METHOD') ctx.facts([['Purpose', { REQUEST: 'Invitation', CANCEL: 'Cancellation', REPLY: 'Reply to an invitation', PUBLISH: 'Published calendar' }[l.value.trim().toUpperCase()] ?? l.value]]); if (l.name === 'PRODID') ctx.facts([['Written with', l.value]]); }
  }
  if (!lines.some((l) => l.name === 'BEGIN' && /^VCALENDAR$/i.test(l.value.trim()))) throw new Error('This file has no calendar in it.');
  for (const e of items) {
    e.start = moment(e.lines.find((l) => l.name === 'DTSTART') ?? e.lines.find((l) => l.name === 'DUE'));
    e.end = moment(e.lines.find((l) => l.name === 'DTEND'));
  }
  items.sort((a, b) => +(a.start?.date ?? 8e15) - +(b.start?.date ?? 8e15));
  const first = items.find((e) => e.start)?.start, last = items.findLast((e) => e.start)?.start;
  ctx.facts([['Calendar', cal], ['Entries', items.length.toLocaleString('en')], ['First', first?.text ?? ''], ['Last', items.length > 1 ? last?.text ?? '' : '']]);

  const range = (e: Item): string => {
    const { start: s, end } = e;
    if (!s) return 'No date';
    // An all-day event ends at the start of the day after.
    const z = end?.allDay ? { ...end, date: new Date(+end.date - 864e5) } : end;
    if (!z || +z.date <= +s.date) return s.text;
    const day = (d: Date) => d.toISOString().slice(0, 10);
    const same = day(z.date) === day(s.date);
    if (s.allDay) return same ? s.text : `${s.text} to ${z.date.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })}`;
    return same ? `${s.text} to ${z.date.toISOString().slice(11, 16)}` : `${s.text} to ${z.text}`;
  };
  const person = (l: Line) => l.params.CN || l.value.replace(/^mailto:/i, '');
  const card = (e: Item) => {
    const get = (n: string) => { const l = e.lines.find((x) => x.name === n); return l ? unescape(l.value) : ''; };
    const guests = e.lines.filter((l) => l.name === 'ATTENDEE');
    const said: Record<string, string> = { ACCEPTED: 'yes', DECLINED: 'no', TENTATIVE: 'maybe' };
    const org = e.lines.find((l) => l.name === 'ORGANIZER');
    const rule = e.lines.find((l) => l.name === 'RRULE');
    const local = e.start && !e.start.allDay && e.start.zone === 'UTC' ? e.start.date.toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' }) : '';
    const desc = get('DESCRIPTION').replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '');
    const row = (k: string, v: string) => (v ? h('div', null, h('dt', null, k), h('dd', null, v.slice(0, 5000))) : null);
    return h('article', { class: 'card' },
      h('header', null, h('div', null, h('h2', null, get('SUMMARY') || (e.kind === 'VTODO' ? 'Untitled task' : 'Untitled event')),
        h('p', null, `${e.kind === 'VTODO' ? 'Task, due ' : ''}${range(e)}${e.start?.zone ? ` (${e.start.zone})` : ''}`))),
      h('dl', null, row('Your time', local), row('Repeats', rule ? repeats(rule.value) || rule.value : ''), row('Where', get('LOCATION')), row('Status', { CANCELLED: 'Cancelled', TENTATIVE: 'Tentative', COMPLETED: 'Done' }[get('STATUS').toUpperCase()] ?? ''),
        row('Organiser', org ? person(org) : ''), row('Guests', guests.slice(0, 100).map((g) => person(g) + (said[g.params.PARTSTAT?.toUpperCase() ?? ''] ? ` (${said[g.params.PARTSTAT!.toUpperCase()]})` : '')).join(', ')),
        row('Link', get('URL')), row('Reminders', e.alarms ? plural(e.alarms, 'reminder') : ''), row('Attached', e.lines.filter((l) => l.name === 'ATTACH').map((l) => l.params.FILENAME || (l.value.length < 300 ? l.value : 'a file inside the calendar')).join('\n')), row('Notes', desc)));
  };
  const list = h('div', { class: 'cards wide' });
  const find = h('input', { class: 'field', type: 'search', placeholder: 'Filter entries', 'aria-label': 'Filter entries' });
  const more = h('p', { class: 'dim cards-more' });
  const paint = () => {
    const q = find.value.trim().toLowerCase();
    const hit = items.filter((e) => !q || e.lines.some((l) => /^(SUMMARY|LOCATION|DESCRIPTION|ATTENDEE|ORGANIZER)$/.test(l.name) && (l.value + (l.params.CN ?? '')).toLowerCase().includes(q)) || e.start?.text.toLowerCase().includes(q));
    let year = 0;
    list.replaceChildren(...hit.slice(0, 500).flatMap((e) => {
      const y = e.start?.date.getUTCFullYear() ?? 0;
      const head = y !== year && items.length > 5 ? [h('h3', { class: 'cards-year' }, y || 'No date')] : [];
      year = y;
      return [...head, card(e)];
    }));
    more.textContent = hit.length > 500 ? `Showing 500 of ${hit.length.toLocaleString('en')}. Filter to see others.` : hit.length ? '' : items.length ? 'No entry matches.' : 'This calendar is empty.';
  };
  find.oninput = paint;
  paint();
  if (items.length > 1) ctx.root.append(h('div', { class: 'tools' }, find, h('span', { class: 'dim' }, plural(items.length, 'entry', 'entries'))));
  ctx.root.append(list, more);
};
export default render;
