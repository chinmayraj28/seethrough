import type { Renderer } from '../frame/contract';
import { size } from '../core/bytes';
import { h } from '../core/dom';
import { num } from './lib/data-bin';
import { container, cutShort, partitions, type Part } from './lib/data-disk';
import { doc, kv, sect, table as grid } from './lib/data-ui';

const render: Renderer = async (ctx) => {
  if (ctx.file.size < 512 && !/^# Disk Desc/i.test(await ctx.file.slice(0, 20).text())) throw new Error('This file is too short to be a disk image.');
  const d = await container(ctx.file);
  let parts: Part[] = d.parts ?? [], table = '', id = '', why = d.why ?? '';
  if (d.read) try {
    const p = await partitions(d.read, d.size);
    ({ table, id } = p);
    parts = p.parts;
    if (!parts.length) why = 'No partition table or file system was found on this disk.';
    if (!d.raw && cutShort()) ctx.finding('warn', 'This image is cut short, so part of the disk is missing.');
    if (p.odd) ctx.finding('warn', p.odd);
  } catch (e) { why = (e as Error).message; }
  if (d.raw && !parts.length && d.format.startsWith('Plain')) throw new Error(ctx.ext === 'dmg' ? 'The end of this Apple disk image is missing or damaged, and that is where its index is.' : 'No partition table or file system was found in this disk image.');
  const name = parts.find((p) => p.name)?.name ?? '';
  ctx.facts([['Format', d.format], ['Disk size', size(d.size)], ['Name', name], ['Partition table', table], ['Parts', parts.length ? num(parts.length) : ''], ...d.rows.filter(([, v]) => v).slice(0, 8)]);
  if (parts.some((p) => /BitLocker|LUKS/.test(p.fs))) ctx.finding('info', 'A part of this disk is encrypted, so its files cannot be read without the key.');
  const total = Math.max(d.size, ...parts.map((p) => p.at + p.size)) || 1;
  const child = (p: Part) => !!(p.open || (d.raw && p.size && p.at + p.size <= ctx.file.size && !(p.at === 0 && p.size === d.size)));
  const open = (p: Part, b: HTMLButtonElement) => async () => {
    b.disabled = true;
    try { ctx.openChild(`${(p.name || p.label).replace(/[^\w.-]+/g, '_').slice(0, 60) || 'part'}.${p.fs.startsWith('ISO') ? 'iso' : 'img'}`, p.open ? await p.open() : ctx.file.slice(p.at, p.at + p.size)); } catch (e) { b.after(h('span', { class: 'dim' }, ` ${(e as Error).message}`)); }
    b.disabled = false;
  };
  // Apple images list every scrap of the partition table as a part. Those go in one table.
  const small = d.parts ? parts.filter((p) => !p.fs) : [];
  if (small.length < parts.length) parts = parts.filter((p) => !small.includes(p)); else small.length = 0;
  const cards = parts.map((p, i) => {
    const b = h('button', { class: 'btn' }, 'Open this part');
    b.onclick = open(p, b);
    const s = sect(p.name ? `${p.label}: ${p.name}` : p.label, kv([['File system', p.fs || 'None found'], ['Marked as', p.kind], ['Size', `${size(p.size)} (${num(p.size)} bytes)`], ['Starts at', `byte ${num(p.at)}`], ...p.rows.filter(([k]) => k !== 'Size')]), child(p) && b);
    s.id = `part-${i}`;
    return s;
  });
  const strip = parts.length > 1 && h('div', { class: 'dv-parts', role: 'group', 'aria-label': 'Parts of the disk in order' }, parts.map((p, i) => {
    const b = h('button', { title: `${p.label}, ${size(p.size)}`, onclick: () => cards[i]!.scrollIntoView({ block: 'start' }) }, p.label);
    // Small parts are drawn wider than they are, so they can be seen and pressed.
    b.style.flexGrow = String(Math.max(0.04, p.size / total));
    return b;
  }));
  ctx.root.append(doc(strip || null, sect('Disk image', kv([['Format', d.format], ['Disk size', `${size(d.size)} (${num(d.size)} bytes)`], ['Stored in', size(ctx.file.size)], ['Partition table', table], ['Disk id', id], ...d.rows]), why !== '' && h('p', { class: 'dim' }, why)), ...cards, small.length > 0 && sect('Other parts', grid(['Part', 'Starts at', 'Bytes'], small.map((p) => [p.label, num(p.at), num(p.size)]), [1, 2]))));
};

export default render;
