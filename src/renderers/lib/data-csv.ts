import { MB } from '../../core/bytes';
import { pause } from './data-bin';

const STEP = 32; // one saved offset for this many rows

/** Splits text into rows of fields. Quotes may hold separators and line breaks. */
export function splitRows(s: string, sep: string, max = Infinity): string[][] {
  const out: string[][] = [];
  let row: string[] = [];
  let i = 0;
  while (i < s.length && out.length < max) {
    if (s[i] === '"') {
      let v = '';
      let j = i + 1;
      for (;;) {
        const e = s.indexOf('"', j);
        if (e < 0) { v += s.slice(j); j = s.length; break; }
        v += s.slice(j, e);
        if (s[e + 1] === '"') { v += '"'; j = e + 2; continue; }
        j = e + 1;
        break;
      }
      // Text after a closing quote is kept, the way spreadsheets do.
      let e = j;
      while (e < s.length && s[e] !== sep && s[e] !== '\n' && s[e] !== '\r') e++;
      row.push(v + s.slice(j, e));
      i = e;
    } else {
      let e = i;
      while (e < s.length && s[e] !== sep && s[e] !== '\n' && s[e] !== '\r') e++;
      row.push(s.slice(i, e));
      i = e;
    }
    if (s[i] === sep) { i++; if (i < s.length && s[i] !== '\n' && s[i] !== '\r') continue; row.push(''); }
    if (s[i] === '\r') i++;
    if (s[i] === '\n') i++;
    out.push(row);
    row = [];
  }
  if (row.length) out.push(row);
  return out;
}

/** Picks the separator that splits the first lines most evenly. */
export function sniff(sample: string, ext = ''): string {
  const said = /^\uFEFF?sep=(.)\r?\n/i.exec(sample);
  if (said) return said[1]!;
  let best = ext === 'tsv' ? '\t' : ',';
  let top = 0;
  for (const sep of [',', '\t', ';', '|']) {
    const rows = splitRows(sample, sep, 60);
    if (rows.length > 1) rows.pop(); // the sample may end inside a row
    const n = rows.filter((r) => r.length > 1 || r[0] !== '').map((r) => r.length);
    if (!n.length) continue;
    const tally = new Map<number, number>();
    for (const x of n) tally.set(x, (tally.get(x) ?? 0) + 1);
    const [cols, times] = [...tally].sort((a, b) => b[1] - a[1] || b[0] - a[0])[0]!;
    if (cols < 2) continue;
    const score = (times / n.length) * 10 + Math.min(cols, 20) / 10 + (sep === best ? 0.3 : 0);
    if (score > top) { top = score; best = sep; }
  }
  return best;
}

/** A table on disk: only row positions are kept in memory, and rows are read when shown. */
export class Csv {
  rows = 0;
  columns = 0;
  /** Row where a quote opened and never closed, or -1. */
  unclosed = -1;
  done = false;
  private at: number[] = [];
  private end = 0;
  private blocks = new Map<number, Promise<string[][]>>();
  private constructor(readonly file: Blob, readonly sep: string, private readonly start: number, private readonly enc: string, readonly encoding: string) {}

  static async open(file: Blob, ext = '', forced?: string): Promise<Csv> {
    let head = new Uint8Array(await file.slice(0, 256 * 1024).arrayBuffer());
    let enc = 'utf-8', said = 'UTF-8';
    if ((head[0] === 0xff && head[1] === 0xfe) || (head[0] === 0xfe && head[1] === 0xff)) {
      if (file.size > 256 * MB) throw new Error('UTF-16 tables can be opened up to 256 MB.');
      said = 'UTF-16';
      file = new Blob([new TextDecoder(head[0] === 0xff ? 'utf-16le' : 'utf-16be').decode(await file.arrayBuffer())]);
      head = new Uint8Array(await file.slice(0, 256 * 1024).arrayBuffer());
    } else try { new TextDecoder('utf-8', { fatal: true }).decode(head, { stream: true }); } catch { enc = 'windows-1252'; said = 'Windows-1252'; }
    const start = head[0] === 0xef && head[1] === 0xbb && head[2] === 0xbf ? 3 : 0;
    const sample = new TextDecoder(enc).decode(head.subarray(start));
    const sep = forced ?? sniff(sample, ext);
    const skip = /^sep=.\r?\n/i.exec(sample)?.[0].length ?? 0;
    return new Csv(file, sep, start + skip, enc, said);
  }

