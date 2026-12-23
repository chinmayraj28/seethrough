import * as CFBModule from 'cfb';

const CFB = ((CFBModule as unknown as { default?: typeof CFBModule }).default ?? CFBModule) as typeof CFBModule;

export interface Stream { path: string; bytes: Uint8Array }
export interface Ole { streams: Stream[]; folders: string[]; get(path: string): Uint8Array | undefined; has(re: RegExp): boolean }

/** Opens an OLE compound file: old Word, Excel, PowerPoint, Outlook messages, installers. */
export function openOle(b: Uint8Array): Ole {
  let c;
  try {
    c = CFB.parse(b);
  } catch {
    throw new Error('The file is damaged or cut short. Its table of contents cannot be read.');
  }
  const streams: Stream[] = [], folders: string[] = [];
  c.FullPaths.forEach((full, i) => {
    const e = c.FileIndex[i];
    const path = full.replace(/^[^/]*\//, '');
    if (!e || !path || streams.length > 50_000) return;
    if (full.endsWith('/') || e.type !== 2) { folders.push(path); return; }
    if (path === '\u0001Sh33tJ5') return; // added by the library itself
    const raw = e.content ?? [];
    streams.push({ path, bytes: raw instanceof Uint8Array ? raw : Uint8Array.from(raw) });
  });
  if (!streams.length) throw new Error('The file is damaged. Nothing was found inside it.');
  const map = new Map(streams.map((s) => [s.path.toLowerCase(), s.bytes]));
  return { streams, folders, get: (p) => map.get(p.toLowerCase()), has: (re) => streams.some((s) => re.test(s.path)) };
}

/** Packs streams into a new container. */
export function writeOle(streams: Stream[]): Uint8Array {
  const c = CFB.utils.cfb_new();
  for (const s of streams) CFB.utils.cfb_add(c, `/${s.path}`, s.bytes);
  CFB.utils.cfb_del(c, '/\u0001Sh33tJ5');
  return Uint8Array.from(CFB.write(c, { type: 'array' }) as ArrayLike<number>);
}

const cp = (n: number) => { try { return new TextDecoder(n === 65001 ? 'utf-8' : n === 932 ? 'shift_jis' : n === 936 ? 'gbk' : n === 949 ? 'euc-kr' : n === 950 ? 'big5' : n === 10000 ? 'macintosh' : `windows-${n}`); } catch { return new TextDecoder('windows-1252'); } };

/** Title, author and dates from the SummaryInformation stream. */
export function summary(o: Ole): [string, string][] {
  const b = o.get('\u0005SummaryInformation');
  const out: [string, string][] = [];
  if (!b || b.length < 48) return out;
  const v = new DataView(b.buffer, b.byteOffset, b.length);
  const at = v.getUint32(44, true);
  if (at + 8 > b.length) return out;
  const n = Math.min(200, v.getUint32(at + 4, true));
  const names: Record<number, string> = { 2: 'Title', 3: 'Subject', 4: 'Author', 8: 'Last saved by', 12: 'Created', 13: 'Changed', 18: 'Written with' };
  let dec = cp(1252);
  for (let i = 0; i < n; i++) {
    const e = at + 8 + i * 8;
    if (e + 8 > b.length) break;
    const id = v.getUint32(e, true), p = at + v.getUint32(e + 4, true);
    if (p + 8 > b.length) continue;
    const type = v.getUint32(p, true);
    if (id === 1 && type === 2) dec = cp(v.getUint16(p + 4, true));
    else if (names[id] && type === 30) {
      const len = v.getUint32(p + 4, true);
      const s = dec.decode(b.subarray(p + 8, Math.min(b.length, p + 8 + len))).replace(/\0[\s\S]*$/, '').trim();
      if (s) out.push([names[id]!, s]);
    } else if (names[id] && type === 64 && p + 12 <= b.length) {
      const d = filetime(v, p + 4);
      if (d) out.push([names[id]!, d.toISOString().slice(0, 16).replace('T', ' ')]);
    }
  }
  return out;
}

export function filetime(v: DataView, p: number): Date | undefined {
  if (p + 8 > v.byteLength) return undefined;
  const ms = Number(v.getBigUint64(p, true) / 10000n) - 11644473600000;
  return ms > 0 && ms < 4e12 ? new Date(ms) : undefined;
}

export type DocBlock = { text: string } | { rows: string[][] };

/** The text of a Word 97 to 2003 document, read through its piece table. */
export function wordText(o: Ole): { main: DocBlock[]; notes: string[] } {
  const w = o.get('WordDocument');
  if (!w || w.length < 0x60) throw new Error('This file has no Word text in it.');
  const v = new DataView(w.buffer, w.byteOffset, w.length);
  const flags = v.getUint16(0x0a, true);
  if (flags & 0x0100) throw new Error('This document is locked with a password.');
  const ansi = new TextDecoder('windows-1252'), wide = new TextDecoder('utf-16le');
  let text = '';
  let main = 0, foot = 0;
  const fib = v.getUint16(2, true);
  if (fib >= 0xc1 && w.length >= 0x1aa) {
    const t = o.get(flags & 0x0200 ? '1Table' : '0Table');
    if (!t) throw new Error('The document is damaged. The table that puts its text in order is missing.');
    main = v.getUint32(0x4c, true);
    foot = v.getUint32(0x50, true);
    const from = v.getUint32(0x1a2, true), len = v.getUint32(0x1a6, true);
    const tv = new DataView(t.buffer, t.byteOffset, t.length);
    let p = from;
    const stop = Math.min(t.length, from + len);
    while (p + 3 <= stop && t[p] === 1) p += 3 + tv.getUint16(p + 1, true);
    if (p + 5 > stop || t[p] !== 2) throw new Error('The document is damaged. The table that puts its text in order cannot be read.');
    const n = Math.floor((Math.min(tv.getUint32(p + 1, true), stop - p - 5) - 4) / 12);
    p += 5;
    const parts: string[] = [];
    let total = 0;
    for (let i = 0; i < n; i++) {
      const count = tv.getUint32(p + (i + 1) * 4, true) - tv.getUint32(p + i * 4, true);
      const fc = tv.getUint32(p + (n + 1) * 4 + i * 8 + 2, true);
      if (count <= 0 || (total += count) > 64e6) continue;
      const small = (fc & 0x40000000) !== 0;
      const at = small ? (fc & 0x3fffffff) / 2 : fc;
      parts.push((small ? ansi : wide).decode(w.subarray(at, at + count * (small ? 1 : 2))));
    }
    text = parts.join('');
  } else {
    // Word 6 and 95 keep one run of 8-bit text.
    const a = v.getUint32(0x18, true), z = v.getUint32(0x1c, true);
    if (z <= a || a > w.length) throw new Error('This document comes from a version of Word that this view cannot read.');
    text = ansi.decode(w.subarray(a, z));
    main = v.getUint32(0x34, true) || text.length;
  }
  if (!text) throw new Error('The document is damaged. No text could be recovered.');
  const notes = foot ? layout(text.slice(main, main + foot)).map((x) => ('text' in x ? x.text : '')).filter((s) => s.trim()) : [];
  return { main: layout(text.slice(0, main || undefined)), notes };
}

/** Turns Word's control characters into paragraphs and tables. */
export function layout(s: string): DocBlock[] {
  // Fields hold an instruction, then what is shown.
  let out = '';
  const fields: boolean[] = [];
  for (const c of s) {
    if (c === '\x13') fields.push(true);
    else if (c === '\x14') { if (fields.length) fields[fields.length - 1] = false; }
    else if (c === '\x15') fields.pop();
    else if (!fields.includes(true)) out += c;
  }
  const blocks: DocBlock[] = [];
  let rows: string[][] | null = null;
  let row: string[] = [];
  let cell = '';
  const tidy = (t: string) => t.replace(/\x0b/g, '\n').replace(/\x1e/g, '\u2011').replace(/\x1f/g, '\u00ad').replace(/[\x00-\x08\x0e-\x1d]/g, '');
  const shut = () => { if (row.length) (rows ??= []).push(row); row = []; if (rows) blocks.push({ rows }); rows = null; };
  let open = false; // the last mark closed a cell
  for (const part of out.split(/([\r\x07\x0c])/)) {
    if (part === '\x07') {
      // A cell mark straight after another one ends the row.
      if (open && !cell) { (rows ??= []).push(row); row = []; open = false; } else { row.push(tidy(cell)); cell = ''; open = true; }
    } else if (part === '\r' || part === '\x0c') {
      if (row.length) { cell += '\n'; continue; }
      shut();
      blocks.push({ text: tidy(cell) });
      cell = '';
      open = false;
    } else if (part) { cell += part; }
  }
  shut();
  if (cell.trim()) blocks.push({ text: tidy(cell) });
  return blocks;
}

export interface OldSlide { title: string; lines: string[]; notes: string[] }

interface Atom { type: number; inst: number; box: boolean; from: number; to: number }
function atoms(v: DataView, from: number, to: number): Atom[] {
  const out: Atom[] = [];
  let p = from;
  while (p + 8 <= to && out.length < 500_000) {
    const vi = v.getUint16(p, true), len = v.getUint32(p + 4, true);
    out.push({ type: v.getUint16(p + 2, true), inst: vi >> 4, box: (vi & 15) === 15, from: p + 8, to: Math.min(to, p + 8 + len) });
    p += 8 + len;
  }
  return out;
}

/** Slide text from a PowerPoint 97 to 2003 file, in slide order. */
export function slideText(o: Ole): OldSlide[] {
  const b = o.get('PowerPoint Document');
  if (!b) throw new Error('This file has no PowerPoint slides in it.');
  const v = new DataView(b.buffer, b.byteOffset, b.length);
  const user = o.get('Current User');
  if (user && user.length >= 20 && new DataView(user.buffer, user.byteOffset).getUint32(12, true) === 0xf3d1c4df) throw new Error('This presentation is locked with a password.');
  // Every save appends. The newest edit says where each object now lives.
  const where = new Map<number, number>();
  let docRef = 0;
  let at = user && user.length >= 20 ? new DataView(user.buffer, user.byteOffset).getUint32(16, true) : 0;
  const seen = new Set<number>();
  while (at > 0 && at + 36 <= b.length && !seen.has(at) && seen.size < 1000 && v.getUint16(at + 2, true) === 4085) {
    seen.add(at);
    docRef ||= v.getUint32(at + 24, true);
    const dir = v.getUint32(at + 20, true);
    if (dir + 8 <= b.length && v.getUint16(dir + 2, true) === 6002) {
      const stop = Math.min(b.length, dir + 8 + v.getUint32(dir + 4, true));
      for (let p = dir + 8; p + 4 <= stop; ) {
        const e = v.getUint32(p, true), id = e & 0xfffff, n = e >>> 20;
        p += 4;
        for (let i = 0; i < n && p + 4 <= stop; i++, p += 4) if (!where.has(id + i)) where.set(id + i, v.getUint32(p, true));
      }
    }
    at = v.getUint32(at + 16, true);
  }
  const text = (a: Atom): string[] => {
    const raw = a.type === 4000 ? new TextDecoder('utf-16le').decode(b.subarray(a.from, a.to)) : new TextDecoder('windows-1252').decode(b.subarray(a.from, a.to));
    return raw.split('\r').map((s) => s.replace(/\x0b/g, '\n').replace(/[\x00-\x08\x0e-\x1f]/g, '').trim()).filter(Boolean);
  };
  const inside = (from: number, to: number, deep = 0): string[] => {
    const out: string[] = [];
    if (deep > 30) return out;
    for (const a of atoms(v, from, to)) {
      if (a.type === 4000 || a.type === 4008) out.push(...text(a));
      else if (a.box || a.type === 0xf00d) out.push(...inside(a.from, a.to, deep + 1));
    }
    return out;
  };
  const record = (id: number, type: number): Atom | undefined => {
    const p = where.get(id);
    if (p === undefined || p + 8 > b.length || v.getUint16(p + 2, true) !== type) return undefined;
    return atoms(v, p, Math.min(b.length, p + 8 + v.getUint32(p + 4, true)))[0];
  };
  const doc = record(docRef, 1000) ?? atoms(v, 0, b.length).filter((a) => a.type === 1000).at(-1);
  if (!doc) throw new Error('The presentation is damaged. Its slide list cannot be found.');
  const slides: (OldSlide & { ref: number })[] = [];
  const notes = new Map<number, string[]>();
  for (const l of atoms(v, doc.from, doc.to)) {
    if (l.type !== 4080 || (l.inst !== 0 && l.inst !== 2)) continue;
    let one: OldSlide & { ref: number } | null = null;
    let kind = -1;
    for (const a of atoms(v, l.from, l.to)) {
      if (a.type === 1011 && a.to - a.from >= 16) {
        const ref = v.getUint32(a.from, true);
        if (l.inst === 2) {
          const r = record(ref, 1008);
          if (!r) continue;
          const head = atoms(v, r.from, r.to).find((x) => x.type === 1009);
          if (head) notes.set(v.getUint32(head.from, true), inside(r.from, r.to));
          continue;
        }
        one = { ref, title: '', lines: [], notes: [] };
        (one as { id?: number }).id = v.getUint32(a.from + 12, true);
        slides.push(one);
      } else if (a.type === 3999) kind = v.getUint32(a.from, true);
      else if (one && (a.type === 4000 || a.type === 4008)) {
        const t = text(a);
        if ((kind === 0 || kind === 6) && !one.title) one.title = t.join(' '); else one.lines.push(...t);
      }
    }
  }
  for (const s of slides) {
    const r = record(s.ref, 1006);
    // Text boxes are stored with the drawing, not in the outline.
    if (r) for (const t of inside(r.from, r.to)) if (t !== s.title && !s.lines.includes(t)) s.lines.push(t);
    s.notes = (notes.get((s as { id?: number }).id ?? -1) ?? []).filter((t) => t !== '*');
  }
  if (!slides.length) {
    const lines = inside(0, b.length);
    if (!lines.length) throw new Error('The presentation is damaged. No text could be recovered.');
    return [{ title: '', lines: [...new Set(lines)], notes: [] }];
  }
  return slides;
}

/** Pictures stored in a PowerPoint "Pictures" stream. */
export function slidePictures(o: Ole): Uint8Array[] {
  const b = o.get('Pictures');
  const out: Uint8Array[] = [];
  if (!b) return out;
  const v = new DataView(b.buffer, b.byteOffset, b.length);
  for (let p = 0; p + 8 <= b.length && out.length < 500; ) {
    const inst = v.getUint16(p, true) >> 4, type = v.getUint16(p + 2, true), len = v.getUint32(p + 4, true);
    if (type < 0xf018 || type > 0xf117) break;
    if (type === 0xf01d || type === 0xf01e || type === 0xf02a) {
      const twice = [0x46b, 0x6e3, 0x6e1].includes(inst);
      out.push(b.subarray(p + 8 + (twice ? 33 : 17), Math.min(b.length, p + 8 + len)));
    }
    p += 8 + len;
  }
  return out;
}
