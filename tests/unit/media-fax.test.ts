import { readFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
import { expect, it } from 'vitest';
import { decodePage, directories } from '../../src/renderers/lib/media-tiff';
import { lzw } from '../../src/renderers/lib/media-fax';

const read = (n: string) => new Uint8Array(readFileSync(new URL(`../fixtures/media/${n}`, import.meta.url)));

/** Builds a one-strip TIFF around the given data. */
function tiff(width: number, height: number, data: Uint8Array, compression: number, extra: [number, number][] = [], bits = 1, spp = 1) {
  const tags = ([[256, width], [257, height], [258, bits], [259, compression], [262, bits === 1 ? 0 : 1], [273, 8], [277, spp], [278, height], [279, data.length], ...extra] as [number, number][]).sort((a, b) => a[0] - b[0]);
  const out = new Uint8Array(8 + data.length + 2 + tags.length * 12 + 4), v = new DataView(out.buffer);
  out.set([0x49, 0x49, 42, 0]); v.setUint32(4, 8 + data.length, true); out.set(data, 8);
  let p = 8 + data.length; v.setUint16(p, tags.length, true); p += 2;
  for (const [t, x] of tags) { v.setUint16(p, t, true); v.setUint16(p + 2, 4, true); v.setUint32(p + 4, 1, true); v.setUint32(p + 8, x, true); p += 12; }
  return out;
}
const pack = (s: string) => new Uint8Array((s.replace(/ /g, '').padEnd(Math.ceil(s.replace(/ /g, '').length / 8) * 8, '0').match(/.{8}/g) ?? []).map((x) => parseInt(x, 2)));
const row = async (b: Uint8Array) => { const d = directories(b); const p = await decodePage(b, d.pages[0]!, d.le); return Array.from({ length: p.height }, (_, y) => Array.from({ length: p.width }, (_, x) => (p.rgba[(y * p.width + x) * 4]! > 127 ? '.' : '#')).join('')); };

it('reads Group 4 lines: horizontal, vertical and pass codes', async () => {
  // Line 1: 2 white, 3 black, rest white. Line 2: same edges moved by V0 and VR1. Line 3: pass over them.
  const bits = '001 0111 10  1  1 011 1  0001 1'.replace(/ {2}/g, ' ');
  expect(await row(tiff(8, 3, pack(bits), 4))).toEqual(['..###...', '..####..', '........']);
});

it('reads the plain run-length kind', async () => {
  expect(await row(tiff(8, 1, pack('0111 10 1000'), 2))).toEqual(['..###...']);
});

it('stops at nonsense instead of hanging', async () => {
  const junk = new Uint8Array(200_000).map((_, i) => (i * 7919 + (i >> 3) * 31) & 255), t = Date.now();
  for (const how of [2, 3, 4]) await row(tiff(1728, 2000, junk, how));
  expect(Date.now() - t).toBeLessThan(3000);
});

it('reads LZW, including a code that is used as it is defined', () => {
  const codes = [256, 65, 258, 259, 66, 257], bits = codes.map((c) => c.toString(2).padStart(9, '0')).join('');
  const out = new Uint8Array(7);
  expect(lzw(pack(bits), 0, 99, out, 0)).toBe(7);
  expect(String.fromCharCode(...out)).toBe('AAAAAAB');
});

it('opens the fax and LZW fixtures', async () => {
  for (const n of ['fax.tiff', 'lzw.tiff', 'pages.tiff']) {
    const b = read(n), d = directories(b);
    for (const page of d.pages) { const p = await decodePage(b, page, d.le); expect(p.rgba.length).toBe(p.width * p.height * 4); expect(new Set(p.rgba.subarray(0, 40000)).size).toBeGreaterThan(1); }
  }
});

it('says when the end of a page is missing, and refuses an impossible size', async () => {
  const whole = tiff(100, 100, new Uint8Array(10_000).fill(9), 1, [], 8), d = directories(whole);
  d.pages[0]!.t279 = [20_000];
  expect((await decodePage(whole, d.pages[0]!, true)).cut).toBe(true);
  const small = tiff(10_000, 10_000, new Uint8Array(deflateSync(new Uint8Array(10))), 8, [], 8);
  await expect(decodePage(small, directories(small).pages[0]!, true)).rejects.toThrow(/does not fit its data/);
});
