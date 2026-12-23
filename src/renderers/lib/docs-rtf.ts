import { ascii } from '../../core/bytes';

/** Rich Text Format to a plain model. No DOM here, so it can be tested on its own. */
export interface Look { b?: boolean; i?: boolean; u?: boolean; s?: boolean; sup?: boolean; sub?: boolean; caps?: boolean; size?: number; color?: string; bg?: string; font?: string; hide?: boolean }
export interface Picture { type: string; data: Uint8Array; w?: number; h?: number }
export interface Run extends Look { text: string; link?: string; pic?: Picture }
export interface Para { runs: Run[]; align?: 'center' | 'right' | 'justify'; left?: number; right?: number; first?: number; before?: number; after?: number; mark?: string; page?: boolean; head?: number }
export interface Cell { paras: Block[]; width?: number; bg?: string; line?: boolean }
export type Block = { p: Para } | { rows: Cell[][] };
export interface Rtf { blocks: Block[]; info: Record<string, string>; objects: number; template?: string; paper?: number; notes: string[] }

const CHARSET: Record<number, string> = { 77: 'macintosh', 128: 'shift_jis', 129: 'euc-kr', 134: 'gbk', 136: 'big5', 161: 'windows-1253', 162: 'windows-1254', 163: 'windows-1258', 177: 'windows-1255', 178: 'windows-1256', 186: 'windows-1257', 204: 'windows-1251', 222: 'windows-874', 238: 'windows-1250' };
const PAGE: Record<number, string> = { 932: 'shift_jis', 936: 'gbk', 949: 'euc-kr', 950: 'big5', 874: 'windows-874', 10000: 'macintosh', 866: 'ibm866', 65001: 'utf-8' };
export const codepage = (n: number): string => PAGE[n] ?? (n >= 1250 && n <= 1258 ? `windows-${n}` : 'windows-1252');
const CHAR: Record<string, string> = { tab: '\t', emdash: '\u2014', endash: '\u2013', bullet: '\u2022', lquote: '\u2018', rquote: '\u2019', ldblquote: '\u201c', rdblquote: '\u201d', emspace: '\u2003', enspace: '\u2002', qmspace: '\u2005', zwj: '\u200d', zwnj: '\u200c', ltrmark: '\u200e', rtlmark: '\u200f', line: '\n', softline: '\n' };
/** Groups whose text is not part of the document. */
const SKIP = new Set(['stylesheet', 'listtable', 'listoverridetable', 'revtbl', 'rsidtbl', 'generator', 'header', 'headerl', 'headerr', 'headerf', 'footer', 'footerl', 'footerr', 'footerf', 'nonshppict', 'themedata', 'colorschememapping', 'latentstyles', 'datastore', 'xmlnstbl', 'mmathPr', 'pntxtb', 'pntxta', 'filetbl', 'bkmkstart', 'bkmkend', 'fldtype', 'private', 'xe', 'tc', 'objclass', 'objname', 'panose', 'falt', 'atnid', 'atnauthor', 'annotation', 'shpinst', 'do', 'nesttableprops']);
const KEEP = new Set(['shppict', 'fldinst', 'shpinst', 'shptxt', 'pn', 'picprop', 'template', 'htmltag', 'footnote']);

type Dest = 'body' | 'skip' | 'fonts' | 'colors' | 'pict' | 'inst' | 'info' | 'mark' | 'template' | 'object';
interface State { look: Look; para: Omit<Para, 'runs'>; intbl: boolean; dest: Dest; uc: number; cp: string; fresh: boolean; link?: string; infoKey?: string; field?: { inst: string }; note?: { runs: Run[]; mark: string } }

const DEPTH = 1000;
const MAX_RUNS = 400_000;

