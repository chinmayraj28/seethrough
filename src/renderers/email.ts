import type { Address } from 'postal-mime';
import type { Ctx, Renderer } from '../frame/contract';
import { h } from '../core/dom';
import { MB, size } from '../core/bytes';
import { blob, dataUrl, imageType, plural, tick } from './lib/docs-media';
import { page, report } from './lib/docs-page';
import { headEnd, headers, splitMbox, unquoteFrom } from './lib/docs-mime';
import { parseMsg, type Message, type Person } from './lib/docs-msg';
import { liar, site } from './lib/docs-links';
import './email.css';

const render: Renderer = async (ctx) => {
  const b = await ctx.bytes();
  if (ctx.format.id === 'mbox') return mailbox(ctx, b);
  const m = ctx.format.id === 'msg' ? parseMsg(b) : await parseEml(b);
  ctx.root.append(show(ctx, m, true));
};

async function parseEml(b: Uint8Array): Promise<Message> {
  const { default: PostalMime } = await import('postal-mime');
  const e = await PostalMime.parse(b, { maxNestingDepth: 60, forceRfc822Attachments: true }).catch(() => null);
  if (!e || (!e.headers.length && !e.text && !e.html)) throw new Error('This is not a readable email. It has no headers and no text.');
  if (!e.headers.some((x) => /^(from|to|subject|date|received|message-id|mime-version)$/.test(x.key))) throw new Error('This is not a readable email. The sender, subject and date are all missing.');
  const flat = (a: Address | Address[] | undefined): Person[] => (a ? [a].flat() : []).flatMap((x) => ('group' in x && x.group ? x.group : [{ name: x.name, address: x.address ?? '' }]));
  return {
    from: flat(e.from)[0], to: flat(e.to), cc: flat(e.cc), bcc: flat(e.bcc), replyTo: flat(e.replyTo),
    subject: e.subject ?? '', date: e.date ?? '', headers: e.headerLines.map((x) => x.line).join('\n'), html: e.html, text: e.text,
    files: e.attachments.map((a, i) => ({
      name: a.filename || (a.mimeType === 'message/rfc822' ? 'message.eml' : `part ${i + 1}${/^image\/(\w+)$/.exec(a.mimeType) ? `.${a.mimeType.slice(6)}` : ''}`),
      type: a.mimeType, cid: a.contentId?.replace(/^<|>$/g, ''),
      bytes: typeof a.content === 'string' ? new TextEncoder().encode(a.content) : new Uint8Array(a.content),
    })),
  };
}

const RISKY = /\.(exe|scr|js|jse|vbs|vbe|wsf|bat|cmd|com|pif|lnk|hta|ps1|jar|msi|docm|xlsm|pptm|iso|img|vhd|chm|reg|url|appx)$/i;
const who = (p: Person | undefined) => (!p ? 'Unknown sender' : p.name && p.address && p.name !== p.address ? `${p.name} <${p.address}>` : p.address || p.name || 'Unknown sender');
const when = (s: string) => { const d = new Date(s); return Number.isNaN(+d) ? s : d.toLocaleString('en-GB', { dateStyle: 'full', timeStyle: 'short' }); };

