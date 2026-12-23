import type { Ctx, Renderer } from '../frame/contract';
import { MB, startsWith } from '../core/bytes';
import { h } from '../core/dom';
import { note } from '../frame/kit';
import type { Attribute, CompoundMember, Dataset, Group, Metadata } from 'h5wasm';
import { num } from './lib/data-bin';
import { Matrix, readMat } from './lib/data-mat';
import { cut, ndView, shapeText, type Nd } from './lib/data-nd';
import { readNetcdf } from './lib/data-netcdf';
import { tree } from './lib/data-tree';
import { model, toText, type Model } from './lib/data-values';
import { doc, kv, picker, sect, table, type Item } from './lib/data-ui';

const short = (v: unknown): string => { const s = typeof v === 'string' ? v : ArrayBuffer.isView(v) || Array.isArray(v) ? Array.from(v as ArrayLike<unknown>).slice(0, 50).map(String).join(', ') : v === null || v === undefined ? '' : typeof v === 'object' ? (toText(v) ?? '') : String(v); return s.length > 2000 ? `${s.slice(0, 2000)}…` : s; };

/** The data, with its attributes in a panel above it when there are any. */
function withAttrs(attrs: [string, unknown][], body: HTMLElement): HTMLElement {
  if (!attrs.length) return body;
  const more = h('details', { class: 'dv-attrs' }, h('summary', null, `${attrs.length === 1 ? '1 attribute' : `${num(attrs.length)} attributes`}`), h('div', null, kv(attrs.map(([k, v]) => [k, short(v) || 'empty']))));
  return h('div', { class: 'dv-stack' }, more, body);
}

function kind(m: Metadata, deep = 0): string {
  if (deep > 8) return 'nested type';
  const bits = m.size * 8, end = m.littleEndian || m.size === 1 ? '' : ', big-endian';
  switch (m.type) {
    case 0: return `${m.signed ? '' : 'u'}int${bits}${end}`;
    case 1: return `float${bits}${end}`;
    case 3: return m.vlen ? 'text' : `text of ${m.size} bytes`;
    case 5: return `${m.size} raw bytes`;
    case 6: return `record of ${m.compound_type?.nmembers ?? 0} fields`;
    case 7: return 'reference';
    case 8: return `one of ${m.enum_type?.nmembers ?? 0} names`;
    case 9: return 'list';
    case 10: return m.array_type ? `array ${m.array_type.shape?.join(' × ')} of ${kind(m.array_type, deep + 1)}` : 'array';
    case 11: return `complex${bits}`;
  }
  return 'unknown type';
}