export function parseRtf(b: Uint8Array): Rtf {
  if (ascii(b, 0, 5) !== '{\\rtf') throw new Error('This is not a rich text file. Its first characters are wrong.');
  const out: Rtf = { blocks: [], info: {}, objects: 0, notes: [] };
  const fonts = new Map<number, { name: string; cp?: string }>();
  const colors: (string | undefined)[] = [];
  let rgb: [number, number, number] | null = null;
  let fontNo = 0, deff = 0;
  let baseCp = 'windows-1252';
  let st: State = { look: {}, para: {}, intbl: false, dest: 'body', uc: 1, cp: baseCp, fresh: false };
  const stack: State[] = [];
  let runs: Run[] = [];
  let mark = '';
  let total = 0;
  let pict: { type: string; hex: string[]; bin?: Uint8Array; w?: number; h?: number; sx: number; sy: number } | null = null;
  // tables
  let defs: { x: number; bg?: string; line?: boolean }[] = [];
  let cur: { bg?: string; line?: boolean } = {};
  let cellParas: Block[] = [];
  let row: Block[][] = [];
  let edge = 0;
  let table: Cell[][] | null = null;

  let hexRun: number[] = [];
  const decoders = new Map<string, TextDecoder>();
  const dec = (cp: string) => { let d = decoders.get(cp); if (!d) { try { d = new TextDecoder(cp); } catch { d = new TextDecoder('windows-1252'); } decoders.set(cp, d); } return d; };
  const flushHex = () => { if (hexRun.length) { const s = dec(st.cp).decode(Uint8Array.from(hexRun)); hexRun = []; put(s); } };

  const put = (s: string) => {
    switch (st.dest) {
      case 'body': {
        if (st.look.hide) return;
        const last = runs.at(-1);
        if (last && !last.pic && last.link === st.link && same(last, st.look)) last.text += s;
        else if (total++ < MAX_RUNS) runs.push({ ...st.look, text: s, link: st.link });
        break;
      }
      case 'mark': mark += s; break;
      case 'inst': if (st.field && st.field.inst.length < 4000) st.field.inst += s; break;
      case 'template': out.template = (out.template ?? '') + s; break;
      case 'info': if (st.infoKey) out.info[st.infoKey] = ((out.info[st.infoKey] ?? '') + s).slice(0, 500); break;
      case 'fonts': {
        const f = fonts.get(fontNo) ?? { name: '' };
        f.name += s;
        fonts.set(fontNo, f);
        break;
      }
      case 'colors': for (const c of s) if (c === ';') { colors.push(rgb ? `rgb(${rgb.join(',')})` : undefined); rgb = null; } break;
      case 'pict': if (pict) pict.hex.push(s); break;
      default:
    }
  };
  const para = (): Para => {
    const p: Para = { ...st.para, runs };
    if (mark.trim()) p.mark = mark.replace(/\t/g, ' ').trim();
    runs = []; mark = '';
    delete st.para.page;
    return p;
  };
  const closeTable = () => { if (table) { out.blocks.push({ rows: table }); table = null; } };
  const endPara = () => {
    if (st.note) { put('\n'); return; }
    const p = para();
    if (st.intbl) cellParas.push({ p });
    else { closeTable(); out.blocks.push({ p }); }
  };
  const endPict = () => {
    if (!pict) return;
    const s = pict.hex.join('').replace(/[^0-9a-fA-F]/g, '');
    const data = pict.bin ?? Uint8Array.from({ length: s.length >> 1 }, (_, i) => parseInt(s.substr(i * 2, 2), 16));
    if (data.length && total++ < MAX_RUNS) runs.push({ text: '', pic: { type: pict.type, data, w: pict.w && (pict.w * pict.sx) / 100, h: pict.h && (pict.h * pict.sy) / 100 }, link: st.link });
    pict = null;
  };

  const word = (w: string, n: number | undefined, star: boolean) => {
    const on = n !== 0;
    const L = st.look, P = st.para;
    if (st.fresh || star) {
      st.fresh = false;
      if (w === 'fonttbl') { st.dest = 'fonts'; return; }
      if (w === 'colortbl') { st.dest = 'colors'; return; }
      if (w === 'info') { st.dest = 'info'; st.infoKey = undefined; return; }
      if (st.dest === 'info') { st.infoKey = w; return; }
      if (w === 'pict' && st.dest !== 'skip') { st.dest = 'pict'; pict = { type: '', hex: [], sx: 100, sy: 100 }; return; }
      if (w === 'field' && st.dest !== 'skip') { st.field = { inst: '' }; return; }
      if (w === 'fldinst') { if (st.dest !== 'skip') st.dest = 'inst'; return; }
      if (w === 'fldrslt') {
        const m = /HYPERLINK\s+(?:\\l\s+)?(?:"([^"]*)"|(\S+))/i.exec(st.field?.inst ?? '');
        if (m) st.link = /HYPERLINK\s+\\l/i.test(st.field!.inst) ? `#${m[1] ?? m[2]}` : m[1] ?? m[2];
        return;
      }
      if (w === 'listtext' || w === 'pntext') { if (st.dest === 'body') st.dest = 'mark'; return; }
      if (w === 'object') { out.objects++; return; }
      if (w === 'objdata') { st.dest = 'skip'; return; }
      if (w === 'template') { st.dest = 'template'; return; }
      if (w === 'footnote') { if (st.dest === 'body' && !st.note) { st.note = { runs, mark }; runs = []; mark = ''; } return; }
      if (w === 'shpinst' || w === 'shp' || w === 'shptxt') return;
      if (SKIP.has(w) || (star && !KEEP.has(w))) { st.dest = 'skip'; return; }
    }
    switch (w) {
      case 'rtf': return;
      case 'ansicpg': baseCp = codepage(n ?? 1252); st.cp = baseCp; return;
      case 'mac': baseCp = 'macintosh'; st.cp = baseCp; return;
      case 'deff': deff = n ?? 0; return;
      case 'uc': st.uc = Math.min(8, Math.max(0, n ?? 1)); return;
      case 'paperw': out.paper = n; return;
      case 'f':
        if (st.dest === 'fonts') { fontNo = n ?? 0; return; }
        { const f = fonts.get(n ?? 0); L.font = f?.name.replace(/;.*$/, '').trim() || undefined; st.cp = f?.cp ?? baseCp; }
        return;
      case 'fcharset': if (st.dest === 'fonts') { const f = fonts.get(fontNo) ?? { name: '' }; if (n && CHARSET[n]) f.cp = CHARSET[n]; fonts.set(fontNo, f); } return;
      case 'red': case 'green': case 'blue': if (st.dest === 'colors') { rgb ??= [0, 0, 0]; rgb[w === 'red' ? 0 : w === 'green' ? 1 : 2] = Math.min(255, Math.max(0, n ?? 0)); } return;
      default:
    }
    if (st.dest === 'pict' && pict) {
      if (w === 'pngblip') pict.type = 'png';
      else if (w === 'jpegblip') pict.type = 'jpeg';
      else if (w === 'emfblip' || w === 'wmetafile') pict.type = 'metafile';
      else if (w === 'dibitmap' || w === 'wbitmap') pict.type = 'dib';
      else if (w === 'picwgoal') pict.w = n; else if (w === 'pichgoal') pict.h = n;
      else if (w === 'picscalex') pict.sx = n || 100; else if (w === 'picscaley') pict.sy = n || 100;
      return;
    }
    if (CHAR[w] !== undefined) { put(CHAR[w]!); return; }
    if (st.dest === 'skip' || st.dest === 'fonts' || st.dest === 'colors' || st.dest === 'inst' || st.dest === 'mark') return;
    switch (w) {
      case 'par': endPara(); return;
      case 'sect': endPara(); return;
      case 'page': case 'pagebb': if (w === 'page' && runs.length) endPara(); P.page = true; return;
      case 'pard': st.para = P.page ? { page: true } : {}; st.intbl = false; return;
      case 'plain': st.look = {}; { const f = fonts.get(deff); if (f?.name) st.look.font = f.name.replace(/;.*$/, '').trim(); st.cp = f?.cp ?? baseCp; } return;
      case 'b': L.b = on; return;
      case 'i': L.i = on; return;
      case 'ul': case 'uld': case 'uldb': case 'ulw': case 'ulwave': case 'ulth': L.u = on; return;
      case 'ulnone': L.u = false; return;
      case 'strike': case 'striked': L.s = on; return;
      case 'super': L.sup = on; L.sub = false; return;
      case 'sub': L.sub = on; L.sup = false; return;
      case 'nosupersub': L.sup = L.sub = false; return;
      case 'caps': case 'scaps': L.caps = on; return;
      case 'v': case 'deleted': L.hide = on; return;
      case 'fs': L.size = n && n > 0 ? Math.min(n, 800) / 2 : undefined; return;
      case 'cf': L.color = colors[n ?? 0]; return;
      case 'cb': case 'highlight': case 'chcbpat': L.bg = n ? colors[n] : undefined; return;
      case 'ql': P.align = undefined; return;
      case 'qc': P.align = 'center'; return;
      case 'qr': P.align = 'right'; return;
      case 'qj': P.align = 'justify'; return;
      case 'li': case 'lin': P.left = n; return;
      case 'ri': P.right = n; return;
      case 'fi': P.first = n; return;
      case 'sb': P.before = n; return;
      case 'sa': P.after = n; return;
      case 'outlinelevel': P.head = n; return;
      case 'intbl': st.intbl = true; return;
      case 'trowd': defs = []; cur = {}; edge = 0; return;
      case 'clcbpat': cur.bg = colors[n ?? 0]; return;
      case 'clbrdrt': case 'clbrdrb': case 'clbrdrl': case 'clbrdrr': cur.line = true; return;
      case 'cellx': if (defs.length < 200) defs.push({ x: n ?? 0, ...cur }); cur = {}; return;
      case 'cell':
        cellParas.push({ p: para() });
        if (row.length < 200) row.push(cellParas);
        cellParas = [];
        return;
      case 'nestcell': cellParas.push({ p: para() }); return;
      case 'nestrow': return;
      case 'row': {
        const cells: Cell[] = row.map((paras, i) => {
          const d = defs[i];
          const from = i ? defs[i - 1]?.x ?? 0 : edge;
          return { paras, width: d ? d.x - from : undefined, bg: d?.bg, line: d?.line };
        });
        if (cells.length) (table ??= []).push(cells);
        row = []; cellParas = [];
        return;
      }
      case 'trleft': edge = n ?? 0; return;
      default:
    }
  };

  let p = 0;
  let skip = 0; // characters to drop after \u
  while (p < b.length) {
    const c = b[p]!;
    if (c === 0x7b) {
      flushHex(); skip = 0;
      if (stack.length > DEPTH) throw new Error('The groups in this file are nested too deeply to be real.');
      stack.push(st);
      st = { ...st, look: { ...st.look }, para: st.para, fresh: true };
      p++;
    } else if (c === 0x7d) {
      flushHex(); skip = 0;
      if (st.dest === 'pict' && stack.at(-1)?.dest !== 'pict') endPict();
      const was = st;
      const up = stack.pop();
      if (!up) break;
      if (was.note && !up.note) {
        const said = runs.map((r) => r.text).join('').replace(/^[\s\u00a0]+/, '').trim();
        ({ runs, mark } = was.note);
        out.notes.push(said.slice(0, 20_000));
        runs.push({ ...up.look, sup: true, sub: false, text: String(out.notes.length) });
        was.para = up.para; was.intbl = up.intbl;
      }
      up.para = was.dest === 'body' ? was.para : up.para;
      up.intbl = was.dest === 'body' ? was.intbl : up.intbl;
      st = up;
      st.fresh = false;
      p++;
      if (!stack.length) break;
    } else if (c === 0x5c) {
      const n = b[p + 1] ?? 0;
      if (n === 0x27) {
        const v = parseInt(ascii(b, p + 2, p + 4), 16);
        p += 4;
        if (skip) { skip--; continue; }
        if (!Number.isNaN(v)) hexRun.push(v);
        st.fresh = false;
        continue;
      }
      if (!(n >= 97 && n <= 122) && !(n >= 65 && n <= 90)) {
        flushHex();
        p += 2;
        if (n === 0x2a) { // \* marks a group that may be ignored
          while (b[p] === 32 || b[p] === 10 || b[p] === 13) p++;
          if (b[p] === 0x5c) { const [w, v, e] = control(b, p + 1); p = e; word(w, v, true); }
          else st.dest = 'skip';
          continue;
        }
        if (skip) { skip--; continue; }
        if (n === 0x7e) put('\u00a0'); else if (n === 0x5f) put('\u2011'); else if (n === 0x2d) put('\u00ad');
        else if (n === 10 || n === 13) word('par', undefined, false);
        else if (n === 0x5c || n === 0x7b || n === 0x7d) put(String.fromCharCode(n));
        continue;
      }
      const [w, v, e] = control(b, p + 1);
      p = e;
      if (w === 'bin') {
        const len = Math.max(0, Math.min(v ?? 0, b.length - p));
        const into = pict as { bin?: Uint8Array } | null;
        if (st.dest === 'pict' && into) into.bin = b.slice(p, p + len);
        p += len;
        continue;
      }
      if (w === 'u' && v !== undefined) {
        flushHex();
        put(String.fromCharCode(v < 0 ? v + 65536 : v));
        skip = st.uc;
        continue;
      }
      flushHex();
      skip = 0;
      word(w, v, false);
    } else if (c === 10 || c === 13 || c === 0) p++;
    else {
      if (skip) { skip--; p++; continue; }
      let e = p + 1;
      while (e < b.length && b[e] !== 0x5c && b[e] !== 0x7b && b[e] !== 0x7d && b[e] !== 10 && b[e] !== 13) e++;
      if (hexRun.length) {
        // The second byte of a two-byte character may be written as a plain letter.
        if (/^(shift_jis|gbk|big5|euc-kr)$/.test(st.cp) && halfOpen(hexRun)) { hexRun.push(c); p++; continue; }
        flushHex();
      }
      st.fresh = false;
      if (st.dest !== 'skip') put(dec(st.cp).decode(b.subarray(p, e)));
      p = e;
    }
  }
  flushHex();
  if (runs.length || mark) endPara();
  if (row.length) (table ??= []).push(row.map((paras) => ({ paras })));
  closeTable();
  for (const k of Object.keys(out.info)) if (!/^(title|author|subject|company|operator|keywords|comment)$/.test(k)) delete out.info[k];
  return out;
}