function show(ctx: Ctx, m: Message, alone: boolean): HTMLElement {
  const used = new Set<string>();
  const byCid = new Map(m.files.filter((f) => f.cid).map((f) => [f.cid!.toLowerCase(), f]));
  const resolve = (ref: string) => {
    if (!/^cid:/i.test(ref)) return undefined;
    let id = ref.slice(4);
    try { id = decodeURIComponent(id); } catch { /* keep it */ }
    const f = byCid.get(id.toLowerCase());
    const t = f && imageType(f.bytes);
    if (!f || !t) return undefined;
    used.add(f.cid!);
    return dataUrl(f.bytes, t);
  };
  const body = h('div', { class: 'mail-body' });
  const web = m.html ? page(m.html, resolve, 'body{margin:16px;font:15px/1.5 Arial,Helvetica,sans-serif;overflow-wrap:anywhere}img{max-width:100%;height:auto}') : null;
  if (web) report(ctx, web.kept, 'message');
  for (const l of web?.kept.links ?? []) {
    const lie = liar(l.text, l.href);
    if (lie) ctx.finding('danger', `A link says ${lie.shown} but opens ${lie.real}.`);
    else if (/^https?:\/\/(\d+\.){3}\d+|^https?:\/\/[^/]*xn--/i.test(l.href)) ctx.finding('warn', `A link opens an unusual address: ${l.href.slice(0, 100)}`);
  }
  if (m.from?.name && m.from.address) {
    const said = /[\w.+-]+@([\w-]+\.[\w.-]+)/.exec(m.from.name);
    if (said && site(said[1]!) !== site(m.from.address.split('@')[1] ?? '')) ctx.finding('danger', `The sender is shown as ${said[0]}, but the message comes from ${m.from.address}.`);
  }
  const back = m.replyTo[0]?.address;
  if (back && m.from?.address && site(back.split('@')[1] ?? '') !== site(m.from.address.split('@')[1] ?? '')) ctx.finding('warn', `Replies go to ${back}, not to the sender's own address.`);
  for (const f of m.files) if (RISKY.test(f.name)) ctx.finding('danger', `The attachment ${f.name} is a kind of file that can run code.`);

  const plain = () => h('pre', { class: 'mail-text' }, m.text?.trim() ? m.text : 'This message has no text.');
  const asHtml = h('button', { class: 'btn', onclick: () => set(true) }, 'Formatted');
  const asText = h('button', { class: 'btn', onclick: () => set(false) }, 'Plain text');
  const set = (on: boolean) => {
    asHtml.setAttribute('aria-pressed', String(on));
    asText.setAttribute('aria-pressed', String(!on));
    body.replaceChildren(on && web ? web.frame : plain());
  };
  const both = !!web && !!m.text?.trim();
  const rest = m.files.filter((f) => !f.cid || !used.has(f.cid));
  const auth = headers(m.headers).get('authentication-results') ?? '';
  const marks = ['spf', 'dkim', 'dmarc'].map((k) => [k.toUpperCase(), new RegExp(`\\b${k}=(\\w+)`, 'i').exec(auth)?.[1]] as const).filter((x) => x[1]);
  if (alone) {
    ctx.facts([['From', who(m.from)], ['Date', m.date], ['Attachments', m.files.length || ''], ['Reply to', m.replyTo.map(who).join(', ')],
      ['Sender checks', marks.map(([k, v]) => `${k} ${v}`).join(', ')], ['Mail program', headers(m.headers).get('x-mailer') ?? headers(m.headers).get('user-agent') ?? '']]);
    if (marks.some((x) => x[1] === 'fail')) ctx.finding('warn', `The receiving server recorded a failed sender check (${marks.filter((x) => x[1] === 'fail').map((x) => x[0]).join(', ')}).`);
  }
  const line = (k: string, p: Person[]) => (p.length ? h('div', null, h('dt', null, k), h('dd', null, p.slice(0, 50).map(who).join(', ') + (p.length > 50 ? ` and ${p.length - 50} more` : ''))) : null);
  if (web || m.text || !m.rtf) set(!!web);
  else void import('./lib/docs-rtf').then(async ({ parseRtf }) => {
    const { rtfView } = await import('./lib/docs-rtfview');
    await import('./lib/docs-text.css');
    body.replaceChildren(rtfView(parseRtf(m.rtf!), ctx.signal));
  }).catch(() => body.replaceChildren(plain()));
  return h('div', { class: 'mail' },
    h('header', { class: 'mail-head' },
      h('h1', null, m.subject || 'No subject'),
      h('dl', null, line('From', m.from ? [m.from] : []), line('To', m.to), line('Cc', m.cc), line('Bcc', m.bcc), m.date ? h('div', null, h('dt', null, 'Date'), h('dd', null, when(m.date))) : null),
      rest.length ? h('ul', { class: 'mail-files', 'aria-label': 'Attachments' }, rest.slice(0, 200).map((f) => h('li', null, h('button', { class: 'btn', onclick: () => ctx.openChild(f.name, blob(f.bytes, f.type || undefined)) }, f.name, h('span', { class: 'dim' }, ` ${size(f.bytes.length)}`))))) : null,
      both || m.headers ? h('div', { class: 'mail-switch' }, both ? [asHtml, asText] : null, m.headers ? h('details', null, h('summary', null, 'All headers'), h('pre', null, m.headers.slice(0, 100_000))) : null) : null),
    body);
}

