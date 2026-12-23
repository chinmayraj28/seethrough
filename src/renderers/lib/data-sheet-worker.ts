import * as XLSX from 'xlsx';
import * as cptable from 'xlsx/dist/cpexcel.full.mjs';
import { macroText } from './data-vba';
import { serve } from './data-rpc';

XLSX.set_cptable(cptable);

export interface SheetInfo { name: string; hidden: 0 | 1 | 2; macro: boolean }
export interface BookInfo { sheets: SheetInfo[]; macros: { name: string; text: string }[] | null; props: [string, string][]; names: number }
export interface SheetSize { rows: number; cols: number; formulas: number; first: number; left: number; odd: string[]; merged: number }
export interface CellInfo { ref: string; text: string; raw: string; formula: string; note: string; link: string; kind: string }

type Dense = (XLSX.CellObject | undefined)[][];
let data: Uint8Array;
let book: XLSX.WorkBook;
let lazy = false;

const opts: XLSX.ParsingOptions = { type: 'array', dense: true, cellFormula: true, cellHTML: false, cellText: true, bookVBA: true, sheetStubs: false };
const plain = (e: unknown) => {
  const m = e instanceof Error ? e.message : String(e);
  if (/password|encrypt/i.test(m)) return new Error('This workbook is locked with a password.');
  if (/memory|allocation|Invalid array length/i.test(m)) return new Error('There is not enough memory to read this workbook.');
  return new Error('This workbook is damaged or cut short.');
};

const cells = (i: number): Dense => {
  const name = book.SheetNames[i]!;
  let s = book.Sheets[name] as (XLSX.WorkSheet & { '!data'?: Dense }) | undefined;
  if (!s?.['!data'] && lazy) {
    try { s = XLSX.read(data, { ...opts, bookVBA: false, sheets: i }).Sheets[name] as typeof s; } catch (e) { throw plain(e); }
    if (s) book.Sheets[name] = s;
  }
  return s?.['!data'] ?? [];
};

const macros = (raw: unknown): BookInfo['macros'] => {
  if (!raw) return null;
  const out: { name: string; text: string }[] = [];
  try {
    const box = XLSX.CFB.read(raw, { type: 'buffer' }) as { FullPaths: string[]; FileIndex: { content?: ArrayLike<number>; type: number }[] };
    box.FullPaths.forEach((path, i) => {
      const c = box.FileIndex[i]!.content;
      if (!/\/VBA\//i.test(path) || !c?.length || /\/(dir|_VBA_PROJECT|__SRP_\w+)$/i.test(path)) return;
      const text = macroText(Uint8Array.from(c));
      if (text) out.push({ name: path.split('/').at(-1)!, text: text.slice(0, 400_000) });
    });
  } catch { /* the code is there but its container is damaged */ }
  return out;
};

export const api = {
  open(b: Uint8Array): BookInfo {
    data = b;
    // Large workbooks are read one sheet at a time.
    lazy = b.length > 3 * 1024 * 1024 && b[0] === 0x50;
    try { book = XLSX.read(b, lazy ? { ...opts, sheets: 0 } : opts); } catch (e) { throw plain(e); }
    if (!book.SheetNames?.length) throw new Error('This workbook has no sheets in it.');
    const meta = book.Workbook?.Sheets ?? [];
    const p = (book.Props ?? {}) as Record<string, unknown>;
    const props = (['Title', 'Subject', 'Author', 'LastAuthor', 'Company', 'Manager', 'Application', 'CreatedDate', 'ModifiedDate'] as const)
      .filter((k) => p[k]).map((k): [string, string] => [k, p[k] instanceof Date ? (p[k] as Date).toISOString().slice(0, 16).replace('T', ' ') : String(p[k])]);
    return {
      sheets: book.SheetNames.map((name, i) => ({ name, hidden: (meta[i]?.Hidden ?? 0) as 0 | 1 | 2, macro: (book.Sheets[name] as { '!type'?: string } | undefined)?.['!type'] === 'macro' })),
      macros: macros(book.vbaraw), props, names: book.Workbook?.Names?.length ?? 0,
    };
  },
  size(i: number): SheetSize {
    const d = cells(i);
    let cols = 0, formulas = 0;
    const odd = new Set<string>();
    for (const r of d) {
      if (!r) continue;
      if (r.length > cols) cols = r.length;
      for (const c of r) if (c?.f) {
        formulas++;
        if (/\|\s*'/.test(c.f) || /^\s*DDE\(/i.test(c.f)) odd.add('dde');
        else if (/\b(WEBSERVICE|IMPORTXML|IMPORTDATA|IMPORTHTML|IMPORTFEED|IMPORTRANGE|IMAGE)\(/i.test(c.f)) odd.add('web');
      }
    }
    const s = book.Sheets[book.SheetNames[i]!];
    return { rows: d.length, cols, formulas, first: 0, left: 0, odd: [...odd], merged: s?.['!merges']?.length ?? 0 };
  },
  rows(i: number, from: number, to: number): unknown[][] {
    const d = cells(i);
    const out: unknown[][] = [];
    for (let r = from; r < to; r++) out.push(Array.from(d[r] ?? [], (c) => { const v = show(c); return c?.t === 'n' && typeof v === 'string' ? { text: v, num: true } : v; }));
    return out;
  },
  cell(i: number, r: number, c: number): CellInfo {
    const x = cells(i)[r]?.[c] as (XLSX.CellObject & { c?: { a?: string; t?: string }[]; l?: { Target?: string }; F?: string }) | undefined;
    const kind = { n: 'number', s: 'text', b: 'true or false', e: 'error', d: 'date', z: '' }[x?.t ?? 'z'] ?? '';
    return {
      ref: XLSX.utils.encode_cell({ r, c }), text: String(show(x) ?? ''), raw: x?.t === 'n' && x.w !== undefined && x.w !== String(x.v) ? String(x.v) : '', kind,
      formula: x?.f ? `=${x.f}${x.F && x.F.includes(':') ? `   (fills ${x.F})` : ''}` : '',
      note: x?.c?.map((n) => (n.a ? `${n.a}: ${n.t ?? ''}` : n.t ?? '')).join('\n') ?? '', link: x?.l?.Target ?? '',
    };
  },
  find(i: number, q: string, from: number): number {
    const d = cells(i);
    q = q.toLowerCase();
    for (let r = from; r < d.length; r++) if (d[r]?.some((c) => c && (String(show(c) ?? '').toLowerCase().includes(q) || c.f?.toLowerCase().includes(q)))) return r;
    return -1;
  },
};

function show(c: XLSX.CellObject | undefined): unknown {
  if (!c || c.t === 'z') return null;
  if (c.t === 'n' && (c.w === undefined || c.w === String(c.v))) return c.v;
  if (c.w !== undefined) return c.w;
  return c.v instanceof Date ? c.v.toISOString().slice(0, 19).replace('T', ' ') : c.v;
}

if (typeof document === 'undefined' && typeof self !== 'undefined' && 'postMessage' in self) serve(api as never);
