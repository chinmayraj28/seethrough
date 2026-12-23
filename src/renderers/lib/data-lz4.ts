import { Reader } from './data-bin';

const BAD = 'The compressed data is damaged.';

/** Unpacks an LZ4 frame, including frames whose blocks refer to earlier ones. */
export function lz4Frame(b: Uint8Array, size: number): Uint8Array {
  const r = new Reader(b);
  if (r.u32() !== 0x184d2204) throw new Error(BAD);
  const flags = r.u8();
  r.skip(1 + (flags & 8 ? 8 : 0) + (flags & 1 ? 4 : 0) + 1);
  const out = new Uint8Array(size);
  let o = 0;
  while (o < size) {
    const n = r.u32();
    if (!n) break;
    const block = r.bytes(n & 0x7fffffff);
    if (n >>> 31) { if (o + block.length > size) throw new Error(BAD); out.set(block, o); o += block.length; } else o = lz4Block(block, out, o);
    if (flags & 16) r.skip(4);
  }
  return out;
}

function lz4Block(b: Uint8Array, out: Uint8Array, o: number): number {
  let i = 0;
  while (i < b.length) {
    const t = b[i++]!;
    let n = t >> 4;
    if (n === 15) { let x; do { x = b[i++] ?? 0; n += x; } while (x === 255); }
    if (i + n > b.length || o + n > out.length) throw new Error(BAD);
    out.set(b.subarray(i, i + n), o);
    i += n;
    o += n;
    if (i >= b.length) break;
    const back = b[i]! | ((b[i + 1] ?? 0) << 8);
    i += 2;
    let m = (t & 15) + 4;
    if (m === 19) { let x; do { x = b[i++] ?? 0; m += x; } while (x === 255); }
    if (!back || back > o || o + m > out.length) throw new Error(BAD);
    for (const end = o + m; o < end; o++) out[o] = out[o - back]!;
  }
  return o;
}
