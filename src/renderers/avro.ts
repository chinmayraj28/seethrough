import type { Renderer } from '../frame/contract';
import { size } from '../core/bytes';
import { num, Reader } from './lib/data-bin';
import { openAvro } from './lib/data-avro';
import { toText } from './lib/data-values';
import { dataTable, doc, modes, pre, sect, table } from './lib/data-ui';
import { inflate } from './lib/unpack';

const CODEC: Record<string, string> = { null: 'None', deflate: 'deflate', snappy: 'snappy', zstandard: 'zstandard', bzip2: 'bzip2', xz: 'xz' };

async function unpack(codec: string, b: Uint8Array): Promise<Uint8Array> {
  if (codec === 'null') return b;
  if (codec === 'deflate') return inflate(b, 'deflate-raw');
  if (codec === 'snappy') {
    const { snappyUncompress } = await import('hyparquet');
    const r = new Reader(b);
    let n = 0, s = 0, v;
    do { v = r.u8(); n |= (v & 127) << s; s += 7; } while (v > 127 && s < 32);
    if (n < 0 || n > 512 * 1024 * 1024) throw new Error('This block of records is damaged.');
    const out = new Uint8Array(n);
    snappyUncompress(b.subarray(0, -4), out);
    return out;
  }
  if (codec === 'zstandard') return (await import('hyparquet-compressors')).decompressZstd(b);
  throw new Error(`These records are packed with ${codec.slice(0, 40)}, which cannot be unpacked here.`);
}

const render: Renderer = async (ctx) => {
  const b = await ctx.bytes();
  const a = openAvro(b);
  ctx.facts([['Records', num(a.count)], ['Record type', a.name], ['Fields', a.fields ? num(a.fields.length) : ''], ['Blocks', num(a.blocks.length)], ['Compression', CODEC[a.codec] ?? a.codec]]);
  if (a.short) ctx.finding('warn', 'The file is damaged or cut short after the last record shown here.');
  const seen = new Map<number, Promise<unknown[]>>();
  const row = async (i: number) => {
    let lo = 0, hi = a.blocks.length - 1;
    while (lo < hi) { const m = (lo + hi + 1) >> 1; if (a.blocks[m]!.from <= i) lo = m; else hi = m - 1; }
    const k = a.blocks[lo]!;
    let p = seen.get(lo);
    if (!p) {
      p = unpack(a.codec, b.subarray(k.at, k.at + k.size)).then((x) => a.decode(x, k.count));
      seen.set(lo, p);
      if (seen.size > 12) seen.delete(seen.keys().next().value!);
    }
    const v = (await p)[i - k.from];
    return a.fields ? [...(v as Map<string, unknown>).values()] : [v];
  };
  const flat = (v: unknown): unknown => (v instanceof Map ? Object.fromEntries([...v].map(([k, x]) => [k, flat(x)])) : Array.isArray(v) ? v.map(flat) : v);
  ctx.root.append(modes([
    ['Records', () => dataTable({ columns: a.fields?.map((f) => f.name) ?? ['Value'], types: a.fields?.map((f) => f.type), rows: a.count, row: async (i) => (await row(i)).map(flat), openChild: ctx.openChild, empty: 'This file has a schema but no records' })],
    ['Schema', () => doc(a.fields && sect('Fields', table(['Name', 'Type', 'Description'], a.fields.map((f) => [f.name, f.type, f.about]))), sect('As written', pre(toText(a.schema) ?? 'Too large to show')), ...a.meta.map(([k, v]) => sect(`Note: ${k}`, pre(v))))],
    ['Blocks', () => doc(sect('Blocks', table(['Block', 'Records', 'Stored size'], a.blocks.slice(0, 2000).map((x, i) => [i + 1, num(x.count), size(x.size)]), [1, 2])))],
  ]));
};

export default render;
