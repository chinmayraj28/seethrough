import type { Renderer } from '../frame/contract';
import { size, startsWith } from '../core/bytes';
import { h } from '../core/dom';
import { note } from '../frame/kit';
import { num, strings } from './lib/data-bin';
import { dex, javaClass, luac, pyc, wasm } from './lib/data-code';
import { elf, hx, macho, pe, type Prog } from './lib/data-exe';
import { tree } from './lib/data-tree';
import { dataTable, doc, finder, kv, picker, pre, sect, table, type Item } from './lib/data-ui';

function open(b: Uint8Array): (Prog & { tree?: unknown })[] {
  if (startsWith(b, 'MZ')) return [pe(b)];
  if (startsWith(b, '\x7fELF')) return [elf(b)];
  if (startsWith(b, '\0asm')) return [wasm(b)];
  if (startsWith(b, 'dex\n')) return [dex(b)];
  if (startsWith(b, '\x1bLua') || startsWith(b, '\x1bLJ')) return [luac(b)];
  // A Java class and a Mac program for several processors start alike. Java stores a version of 45 or more next.
  if (startsWith(b, [0xca, 0xfe, 0xba, 0xbe]) && (b[6]! << 8 | b[7]!) >= 45) return [javaClass(b)];
  if ([0xca, 0xcf, 0xce, 0xfe].includes(b[0]!) && (startsWith(b, [0xfe, 0xed, 0xfa], 1) || startsWith(b, [0xfa, 0xed, 0xfe], 1) || startsWith(b, [0xfe, 0xba], 1) || startsWith(b, [0xed, 0xfa], 1))) return macho(b);
  if (b[2] === 0x0d && b[3] === 0x0a) return [pyc(b)];
  throw new Error('This does not look like a program in a known format.');
}

const render: Renderer = async (ctx) => {
  const b = await ctx.bytes();
  if (b.length < 16) throw new Error('This file is too short to be a program.');
  let progs: (Prog & { tree?: unknown })[];
  try { progs = open(b); } catch (e) { throw e instanceof RangeError ? new Error('The header of this program is damaged.') : e; }
  const many = progs.length > 1;
  if (many) ctx.facts([['Kind', progs[0]!.kind], ['Processors', progs.map((p) => p.label).join(', ')], ...progs[0]!.facts.filter(([k]) => k !== 'Kind' && k !== 'Processor').map(([k, v]): [string, string] => {
    const all = progs.map((p) => p.facts.find((f) => f[0] === k)?.[1] ?? '');
    return [k, all.every((x) => x === v) ? v : progs.map((p, i) => `${p.label}: ${all[i]}`).join('; ')];
  })]);
  else ctx.facts(progs[0]!.facts.filter(([, v]) => v));
  const items: Item[] = [];
  for (const p of progs) {
    for (const [l, t] of p.notes) ctx.finding(l, t);
    const group = many ? p.label : p.kind;
    const add = (label: string, side: number | string, make: () => Node) => items.push({ label, side: side === '' ? '' : typeof side === 'number' ? num(side) : side, group, open: make });
    add('Overview', '', () => doc(sect(p.kind, kv(p.facts)), ...p.parts.filter((x) => x.rows.some(([, v]) => v)).map((x) => sect(x.title, kv(x.rows))), ...(p.text ?? []).map((x) => sect(x.title, pre(x.body)))));
    if (p.tree !== undefined) add('Code outline', '', () => tree({ root: p.tree, depth: 2, signal: ctx.signal }));
    const bare = p.sections.every((s) => s.entropy < 0);
    if (p.sections.length) add('Sections', p.sections.length, () => doc(sect('Sections', table(['Name', ...(bare ? [] : ['Access']), 'Size', ...(bare ? [] : ['Randomness', 'Address']), 'In file at'],
      p.sections.map((s) => [s.name, ...(bare ? [] : [s.flags]), size(s.size), ...(bare ? [] : [s.size ? s.entropy.toFixed(2) : '', hx(s.addr)]), s.size ? hx(s.at) : '']), bare ? [1, 2] : [2, 3, 4, 5]), !bare && h('p', { class: 'dim' }, 'Randomness is in bits per byte. Ordinary code is about 5 to 6.5. Above 7.2 usually means compressed or encrypted.'))));
    const total = p.libs.reduce((n, l) => n + l.names.length, 0) + p.loose.length;
    if (p.libs.length || p.loose.length) add(p.kind === 'Java class' || p.kind === 'Android bytecode' ? 'Uses' : 'Imports', total || p.libs.length, () => {
      const rows = [...p.libs.flatMap((l) => (l.names.length ? l.names.map((n) => [n, l.name, l.how ?? '']) : [['', l.name, l.how ?? 'whole library']])), ...p.loose.map((n) => [n, '', ''])];
      const t = dataTable({ columns: ['Name', 'From', 'Note'], rows: rows.length, row: (i) => rows[i]!, tools: [...finder(async (q, from) => { const s = q.toLowerCase(); return rows.findIndex((r, i) => i >= from && (r[0]!.toLowerCase().includes(s) || r[1]!.toLowerCase().includes(s))); }, (i) => t.jump(i)), h('span', { class: 'dim' }, `${num(rows.length)} from ${num(p.libs.length)} ${p.libs.length === 1 ? 'place' : 'places'}`)] });
      return t;
    });
    if (p.exports.length) add(p.kind === 'Android bytecode' ? 'Classes' : 'Exports', p.exports.length, () => {
      const t = dataTable({ columns: ['Name', p.kind === 'Android bytecode' ? 'Details' : 'Where'], rows: p.exports.length, row: (i) => p.exports[i]!, tools: finder(async (q, from) => { const s = q.toLowerCase(); return p.exports.findIndex((r, i) => i >= from && r[0].toLowerCase().includes(s)); }, (i) => t.jump(i)) });
      return t;
    });
  }
  items.push({ label: 'Text in the file', group: 'Whole file', open: () => {
    const s = strings(b.subarray(0, 64 << 20), 6, 100_000);
    if (!s.length) return note('No readable text');
    const t = dataTable({ columns: ['Text', 'At'], rows: s.length, row: (i) => [s[i]!.text, hx(s[i]!.at)], tools: [...finder(async (q, from) => { const x = q.toLowerCase(); return s.findIndex((r, i) => i >= from && r.text.toLowerCase().includes(x)); }, (i) => t.jump(i)), h('span', { class: 'dim' }, `${num(s.length)} pieces of 6 or more characters`)] });
    return t;
  } });
  ctx.root.append(picker(items, { label: 'Parts', signal: ctx.signal }));
};

export default render;
