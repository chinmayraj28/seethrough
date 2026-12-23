import type { Renderer } from '../frame/contract';
import { h } from '../core/dom';
import { utf16 } from './lib/data-bin';
import { readLnk, risky } from './lib/data-lnk';
import { bplist } from './lib/data-packed';
import { parsePlist } from './lib/data-xml';
import { copyButton, doc, kv, mono, sect } from './lib/data-ui';

const render: Renderer = async (ctx) => {
  const b = await ctx.bytes(16 << 20);
  const show = (title: string, target: string, ...rest: (Node | false)[]) => ctx.root.append(doc(sect(title, h('p', { class: 'mono dv-target' }, target || 'Nothing'), h('p', { class: 'dim' }, 'Nothing here opens it. Check the address before you use it.'), target !== '' && copyButton('Copy', () => target)), ...rest));
  /** An address that is not a web page can start programs or reach other computers. */
  const web = (url: string) => {
    let u: URL | null = null;
    try { u = new URL(url); } catch { /* not an address */ }
    if (!u) { ctx.finding('warn', 'The address in this shortcut is not a valid web address.'); return []; }
    if (u.protocol === 'file:' && u.host) ctx.finding('danger', `Opening this contacts the computer "${u.host}", which can reveal your Windows sign-in to it.`);
    else if (!/^(https?|mailto|ftp):$/.test(u.protocol)) ctx.finding('danger', `This opens "${u.protocol}" instead of a web page, which can start a program on the computer.`);
    if (u.username) ctx.finding('warn', `The real site is ${u.host}. The part before the @ is only there to look like an address.`);
    if (/(^|\.)xn--/.test(u.host)) ctx.finding('warn', `The site name ${u.host} uses special letters that can imitate another name.`);
    return [['Site', u.host], ['Kind', u.protocol.slice(0, -1)]] as [string, string][];
  };
  if (b[0] === 0x4c && b[1] === 0 && b[2] === 0) {
    const l = readLnk(b), full = `${l.target}${l.args ? ` ${l.args.trim()}` : ''}`;
    ctx.facts([['Target', l.target], ['Arguments', l.args.trim().slice(0, 500)], ['Icon', l.icon], ...l.extra.flatMap((x) => x.rows).filter(([k]) => k === 'Computer name')]);
    if (l.runs) ctx.finding('danger', `Opening this shortcut runs ${l.runs}, which can be used to run hidden commands. Do not open it unless you know who made it.`);
    if (/^\\\\/.test(l.target) || /^\\\\/.test(l.icon)) ctx.finding('danger', 'This shortcut reaches for another computer, even when a folder just shows its icon. That can reveal your Windows sign-in.');
    if (/\s{20,}/.test(l.args)) ctx.finding('danger', 'The arguments are padded with blank space, a trick to hide a command in the Properties window.');
    if (l.icon && l.runs && /\.(pdf|docx?|xlsx?|jpe?g|png)|acro|winword|excel|imageres|shell32/i.test(l.icon)) ctx.finding('warn', 'The icon makes this shortcut look like a document or folder.');
    show('Opens', full, sect('Shortcut', kv([['Program or file', mono(l.target)], ['Arguments', l.args && mono(l.args.trim())], ['Starts in', l.folder], ['Icon', l.icon], ['Description', l.about], ...l.rows])), ...l.extra.filter((x) => x.rows.some(([, v]) => v)).map((x) => sect(x.title, kv(x.rows))));
    return;
  }
  let url = '', rows: [string, string][] = [];
  const head = b.subarray(0, 6);
  if (String.fromCharCode(...head) === 'bplist') { const v = bplist(b); url = v instanceof Map ? String(v.get('URL') ?? '') : ''; } else {
    const text = head[0] === 0xff && head[1] === 0xfe ? utf16(b.subarray(2)) : await ctx.text();
    if (/^\s*(<\?xml|<!DOCTYPE plist|<plist)/.test(text)) { const v = parsePlist(text); url = v instanceof Map ? String(v.get('URL') ?? '') : ''; } else {
      const all = [...text.matchAll(/^\s*([\w.]+)\s*=\s*(.*?)\s*$/gm)].map((m): [string, string] => [m[1]!, m[2]!]);
      if (!all.length || !/^\s*\[/m.test(text)) throw new Error('No address was found in this shortcut.');
      url = all.find(([k]) => k.toLowerCase() === 'url')?.[1] ?? '';
      const icon = all.find(([k]) => k.toLowerCase() === 'iconfile')?.[1] ?? '';
      if (/^(\\\\|file:\/\/[^/])/.test(icon)) ctx.finding('danger', 'The icon is loaded from another computer as soon as a folder shows it. That can reveal your Windows sign-in.');
      rows = all.filter(([k]) => k.toLowerCase() !== 'url').slice(0, 200);
    }
  }
  if (!url) throw new Error('No address was found in this shortcut.');
  if (risky(url)) ctx.finding('danger', `Opening this shortcut runs ${risky(url)}.`);
  const more = web(url);
  ctx.facts([['Address', url.slice(0, 1000)], ...more]);
  show('Opens', url, more.length > 0 && sect('Address', kv(more)), rows.length > 0 && sect('Other settings', kv(rows)));
};

export default render;