async function hdf5(ctx: Ctx, b: Uint8Array): Promise<void> {
  // The header says where the file should end, when it starts at byte 0 with 8-byte offsets.
  const at = b[8]! < 2 ? 40 + (b[8] === 1 ? 4 : 0) : 28;
  if (startsWith(b, [0x89, 0x48, 0x44, 0x46]) && b.length > 64 && b[b[8]! < 2 ? 13 : 9] === 8 && Number(new DataView(b.buffer, b.byteOffset + at, 8).getBigUint64(0, true)) > b.length) throw new Error('This HDF5 file is damaged or cut short.');
  const { default: h5 } = await import('h5wasm');
  const mod = await h5.ready;
  const FS = mod.FS as unknown as { writeFile(p: string, d: Uint8Array): void };
  FS.writeFile('/open.h5', b);
  let f: InstanceType<typeof h5.File>;
  try { f = new h5.File('/open.h5', 'r'); if (f.file_id < 0n) throw 0; f.keys(); } catch { throw new Error('This HDF5 file is damaged or cut short.'); }
  const items: Item[] = [];
  let groups = 0, sets = 0, first = -1;
  const seen = new Set<string>();
  const attrs = (x: { attrs: Record<string, Attribute> }): [string, unknown][] => {
    try { return Object.keys(x.attrs).map((k) => { try { return [k, x.attrs[k]!.value]; } catch { return [k, 'could not be read']; } }); } catch { return []; }
  };
  const group = (g: Group, path: string) => () => {
    const a = attrs(g);
    return doc(sect(path === '/' ? 'Whole file' : path, kv([['Holds', `${num(g.keys().length)} ${g.keys().length === 1 ? 'item' : 'items'}`]])), a.length ? sect('Attributes', kv(a.map(([k, v]) => [k, short(v) || 'empty']))) : sect('Attributes', 'None'));
  };
  const nd = (d: Dataset, m: Metadata): Nd => {
    const fields = m.type === 6 ? m.compound_type!.members.map((x: CompoundMember) => x.name) : undefined;
    const names = m.type === 8 && m.enum_type ? new Map(Object.entries(m.enum_type.members).map(([k, v]) => [Number(v), k])) : null;
    return {
      shape: m.shape ?? [], type: kind(m), fields, numeric: m.type === 0 || m.type === 1,
      read(lo, hi) {
        let v: unknown;
        try { v = lo.length ? d.slice(lo.map((x, i) => [x, hi[i]!])) : d.value; } catch (e) { throw new Error(/filter|plugin/i.test(String(e)) ? 'This dataset is packed with a filter that is not available here.' : 'This dataset is damaged.'); }
        if (v === null || v === undefined) {
          const odd = d.filters.find((x) => ![1, 2, 3, 4, 5, 6].includes(x.id));
          throw new Error(odd ? `This dataset is packed with the filter "${odd.name || odd.id}", which is not available here.` : 'This dataset could not be read. It may be damaged.');
        }
        if (!lo.length) return [v];
        return names ? Array.from(v as ArrayLike<number>, (x) => names.get(Number(x)) ?? Number(x)) : (v as ArrayLike<unknown>);
      },
    };
  };
  const walk = (g: Group, path: string, depth: number) => {
    for (const k of g.keys()) {
      if (items.length >= 5000 || depth > 60) return;
      const at = `${path === '/' ? '' : path}/${k}`;
      let x: unknown;
      try { x = g.get(k); } catch { x = null; }
      if (x instanceof h5.Dataset) {
        const d = x as Dataset;
        let m: Metadata | null = null;
        try { m = d.metadata; } catch { /* shown as unreadable */ }
        sets++;
        if (first < 0 && m && m.type !== 7) first = items.length;
        items.push({ label: k, depth, side: m ? (m.shape === null ? 'empty' : m.shape?.length ? m.shape.join('×') : '') : '', open: () => {
          if (!m) return note('This dataset could not be read', 'It may be damaged.');
          const a = attrs(d).filter(([n]) => !/^(DIMENSION_LIST|REFERENCE_LIST|_Netcdf4|_nc3)/.test(n));
          return withAttrs(a, m.shape === null ? h('div', { style: 'position:relative;height:100%' }, note('This dataset is empty')) : ndView(nd(d, m), ctx));
        } });
      } else if (x instanceof h5.Group) {
        const sub = x as Group;
        groups++;
        items.push({ label: `${k}/`, depth, open: group(sub, at) });
        const id = sub.path; // a hard link can point back up
        if (depth < 40 && !(path.split('/').includes(k) && seen.has(id))) { seen.add(id); walk(sub, at, depth + 1); }
      } else {
        const l = x as { target?: string; filename?: string; obj_path?: string } | null;
        items.push({ label: k, depth, side: l?.target || l?.filename ? 'link' : '', open: () => doc(sect(at, kv(l?.filename ? [['Link to another file', l.filename], ['Item in it', l.obj_path]] : l?.target ? [['Link to', l.target], ['State', 'Nothing is there']] : [['State', 'A named type, or something that cannot be read']]))) });
      }
    }
  };
  items.push({ label: 'Whole file', open: group(f, '/') });
  walk(f, '/', 0);
  const matlab = startsWith(b, 'MATLAB 7'), a = attrs(f), nc = f.attrs['_NCProperties'] ?? Object.keys(f.attrs).some((k) => k === 'Conventions');
  if (items.length >= 5000) ctx.finding('info', 'This file has more than 5,000 items. Only the first 5,000 are listed.');
  ctx.facts([['Kind', matlab ? 'MATLAB 7.3, stored as HDF5' : nc ? 'NetCDF 4, stored as HDF5' : 'HDF5'], ['Datasets', num(sets)], ['Groups', num(groups)], ['Attributes', a.length], ...(matlab ? [['Order', 'MATLAB stores rows and columns swapped here'] as [string, string]] : [])]);
  ctx.root.append(picker(items, { label: 'Items', start: Math.max(0, first), signal: ctx.signal }));
}

