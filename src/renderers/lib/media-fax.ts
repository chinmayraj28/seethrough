/*
 * Fax (CCITT) and LZW decoding for TIFF. utif2 has both, but a few wrong bytes can keep its versions
 * busy for minutes. These stop at the first code that makes no sense and keep what was read so far.
 */

type Codes = Record<string, number>;
const key = (s: string) => (1 << s.length) | parseInt(s, 2);
const MODES: [string, number][] = [['1', 0], ['011', 1], ['000011', 2], ['0000011', 3], ['010', -1], ['000010', -2], ['0000010', -3], ['0001', 10], ['001', 11]];

/** `lens` holds the run-length codes for white and black, as text of ones and zeros. `kind`: 2 = RLE, 3 = Group 3, 4 = Group 4. */
export function fax(lens: Codes[], kind: 2 | 3 | 4, b: Uint8Array, at: number, len: number, out: Uint8Array, to: number, width: number, lsb: boolean, twoD: boolean, most = Infinity): number {
  const runs = lens.map((t) => new Map(Object.entries(t).map(([s, n]) => [key(s), n])));
  const modes = new Map(MODES.map(([s, n]) => [key(s), n]));
  const end = Math.min(b.length, at + len) * 8, stride = Math.ceil(width / 8);
  const rows = Math.min(most, Math.floor((out.length - to) / stride)); // a strip must not run on into the next one
  let p = at * 8, row = 0;
  const bit = () => { const x = b[p >> 3]!; const v = lsb ? (x >> (p & 7)) & 1 : (x >> (7 - (p & 7))) & 1; p++; return v; };
  const code = (m: Map<number, number>) => {
    let k = 1;
    for (let i = 0; i < 13 && p < end; i++) { k = (k << 1) | bit(); const v = m.get(k); if (v !== undefined) return v; }
    return -99;
  };
  const run = (black: number) => { let n = 0; for (;;) { const v = code(runs[black]!); if (v < 0) return -1; n += v; if (v < 64) return n; if (n > width) return -1; } };
  /** Skips fill and the end-of-line mark, if one is next. */
  const eol = () => { const from = p; let zeros = 0; while (p < end && !bit()) zeros++; if (zeros >= 11 && p <= end) return true; p = from; return false; };
  // A line is the list of places where the colour changes, starting from white.
  let above: number[] = [];
  while (row < rows && p < end) {
    let flat = kind !== 4;
    if (kind === 3) {
      let marks = 0;
      while (eol()) { marks++; if (twoD) flat = bit() === 1; if (marks > 5) return row; }
      if (!marks && twoD && row) return row;
    }
    const line: number[] = [];
    let a = 0, black = 0, ok = true;
    if (flat) {
      while (a < width) { const n = run(black); if (n < 0 || a + n > width) { ok = false; break; } a += n; line.push(a); black ^= 1; }
    } else {
      let first = true;
      while (a < width) {
        const m = code(modes);
        if (m === -99) { ok = false; break; }
        let i = 0;
        while (i < above.length && (above[i]! < a || (above[i] === a && !first) || (i & 1) !== black)) i++;
        const b1 = above[i] ?? width, b2 = above[i + 1] ?? width;
        if (m === 10) a = b2;
        else if (m === 11) {
          const x = run(black), y = x < 0 ? -1 : run(black ^ 1);
          if (y < 0 || a + x + y > width) { ok = false; break; }
          line.push(a + x, a + x + y); a += x + y;
        } else {
          const n = b1 + m;
          if (n < a || n > width) { ok = false; break; }
          line.push(n); a = n; black ^= 1;
        }
        first = false;
      }
    }
    if (!ok) {
      // Only Group 3 has marks to pick the picture up from again.
      if (kind !== 3 || twoD) return row;
      let zeros = 0;
      while (p < end) { if (bit()) { if (zeros >= 11) break; zeros = 0; } else zeros++; }
      p -= 12;
    }
    const base = to + row * stride;
    for (let i = 0; i < line.length; i += 2) for (let x = line[i]!, z = line[i + 1] ?? width; x < z; x++) out[base + (x >> 3)]! |= 128 >> (x & 7);
    above = line;
    row++;
    if (kind === 2) p = (p + 7) & ~7;
  }
  return row;
}

/** TIFF LZW. Returns how many bytes were written. */
export function lzw(b: Uint8Array, at: number, len: number, out: Uint8Array, to: number): number {
  const end = Math.min(b.length, at + len), old = b[at] === 0 && (b[at + 1]! & 1) === 1; // the first versions packed bits the other way round
  const prefix = new Uint16Array(4097), tail = new Uint8Array(4097), size = new Uint16Array(4097);
  for (let i = 0; i < 256; i++) { tail[i] = i; size[i] = 1; }
  let next = 258, width = 9, last = -1, have = 0, bits = 0, o = to;
  for (let i = at; ;) {
    while (have < width && i < end) { bits = old ? bits | (b[i++]! << have) : ((bits << 8) | b[i++]!) >>> 0; have += 8; }
    if (have < width) break;
    let c: number;
    if (old) { c = bits & ((1 << width) - 1); bits >>>= width; have -= width; } else { have -= width; c = (bits >>> have) & ((1 << width) - 1); bits &= (1 << have) - 1; }
    if (c === 257) break;
    if (c === 256) { next = 258; width = 9; last = -1; continue; }
    if (c > next || (c === next && last < 0) || (last < 0 && c > 255)) break;
    const n = c === next ? size[last]! + 1 : size[c]!;
    let k = c === next ? last : c, q = o + n - 1;
    if (c === next) q--;
    for (let left = c === next ? n - 1 : n; left > 0; left--, k = prefix[k]!) { if (q < out.length) out[q] = tail[k]!; q--; }
    const head = out[o] ?? 0;
    if (c === next && o + n - 1 < out.length) out[o + n - 1] = head;
    if (last >= 0 && next < 4096) { prefix[next] = last; tail[next] = head; size[next] = size[last]! + 1; next++; }
    o += n;
    if (o >= out.length) break;
    last = c;
    const edge = old ? next : next + 1;
    width = edge >= 2048 ? 12 : edge >= 1024 ? 11 : edge >= 512 ? 10 : 9;
  }
  return Math.min(o, out.length) - to;
}
