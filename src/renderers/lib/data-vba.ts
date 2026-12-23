import { latin } from './data-bin';

/** Unpacks Office's own compression for macro source ([MS-OVBA] 2.4.1). */
export function unpackVba(b: Uint8Array, at: number, max = 4_000_000): Uint8Array {
  const out: number[] = [];
  if (b[at] !== 1) throw new Error('This macro is damaged.');
  let p = at + 1;
  while (p + 2 <= b.length && out.length < max) {
    const head = b[p]! | (b[p + 1]! << 8);
    if (((head >> 12) & 7) !== 3) break;
    const end = Math.min(b.length, p + (head & 0xfff) + 3);
    const start = out.length;
    p += 2;
    if (!(head & 0x8000)) { while (p < end) out.push(b[p++]!); continue; }
    while (p < end) {
      const flags = b[p++]!;
      for (let k = 0; k < 8 && p < end; k++) {
        if (!((flags >> k) & 1)) { out.push(b[p++]!); continue; }
        if (p + 1 >= end) { p = end; break; }
        const t = b[p]! | (b[p + 1]! << 8);
        p += 2;
        const bits = Math.max(4, Math.ceil(Math.log2(out.length - start)));
        const len = (t & (0xffff >> bits)) + 3, off = (t >> (16 - bits)) + 1;
        if (off > out.length) throw new Error('This macro is damaged.');
        for (let i = 0; i < len; i++) out.push(out[out.length - off]!);
      }
    }
  }
  return Uint8Array.from(out);
}

/** Finds and unpacks the source text inside one macro stream. Nothing is run. */
export function macroText(b: Uint8Array): string {
  const s = latin(b);
  for (let i = s.indexOf('\0Attribut'); i > 0; i = s.indexOf('\0Attribut', i + 1)) {
    // "Attribut" begins right after the first flag byte of the packed block.
    if (b[i - 3] !== 1) continue;
    try { return latin(unpackVba(b, i - 3)).replace(/^(Attribute VB_[^\r\n]*\r?\n)+/, '').trim(); } catch { /* keep looking */ }
  }
  return '';
}
