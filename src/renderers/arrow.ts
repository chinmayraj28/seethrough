import type { Renderer } from '../frame/contract';
import { MB, startsWith } from '../core/bytes';
import type { Field, DataType, Table } from '@uwdata/flechette';
import { num } from './lib/data-bin';
import { lz4Frame } from './lib/data-lz4';
import { dataTable, doc, kv, modes, pre, sect, table } from './lib/data-ui';

type T = { typeId: number; children?: Field[]; bitWidth?: number; signed?: boolean; precision?: number; scale?: number; unit?: number; timezone?: string | null; dictionary?: DataType; stride?: number };
const UNIT = ['seconds', 'milliseconds', 'microseconds', 'nanoseconds'];

function kind(d: DataType, deep = 0): string {
  const t = d as unknown as T;
  if (deep > 20) return '…';
  const kids = () => (t.children ?? []).map((c) => `${c.name}: ${kind(c.type, deep + 1)}`).join(', ');
  switch (t.typeId) {
    case -1: return `dictionary of ${kind(t.dictionary!, deep + 1)}`;
    case 1: return 'null';
    case 2: return `${t.signed ? '' : 'u'}int${t.bitWidth}`;
    case 3: return ['float16', 'float32', 'float64'][t.precision ?? 2]!;
    case 4: return 'binary'; case 5: return 'string'; case 6: return 'true or false';
    case 7: return `decimal(${t.precision}, ${t.scale})`;
    case 8: return 'date'; case 9: return `time (${UNIT[t.unit ?? 0]})`;
    case 10: return `timestamp (${UNIT[t.unit ?? 0]}${t.timezone ? `, ${t.timezone}` : ''})`;
    case 11: return 'interval'; case 12: case 21: case 25: case 26: return `list of ${kind(t.children![0]!.type, deep + 1)}`;
    case 13: return `struct { ${kids()} }`; case 14: return `union of ${kids()}`;
    case 15: return `binary, ${t.stride} bytes`; case 16: return `list of ${t.stride} ${kind(t.children![0]!.type, deep + 1)}`;
    case 17: return `map { ${kids()} }`; case 18: return `duration (${UNIT[t.unit ?? 0]})`;
    case 19: return 'large binary'; case 20: return 'large string'; case 22: return 'run-end encoded'; case 23: return 'binary view'; case 24: return 'string view';
  }
  return 'unknown';
}

const small = (v: unknown): unknown => (typeof v === 'bigint' && v >= -9007199254740991n && v <= 9007199254740991n ? Number(v) : v instanceof Map ? Object.fromEntries(v) : ArrayBuffer.isView(v) && !(v instanceof Uint8Array) ? Array.from(v as unknown as ArrayLike<unknown>) : v);

const render: Renderer = async (ctx) => {
  const b = await ctx.bytes(1024 * MB);
  if (startsWith(b, 'FEA1')) throw new Error('This is a Feather version 1 file, an older format that current readers dropped. Saving it again with a recent pandas or Arrow makes it readable.');
  const [{ tableFromIPC, setCompressionCodec, CompressionType }, { decompressZstd }] = await Promise.all([import('@uwdata/flechette'), import('hyparquet-compressors')]);
  const none = () => { throw new Error('Writing is not supported'); };
  setCompressionCodec(CompressionType.LZ4_FRAME, { decode: lz4Frame, encode: none });
  setCompressionCodec(CompressionType.ZSTD, { decode: (x, n) => decompressZstd(x, new Uint8Array(n)), encode: none });
  if (startsWith(b, 'ARROW1') && !startsWith(b, 'ARROW1', b.length - 6)) throw new Error('The end of this Arrow file is missing, and that is where its index is. It is probably cut short.');
  let t: Table;
  try { t = tableFromIPC(b, { useDate: true, useBigInt: true, useMap: true }); } catch { throw new Error('This Arrow file is damaged or cut short.'); }
  const names = t.names.map(String);
  ctx.facts([['Rows', num(t.numRows)], ['Columns', num(t.numCols)], ['Record batches', num(t.children[0]?.data.length ?? 0)], ['Form', startsWith(b, 'ARROW1') ? 'File, also called Feather version 2' : 'Stream']]);
  const meta = [...(t.schema.metadata ?? new Map<string, string>())];
  const cols = t.children.slice(0, 1000);
  const days = t.schema.fields.map((f) => kind(f.type) === 'date');
  ctx.root.append(modes([
    ['Rows', () => dataTable({ columns: names.slice(0, 1000), types: t.schema.fields.map((f) => kind(f.type)), rows: t.numRows, row: (i) => cols.map((c, k) => { const v = small(c.at(i)); return days[k] && v instanceof Date && !Number.isNaN(+v) ? v.toISOString().slice(0, 10) : v; }), openChild: ctx.openChild, empty: 'This table has no rows' })],
    ['Schema', () => doc(sect('Columns', table(['Name', 'Type', 'Empty values'], t.schema.fields.map((f, i) => [f.name, kind(f.type), f.nullable ? num(t.children[i]?.nullCount ?? 0) : 'not allowed']))),
      ...meta.map(([k, v]) => { let s = v; try { s = JSON.stringify(JSON.parse(v), null, 1); } catch { /* not JSON */ } return sect(`Note: ${k}`, pre(s.slice(0, 50_000))); }),
      kv([['Metadata version', `V${(t.schema.version ?? 4) + 1}`]]))],
  ]));
};

export default render;