async function mailbox(ctx: Ctx, b: Uint8Array) {
  const all = splitMbox(b);
  if (!all.length) throw new Error('No messages were found. A mailbox file starts each message with a line that begins "From ".');
  const { decodeWords } = await import('postal-mime');
  ctx.facts([['Messages', all.length.toLocaleString('en')]]);
  const rows: { subject: string; from: string; date: string }[] = [];
  for (let i = 0; i < all.length; i++) {
    const [a, z] = all[i]!;
    const top = b.subarray(a, Math.min(z, a + 64 * 1024));
    const hs = headers(new TextDecoder().decode(top.subarray(0, headEnd(top)[0])));
    const d = new Date(hs.get('date') ?? '');
    rows.push({ subject: decodeWords(hs.get('subject') ?? '') || 'No subject', from: decodeWords(hs.get('from') ?? '').replace(/\s*<.*>$/, '').replace(/^"|"$/g, '') || 'Unknown sender', date: Number.isNaN(+d) ? '' : d.toISOString().slice(0, 10) });
    if (i % 2000 === 1999) await tick();
    if (ctx.signal.aborted) return;
  }
  const view = h('div', { class: 'mbox-view' });
  const list = h('div', { class: 'mbox-list', role: 'listbox', 'aria-label': 'Messages', tabindex: 0 });
  const box = h('div', { class: 'mbox' }, list, view);
  const find = h('input', { class: 'field', type: 'search', placeholder: 'Filter by sender or subject', 'aria-label': 'Filter messages' });
  let now = -1;
  let shown: number[] = [];
  const LIMIT = 500;
  const paint = () => {
    const q = find.value.toLowerCase();
    const hit = rows.map((_, i) => i).filter((i) => !q || `${rows[i]!.subject} ${rows[i]!.from}`.toLowerCase().includes(q));
    shown = hit.slice(0, LIMIT);
    list.replaceChildren(...shown.map((i) => h('button', { class: 'mbox-row', role: 'option', 'aria-selected': String(i === now), 'data-i': i, onclick: () => void open(i) },
      h('span', { class: 'mbox-from' }, rows[i]!.from), h('span', { class: 'dim' }, rows[i]!.date), h('span', { class: 'mbox-sub' }, rows[i]!.subject))),
    ...(hit.length > LIMIT ? [h('p', { class: 'dim mbox-more' }, `Showing ${LIMIT} of ${hit.length.toLocaleString('en')}. Filter to see others.`)] : hit.length ? [] : [h('p', { class: 'dim mbox-more' }, 'No message matches.')]));
  };
  const open = async (i: number, focus = true) => {
    now = i;
    for (const e of list.children) e.setAttribute('aria-selected', String((e as HTMLElement).dataset.i === String(i)));
    const [a, z] = all[i]!;
    if (z - a > 100 * MB) { view.replaceChildren(h('p', { class: 'mbox-more' }, `This message is ${size(z - a)}, which is too large to show.`)); return; }
    try {
      const m = await parseEml(unquoteFrom(b.subarray(a, z)));
      if (now === i) view.replaceChildren(h('button', { class: 'btn mbox-back', onclick: () => box.classList.remove('reading') }, 'All messages'), show(ctx, m, false));
    } catch (e) { view.replaceChildren(h('p', { class: 'mbox-more' }, (e as Error).message)); }
    if (focus) box.classList.add('reading');
  };
  list.addEventListener('keydown', (e) => {
    const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (!step) return;
    e.preventDefault();
    const n = shown[shown.indexOf(now) + step];
    if (n !== undefined) { void open(n); list.querySelector<HTMLElement>(`[data-i="${n}"]`)?.focus(); }
  });
  find.oninput = paint;
  paint();
  ctx.root.append(h('div', { class: 'split' }, h('div', { class: 'tools' }, find, h('span', { class: 'dim' }, plural(all.length, 'message'))), box));
  await open(0, false);
}

export default render;
