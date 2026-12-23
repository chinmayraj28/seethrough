import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { namer, readFonts } from '../../src/renderers/lib/media-font';

const read = (n: string) => new Uint8Array(readFileSync(new URL(`../fixtures/media/${n}`, import.meta.url)));

it('reads the same facts from every font container', async () => {
  for (const n of ['b612.ttf', 'b612.woff', 'b612.woff2', 'b612.ttc']) {
    const [f] = await readFonts(read(n));
    expect([n, f!.names.get(1), f!.chars.length, f!.glyphs, f!.embed]).toEqual([n, 'B612', 193, 194, 'Allowed, with no limits']);
    expect(f!.chars.includes(0x41)).toBe(true);
  }
  expect((await readFonts(read('b612.ttc'))).length).toBe(2);
});

it('reads variable axes and named styles', async () => {
  const [f] = await readFonts(read('bars-variable.ttf'));
  expect(f!.axes.map((a) => [a.tag, a.min, a.max])).toEqual(expect.arrayContaining([['wght', 100, 900]]));
  expect(f!.instances.length).toBeGreaterThan(1);
  expect(f!.embed).toBe('Not allowed');
});

it('names characters, including the ones named by rule', async () => {
  const { default: table } = await import('../../src/renderers/lib/media-uninames') as { default: string };
  const name = namer(table);
  expect(name(0x41).toLowerCase()).toBe('latin capital letter a');
  expect(name(0xac00).toLowerCase()).toContain('hangul');
  expect(name(0x4e00).toLowerCase()).toContain('4e00');
});