const halfOpen = (b: number[]): boolean => {
  let open = false;
  for (const v of b) open = open ? false : v > 0x80;
  return open;
};
const same = (a: Run, l: Look) => a.b === l.b && a.i === l.i && a.u === l.u && a.s === l.s && a.sup === l.sup && a.sub === l.sub && a.caps === l.caps && a.size === l.size && a.color === l.color && a.bg === l.bg && a.font === l.font;

function control(b: Uint8Array, p: number): [string, number | undefined, number] {
  let e = p;
  while (e < b.length && e - p < 40 && ((b[e]! >= 97 && b[e]! <= 122) || (b[e]! >= 65 && b[e]! <= 90))) e++;
  const w = ascii(b, p, e);
  let q = e;
  if (b[q] === 0x2d) q++;
  const digits = q;
  while (q < b.length && q - digits < 11 && b[q]! >= 48 && b[q]! <= 57) q++;
  const v = q > digits ? parseInt(ascii(b, e, q), 10) : undefined;
  if (v === undefined) q = e;
  if (b[q] === 32) q++;
  return [w, v, q];
}

/** Outlook wraps web pages in RTF. This takes the page back out, or returns '' when there is none. */
export function htmlFromRtf(b: Uint8Array): string {
  const head = ascii(b, 0, 2000);
  if (!/\\fromhtml1/.test(head)) return '';
  const cp = codepage(+(/\\ansicpg(\d+)/.exec(head)?.[1] ?? 1252));
  const dec = new TextDecoder(cp);
  let out = '';
  let hex: number[] = [];
  const flush = () => { if (hex.length) { out += dec.decode(Uint8Array.from(hex)); hex = []; } };
  let off = false, skip = 0;
  type G = { tag: boolean; drop: boolean; fresh: boolean; off: boolean };
  let g: G = { tag: false, drop: false, fresh: false, off: false };
  const stack: G[] = [];
  const show = () => !g.drop && (g.tag || !off);
  let p = 0;
  while (p < b.length) {
    const c = b[p]!;
    if (c === 0x7b) { flush(); if (stack.length > DEPTH) break; stack.push(g); g = { ...g, fresh: true }; p++; }
    else if (c === 0x7d) { flush(); g = stack.pop() ?? g; p++; }
    else if (c === 0x5c) {
      const n = b[p + 1] ?? 0;
      if (n === 0x27) { const v = parseInt(ascii(b, p + 2, p + 4), 16); p += 4; if (skip) skip--; else if (show() && !Number.isNaN(v)) hex.push(v); continue; }
      flush();
      if (n === 0x2a) {
        p += 2;
        if (b[p] === 0x5c) { const [w, , e] = control(b, p + 1); p = e; if (w === 'htmltag') { g.tag = true; g.drop = false; } else g.drop = true; }
        g.fresh = false;
        continue;
      }
      if (!((n >= 97 && n <= 122) || (n >= 65 && n <= 90))) { p += 2; if (show()) { if (n === 0x7e) out += '&nbsp;'; else if (n === 0x5c || n === 0x7b || n === 0x7d) out += String.fromCharCode(n); } continue; }
      const [w, v, e] = control(b, p + 1);
      p = e;
      if (w === 'bin') { p += Math.max(0, v ?? 0); continue; }
      if (w === 'htmlrtf') { off = v !== 0; continue; }
      if (g.fresh && ['fonttbl', 'colortbl', 'stylesheet', 'info', 'pict'].includes(w)) g.drop = true;
      g.fresh = false;
      if (!show()) continue;
      if (w === 'u' && v !== undefined) { out += String.fromCharCode(v < 0 ? v + 65536 : v); skip = 1; }
      else if (w === 'par' || w === 'line') out += '\n';
      else if (CHAR[w]) out += CHAR[w];
    } else if (c === 10 || c === 13) p++;
    else {
      flush();
      if (skip) { skip--; p++; continue; }
      let e = p + 1;
      while (e < b.length && b[e] !== 0x5c && b[e] !== 0x7b && b[e] !== 0x7d && b[e] !== 10 && b[e] !== 13) e++;
      if (show()) out += dec.decode(b.subarray(p, e));
      p = e;
    }
  }
  flush();
  return out;
}
