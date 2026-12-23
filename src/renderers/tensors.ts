import type { Renderer } from '../frame/contract';
import { MB, size } from '../core/bytes';
import { num, Reader } from './lib/data-bin';
import { gguf, safetensors, type Weights } from './lib/data-tensors';
import { tree } from './lib/data-tree';
import { dataTable, finder, modes } from './lib/data-ui';
import { h } from '../core/dom';

const count = (n: number) => (n >= 1e9 ? `${(n / 1e9).toPrecision(3)} billion` : n >= 1e6 ? `${(n / 1e6).toPrecision(3)} million` : num(n));

const render: Renderer = async (ctx) => {
  const load = async (n: number) => new Uint8Array(await ctx.file.slice(0, n).arrayBuffer());
  const head = await load(24);
  let w: Weights;
  if (new Reader(head).ascii(4) === 'GGUF') {
    // The header has no stated length, so more is read until it fits.
    for (let n = 2 * MB; ; n *= 4) {
      try { w = gguf(await load(n), ctx.file.size); break; } catch (e) { if (!(e instanceof RangeError) || n >= ctx.file.size || n > 512 * MB) throw e instanceof RangeError ? new Error('The header of this file is cut short.') : e; }
    }
  } else {
    const n = head.length >= 8 ? Number(new Reader(head).u64()) : NaN;
    if (!(n > 1 && n <= 200 * MB)) throw new Error('The header of this file is damaged.');
    if (n + 8 > ctx.file.size) throw new Error('The header of this file is cut short.');
    w = safetensors((await load(8 + n)).subarray(8), 8 + n, ctx.file.size);
  }
  const t = w.tensors, params = t.reduce((n, x) => n + x.count, 0);
  const by = new Map<string, number>();
  for (const x of t) by.set(x.type, (by.get(x.type) ?? 0) + x.count);
  const types = [...by].sort((a, b) => b[1] - a[1]).map(([k]) => k);
  const missing = t.filter((x) => x.end > ctx.file.size).length;
  if (missing) ctx.finding('warn', `The file is cut short. The data of ${num(missing)} of ${num(t.length)} tensors is missing or incomplete.`);
  if (w.odd) ctx.finding('warn', w.odd);
  ctx.facts([['Format', w.format], ...w.facts, ['Parameters', count(params)], ['Tensors', num(t.length)], ['Number types', types.slice(0, 6).join(', ')]]);
  const table = dataTable({
    columns: ['Name', 'Shape', 'Type', 'Parameters', 'Size', 'Starts at'], rows: t.length, empty: 'This file has a header but no tensors',
    row: (i) => { const x = t[i]!; return [x.name, x.shape.length ? x.shape.join(' × ') : 'one value', x.type, { text: num(x.count), num: true }, { text: size(x.bytes), num: true }, x.at]; },
    tools: [...finder(async (q, from) => { const s = q.toLowerCase(); return t.findIndex((x, i) => i >= from && x.name.toLowerCase().includes(s)); }, (i) => table.jump(i)), h('span', { class: 'dim' }, `${num(t.length)} tensors, ${size(t.reduce((n, x) => n + x.bytes, 0))}`)],
  });
  ctx.root.append(w.meta.size ? modes([['Tensors', () => table], ['Notes in the file', () => tree({ root: w.meta, depth: 1, signal: ctx.signal })]]) : table);
};

export default render;