/** Matrices inside structs and cells open as rows in the tree. */
const matModel: Model = {
  describe: (v) => (v instanceof Matrix ? (v.data.length === 1 && v.type !== 'cell' ? { ...model.describe(v.data[0]), type: v.type } : { text: v.data.length ? shapeText(v.shape) : 'empty', cls: 'dim', type: v.type }) : model.describe(v)),
  words: (v) => (v instanceof Matrix ? (v.data.length === 1 ? model.words(v.data[0]) : '') : model.words(v)),
  kids(v) {
    if (!(v instanceof Matrix)) return model.kids(v);
    if (!v.data.length || (v.data.length === 1 && v.type !== 'cell')) return null;
    const at = (i: number) => { const s: number[] = []; for (const n of v.shape) { s.push((i % n) + 1); i = Math.floor(i / n); } return v.shape.length === 2 && v.shape.includes(1) ? String(Math.max(...s)) : s.join(', '); };
    return { n: v.data.length, at: (i) => ({ key: at(i), value: v.data[i], seg: v.type === 'cell' ? `{${at(i)}}` : `(${at(i)})` }) };
  },
};

async function mat(ctx: Ctx, b: Uint8Array): Promise<void> {
  const m = await readMat(b);
  if (m.short) ctx.finding('warn', 'The file is damaged or cut short after the last variable shown here.');
  ctx.facts([['Kind', 'MATLAB 5 to 7'], ['Variables', num(m.vars.length)], ['Written by', m.about]]);
  if (!m.vars.length) { ctx.root.append(note('This file holds no variables')); return; }
  ctx.root.append(picker(m.vars.map((v) => ({
    label: v.name || 'unnamed', side: v.type === 'text' ? 'text' : v.shape.join('×'),
    open: () => {
      const x = v.value;
      if (x instanceof Matrix && x.type !== 'cell' && x.type !== 'struct' && x.type !== 'object') return ndView({ shape: x.shape, type: x.type, numeric: x.numeric, base: 1, read: (lo, hi) => cut(x.data, x.shape, lo, hi, true) }, ctx);
      return tree({ root: x, rootPath: v.name, rootLabel: v.name, model: matModel, depth: 2, signal: ctx.signal, openChild: ctx.openChild });
    },
  })), { label: 'Variables', signal: ctx.signal }));
}

function netcdf(ctx: Ctx, b: Uint8Array): void {
  const c = readNetcdf(b);
  if (c.short) ctx.finding('warn', 'The file is shorter than its header says, so some values are missing.');
  ctx.facts([['Kind', `NetCDF classic, version ${c.version}`], ['Variables', num(c.vars.length)], ['Dimensions', num(c.dims.length)]]);
  ctx.root.append(picker([
    { label: 'Whole file', open: () => doc(sect('Dimensions', table(['Name', 'Length', ''], c.dims.map((d) => [d.name, num(d.size), d.grows ? 'can grow' : '']), [1])), c.attrs.length > 0 && sect('Attributes', kv(c.attrs.map(([k, v]) => [k, short(v) || 'empty'])))) },
    ...c.vars.map((v): Item => ({ label: v.name, side: v.shape.join('×'), open: () => {
      const s = v.shape, w = s.at(-1) ?? 1;
      // Characters along the last dimension are words.
      const a: Nd = v.text && s.length ? { shape: s.slice(0, -1), type: 'text', numeric: false, read: (lo, hi) => { const all = v.read([...lo, 0], [...hi, w]); return Array.from({ length: all.length / (w || 1) }, (_, i) => all.slice(i * w, (i + 1) * w).join('').replace(/\0+$/, '')); } }
        : { shape: s, type: v.type, numeric: true, read: v.read };
      return withAttrs([['dimensions', v.dims.join(', ')], ...v.attrs], ndView(a, ctx));
    } })),
  ], { label: 'Variables', start: c.vars.length ? 1 : 0, signal: ctx.signal }));
}

const render: Renderer = async (ctx) => {
  const b = await ctx.bytes(1024 * MB);
  if (startsWith(b, 'CDF')) return netcdf(ctx, b);
  if (startsWith(b, 'MATLAB 5') || (!startsWith(b, 'MATLAB') && !startsWith(b, [0x89, 0x48, 0x44, 0x46]) && (startsWith(b, 'IM', 126) || startsWith(b, 'MI', 126)))) return mat(ctx, b);
  if (startsWith(b, [0x0e, 0x03, 0x13, 0x01])) throw new Error('This is an HDF4 file, an older format that is not related to HDF5 and cannot be shown here.');
  if (ctx.ext === 'mat' && b.length > 20 && b[1] === 0 && b[2] === 0 && b[3] === 0) throw new Error('This is a MATLAB version 4 file, an old format that cannot be shown here.');
  return hdf5(ctx, b);
};

export default render;
