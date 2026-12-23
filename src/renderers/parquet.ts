import type { Renderer } from '../frame/contract';
import { size } from '../core/bytes';
import type { FileMetaData, SchemaTree } from 'hyparquet';
import { num } from './lib/data-bin';
import { readable } from './lib/data-values';
import { dataTable, doc, kv, modes, pre, sect, table } from './lib/data-ui';

const MAXCOLS = 300;

const kind = (s: SchemaTree): string => {
  const e = s.element, l = e.logical_type as { type?: string; unit?: string; precision?: number; scale?: number; bitWidth?: number; isSigned?: boolean } | undefined;
  const t = l?.type ?? e.converted_type;
  if (!t) return s.children.length ? 'group' : (e.type ?? '').toLowerCase().replace(/_/g, ' ');
  if (t === 'DECIMAL') return `decimal(${e.precision ?? l?.precision}, ${e.scale ?? l?.scale ?? 0})`;
  if (t === 'INTEGER') return `${l?.isSigned ? '' : 'unsigned '}int${l?.bitWidth ?? ''}`;
  return `${t === 'UTF8' ? 'string' : t.toLowerCase().replace(/_/g, ' ')}${l?.unit ? ` (${String(l.unit).toLowerCase()})` : ''}`;
};

/** Raw bytes that are really text become text. Older writers do not say which is which. */
const tidy = (v: unknown, day = false): unknown => {
  if (day && v instanceof Date && !Number.isNaN(+v)) return v.toISOString().slice(0, 10);
  if (!(v instanceof Uint8Array)) return v;
  const s = readable(v);
  return s.startsWith('0x') ? v : s;
};

const render: Renderer = async (ctx) => {
  const [{ asyncBufferFromBlob, cachedAsyncBuffer, parquetMetadataAsync, parquetRead, parquetSchema }, { compressors }] = await Promise.all([import('hyparquet'), import('hyparquet-compressors')]);
  const tail = new Uint8Array(await ctx.file.slice(-8).arrayBuffer());
  const end = String.fromCharCode(...tail.subarray(4));
  if (end === 'PARE') throw new Error('This Parquet file is encrypted.');
  if (end !== 'PAR1') throw new Error('The end of this Parquet file is missing, and that is where its index is. It is probably cut short.');
  const file = cachedAsyncBuffer(asyncBufferFromBlob(ctx.file));
  let meta: FileMetaData;
  try { meta = await parquetMetadataAsync(file); } catch { throw new Error('The index of this Parquet file is damaged.'); }
  const schema = parquetSchema(meta);
  const rows = Number(meta.num_rows);
  const all = schema.children.map((c) => c.element.name);
  const names = all.slice(0, MAXCOLS);
  const codecs = [...new Set(meta.row_groups.flatMap((g) => g.columns.map((c) => c.meta_data?.codec ?? '')))].filter(Boolean);
  const raw = meta.row_groups.reduce((n, g) => n + Number(g.total_byte_size), 0);
  ctx.facts([['Rows', num(rows)], ['Columns', num(all.length)], ['Row groups', num(meta.row_groups.length)], ['Compression', codecs.map((c) => (c === 'UNCOMPRESSED' ? 'None' : c.toLowerCase())).join(', ')], ['Unpacked size', size(raw)], ['Made with', meta.created_by ?? '']]);

  // One read covers a row group, or a part of a very large one.
  const starts: number[] = [];
  let at = 0;
  for (const g of meta.row_groups) { const n = Number(g.num_rows); for (let i = 0; i < n; i += 50_000) starts.push(at + i); at += n; }
  starts.push(at);
  const parts = new Map<number, Promise<unknown[][]>>();
  const load = (k: number) => {
    let p = parts.get(k);
    if (!p) {
      p = new Promise((ok, no) => {
        parquetRead({ file, metadata: meta, compressors, columns: names, rowStart: starts[k], rowEnd: starts[k + 1], utf8: false, useOffsetIndex: true, onComplete: (r) => ok(r as unknown[][]) })
          .catch((e: Error) => no(new Error(/unsupported|not supported/i.test(e.message) ? e.message : `this part of the file is damaged (${e.message.slice(0, 120)})`)));
      });
      parts.set(k, p);
      if (parts.size > 4) parts.delete(parts.keys().next().value!);
    }
    return p;
  };
  const row = async (i: number) => {
    let lo = 0, hi = starts.length - 2;
    while (lo < hi) { const m = (lo + hi + 1) >> 1; if (starts[m]! <= i) lo = m; else hi = m - 1; }
    return ((await load(lo))[i - starts[lo]!] ?? []).map((v, c) => tidy(v, days[c]));
  };
  const days = schema.children.map((c) => kind(c) === 'date');
  const flat: (string | number)[][] = [];
  const walk = (s: SchemaTree, d: number) => {
    if (flat.length > 5000 || d > 60) return;
    const c = s.children.length ? null : meta.row_groups[0]?.columns.find((x) => x.meta_data?.path_in_schema.join('\0') === s.path.join('\0'))?.meta_data;
    flat.push([`${'\u2003'.repeat(d)}${s.element.name}`, kind(s), { REQUIRED: 'required', OPTIONAL: 'optional', REPEATED: 'repeated' }[s.element.repetition_type ?? 'REQUIRED'], c ? c.codec.toLowerCase() : '', c ? c.encodings.map((e) => e.toLowerCase().replace(/_/g, ' ')).join(', ') : '']);
    for (const k of s.children) walk(k, d + 1);
  };
  for (const c of schema.children) walk(c, 0);

  ctx.root.append(modes([
    ['Rows', () => dataTable({ columns: names, types: schema.children.map(kind), rows, row, openChild: ctx.openChild, empty: 'This table has no rows' })],
    ['Schema', () => doc(sect('Columns', table(['Name', 'Type', 'Presence', 'Compression', 'Encoding'], flat)))],
    ['Storage', () => doc(
      sect('Row groups', table(['Group', 'Rows', 'Stored', 'Unpacked'], meta.row_groups.slice(0, 2000).map((g, i) => [i + 1, num(g.num_rows), size(g.columns.reduce((n, c) => n + Number(c.meta_data?.total_compressed_size ?? 0), 0)), size(Number(g.total_byte_size))]), [1, 2, 3])),
      ...(meta.key_value_metadata ?? []).map((k) => { let v = k.value ?? ''; try { v = JSON.stringify(JSON.parse(v), null, 1); } catch { /* not JSON */ } return sect(`Note: ${k.key}`, pre(v.slice(0, 50_000))); }),
      kv([['Format version', meta.version]]))],
  ], all.length > MAXCOLS ? [document.createTextNode(`First ${MAXCOLS} of ${num(all.length)} columns`)] : []));
};

export default render;
