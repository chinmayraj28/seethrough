import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { openAny, openArchive, zstd } from '../../src/renderers/lib/unpack';
import { bunzip2 } from '../../src/renderers/lib/bunzip';

const load = (n: string) => new Uint8Array(readFileSync(`tests/fixtures/pack/${n}`));
const text = (b: Uint8Array) => new TextDecoder().decode(b);

describe('archives', () => {
  for (const n of ['a.zip', 'a.tar', 'a.tar.gz', 'a.tar.bz2', 'a.tar.lz4', 'a.tar.zst', 'a.ar', 'readme.txt.gz', 'readme.txt.bz2', 'readme.txt.xz', 'a.tar.xz', 'a.7z', 'a.cpio', 'a.iso'])
    it(`reads a file out of ${n}`, async () => {
      const a = await openArchive(load(n), n);
      const e = a.entries.find((x) => x.path.endsWith('readme.txt'))!;
      expect(text(await e.read()).trim()).toBe('hello from inside');
    });

  it('refuses a tar whose sizes would send it backwards', async () => {
    for (const [at, type] of [['-0000001000', 'L'], ['-0000001000', '0'], ['-0000001000', 'x']] as const) {
      const b = load('a.tar').slice(0, 2048);
      b.set(new TextEncoder().encode(`${at}\0`), 124);
      b[156] = type.charCodeAt(0);
      b.fill(32, 148, 156);
      const sum = b.subarray(0, 512).reduce((n, x) => n + x, 0);
      b.set(new TextEncoder().encode(`${sum.toString(8).padStart(6, '0')}\0 `), 148);
      await expect((async () => openArchive(b, 'a.tar'))()).rejects.toThrow('impossible size');
    }
  });

  it('stops zstd at the cap, whatever size the file claims', async () => {
    await expect(zstd(load('a.tar.zst'), 1000)).rejects.toThrow('it was stopped');
    expect((await zstd(load('a.tar.zst'))).length).toBeGreaterThan(1000);
  });

  it('unpacks bzip2 with several blocks and long runs', () => {
    const out = bunzip2(load('big.txt.bz2'), 1e8);
    expect(out.length).toBe(1370000);
    expect(createHash('md5').update(out).digest('hex')).toBe('f9b8827c9c23ad0f414b1ac02501e69a');
  });

  it('unpacks a large single xz file', async () => {
    const a = await openArchive(load('big.txt.xz'), 'big.txt.xz');
    expect(await a.entries[0]!.read()).toEqual(bunzip2(load('big.txt.bz2'), 1e8));
  });

  it('refuses locked files without failing the listing', async () => {
    const a = await openArchive(load('locked.zip'), 'locked.zip');
    expect(a.entries[0]!.locked).toBe(true);
    await expect(a.entries[0]!.read()).rejects.toThrow('locked');
  });

  it('stops a decompression bomb', () => {
    expect(() => bunzip2(load('big.txt.bz2'), 200_000)).toThrow('limit');
  });

  it('fails plainly on damaged input', async () => {
    await expect(openAny(new Blob([load('a.zip').slice(0, 9000)]), 'a.zip')).rejects.toThrow('cut short');
    expect(() => bunzip2(load('readme.txt.bz2').slice(0, 30), 1e6)).toThrow('damaged');
  });
});