  /** Finds where rows begin. Calls `tick` after each part so the first rows can show early. */
  async index(tick: (done: number) => void | Promise<void>, signal?: AbortSignal): Promise<void> {
    const sep = this.sep.charCodeAt(0);
    let quoted = false, was = false, fresh = true, cols = 1, any = false, rowAt = this.start, opened = -1, cr = false;
    const { file, at } = this;
    const finish = (next: number) => {
      if (this.rows % STEP === 0) at.push(rowAt);
      this.rows++;
      if (cols > this.columns) this.columns = cols;
      rowAt = next;
      this.end = next;
      cols = 1;
      fresh = true;
      any = false;
    };
    let part = MB;
    for (let base = this.start; base < file.size; base += part, part = 4 * MB) {
      const b = new Uint8Array(await file.slice(base, base + part).arrayBuffer());
      if (signal?.aborted) return;
      if (cr && b[0] !== 10) finish(base);
      for (let i = 0; i < b.length; i++) {
        const c = b[i]!;
        if (quoted) { if (c === 34) { quoted = false; was = true; } continue; }
        if (c === 34) { if (fresh || was) { if (fresh) opened = this.rows; quoted = true; fresh = false; any = true; } was = false; continue; }
        was = false;
        if (c === sep) { cols++; fresh = true; any = true; }
        else if (c === 10) finish(base + i + 1);
        else if (c !== 13) { fresh = false; any = true; }
        else if (b[i + 1] !== 10 && i + 1 < b.length) finish(base + i + 1);
      }
      cr = !quoted && b.at(-1) === 13;
      await tick(Math.min(1, (base + part) / file.size));
      await pause();
    }
    if (quoted) this.unclosed = opened;
    if (any || quoted) finish(file.size);
    this.done = true;
    await tick(1);
  }

  private block(n: number): Promise<string[][]> {
    let b = this.blocks.get(n);
    if (!b) {
      const to = this.at[n + 1] ?? (this.done ? this.file.size : this.end);
      b = this.file.slice(this.at[n], Math.min(to, this.at[n]! + 64 * MB)).arrayBuffer().then((x) => splitRows(new TextDecoder(this.enc).decode(x), this.sep, STEP));
      if (this.blocks.size > 400) this.blocks.delete(this.blocks.keys().next().value!);
      if (this.at[n + 1] !== undefined || this.done) this.blocks.set(n, b);
    }
    return b;
  }
  async row(i: number): Promise<string[]> { return (await this.block(Math.floor(i / STEP)))[i % STEP] ?? []; }

  /** Next row at or after `from` that contains the text. */
  async find(q: string, from: number, signal?: AbortSignal): Promise<number> {
    q = q.toLowerCase();
    let t = performance.now();
    for (let n = Math.floor(from / STEP); n < this.at.length; n++) {
      const b = await this.block(n);
      for (let k = 0; k < b.length; k++) {
        const i = n * STEP + k;
        if (i >= from && i < this.rows && b[k]!.some((v) => v.toLowerCase().includes(q))) return i;
      }
      if (performance.now() - t > 30) { await pause(); t = performance.now(); if (signal?.aborted) return -1; }
    }
    return -1;
  }
}

/** Numbers that print exactly as written become numbers, so they line up. "007" stays text. */
export const cell = (s: string): string | number => {
  if (!s || s.length > 17 || s.charCodeAt(0) > 57) return s;
  const n = Number(s);
  return String(n) === s ? n : s;
};

/** Whether the first row looks like names rather than data. */
export function hasHeader(rows: string[][]): boolean {
  const [a, ...rest] = rows;
  if (!a || !rest.length) return false;
  if (a.some((x) => x.trim() === '' || typeof cell(x) === 'number') || new Set(a).size < a.length) return a.every((x) => typeof cell(x) !== 'number') && a.some((x) => x !== '') && rest.some((r) => r.some((x) => typeof cell(x) === 'number'));
  return true;
}
