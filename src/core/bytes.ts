// Small byte helpers shared by the shell, the frame and the renderers.

export const MB = 1024 * 1024;

export function size(n: number): string {
  if (n < 1024) return `${n} ${n === 1 ? 'byte' : 'bytes'}`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let i = -1;
  do {
    n /= 1024;
    i++;
  } while (n >= 1024 && i < units.length - 1);
  return `${n < 10 ? n.toFixed(1) : Math.round(n)} ${units[i]}`;
}

export const hex = (n: number, w = 2) => n.toString(16).padStart(w, '0');

export function ascii(b: Uint8Array, from = 0, to = b.length): string {
  let s = '';
  for (let i = from; i < Math.min(to, b.length); i++) s += String.fromCharCode(b[i]!);
  return s;
}

export function startsWith(b: Uint8Array, sig: number[] | string, at = 0): boolean {
  if (at + sig.length > b.length) return false;
  for (let i = 0; i < sig.length; i++) {
    const v = typeof sig === 'string' ? sig.charCodeAt(i) : sig[i]!;
    if (v >= 0 && b[at + i] !== v) return false;
  }
  return true;
}

export function indexOf(b: Uint8Array, needle: string, from = 0, to = b.length): number {
  const end = Math.min(to, b.length) - needle.length;
  outer: for (let i = from; i <= end; i++) {
    for (let j = 0; j < needle.length; j++) if (b[i + j] !== needle.charCodeAt(j)) continue outer;
    return i;
  }
  return -1;
}

export type Material = 'empty' | 'text' | 'mixed' | 'dense';

/**
 * Sorts a block of bytes the way a baggage scanner sorts materials.
 * Text is orange, structured binary is green, compressed data is blue.
 */
export function material(b: Uint8Array): { kind: Material; density: number } {
  if (!b.length) return { kind: 'empty', density: 0 };
  const seen = new Uint32Array(256);
  let zero = 0;
  let print = 0;
  for (const v of b) {
    seen[v]!++;
    if (v === 0) zero++;
    if ((v >= 32 && v < 127) || v === 9 || v === 10 || v === 13) print++;
  }
  let e = 0;
  for (const c of seen) if (c) e -= (c / b.length) * Math.log2(c / b.length);
  const max = Math.min(8, Math.log2(b.length)) || 1;
  const density = e / max;
  if (zero / b.length > 0.97) return { kind: 'empty', density };
  if (print / b.length > 0.88) return { kind: 'text', density };
  return { kind: density > 0.9 ? 'dense' : 'mixed', density };
}

/** Samples a file into `cells` blocks without reading all of it. */
export async function portrait(file: Blob, cells: number) {
  const n = Math.max(1, Math.min(cells, Math.ceil(file.size / 16)));
  const step = file.size / n;
  const take = Math.min(256, Math.max(16, Math.floor(step)));
  const out: { kind: Material; density: number }[] = [];
  if (file.size <= 32 * MB) {
    const all = new Uint8Array(await file.arrayBuffer());
    for (let i = 0; i < n; i++) {
      const at = Math.floor(i * step);
      out.push(material(all.subarray(at, at + take)));
    }
    return out;
  }
  for (let i = 0; i < n; i += 64) {
    const part = Array.from({ length: Math.min(64, n - i) }, async (_, j) => {
      const at = Math.floor((i + j) * step);
      return material(new Uint8Array(await file.slice(at, at + take).arrayBuffer()));
    });
    out.push(...(await Promise.all(part)));
  }
  return out;
}
