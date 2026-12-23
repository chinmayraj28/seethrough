import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { iso6709, readFilm } from '../../src/renderers/lib/media-av';
import { defuse, type Lottie } from '../../src/renderers/lib/media-lottie';
import { bounds, num, paint } from '../../src/renderers/lib/media-sketch';
import { fft, peaks } from '../../src/renderers/lib/media-sound';
import { voice } from '../../src/renderers/lib/media-synth';
import { readSound, tag, toWav } from '../../src/renderers/lib/media-tags';

const read = (n: string) => new Uint8Array(readFileSync(new URL(`../fixtures/media/${n}`, import.meta.url)));
const film = (n: string) => readFilm(new Blob([read(n)]));

it('reads the same tags from every sound format', async () => {
  for (const n of ['steps.mp3', 'steps.m4a', 'steps.flac', 'steps.ogg', 'steps.opus', 'steps.wma']) {
    const b = read(n), s = await readSound(new Blob([b]), b, n.split('.')[1]!);
    expect([n, tag(s, 'Title'), tag(s, 'Artist')]).toEqual([n, 'Rising steps', 'Test Tones']);
    expect([n, s.rate! > 8000, s.channels! > 0]).toEqual([n, true, true]);
  }
  for (const n of ['steps.mp3', 'steps.flac']) { const b = read(n); expect((await readSound(new Blob([b]), b, n.split('.')[1]!)).cover!.type).toMatch(/^image\//); }
});

it('lists each tag once', async () => {
  const b = read('steps.mp3'), s = await readSound(new Blob([b]), b, 'mp3'), seen = s.tags.map(([k, v]) => `${k.toLowerCase()}=${v}`);
  expect(new Set(seen).size).toBe(seen.length);
});

it('reads tracks, dates and places from films', async () => {
  const mp4 = await film('film.mp4');
  expect(mp4.tracks.map((t) => t.type)).toEqual(expect.arrayContaining(['Video', 'Audio']));
  expect(mp4.tracks.find((t) => t.type === 'Video')!.codec).toContain('H.264');
  expect(mp4.where![0]).toBeCloseTo(48.8584);
  expect(mp4.created!.toISOString()).toContain('2024-05-06');
  const mkv = await film('film.mkv');
  expect(mkv.tracks.map((t) => t.type)).toEqual(['Video', 'Audio', 'Audio', 'Subtitles']);
  expect(mkv.attachments).toMatchObject([{ name: 'notes.txt', size: 38 }]);
  expect(iso6709('+48.8584+002.2945/')).toEqual([48.8584, 2.2945]);
  expect(iso6709('nowhere')).toBeUndefined();
});

it('says when a film ends early', async () => {
  const b = read('film.mp4');
  expect((await readFilm(new Blob([b.slice(0, b.length * 0.6)]))).short).toBe(true);
  expect((await readFilm(new Blob([b]))).short).toBeFalsy();
});

it('wraps raw sound as WAV', async () => {
  const w = new Uint8Array(await toWav(new Uint8Array([0x12, 0x34]), { rate: 8000, channels: 1, bits: 16, big: true }).arrayBuffer());
  expect(String.fromCharCode(...w.subarray(0, 4))).toBe('RIFF');
  expect([...w.subarray(-2)]).toEqual([0x34, 0x12]);
});

it('measures sound', () => {
  const n = 64, re = new Float32Array(n), im = new Float32Array(n);
  for (let i = 0; i < n; i++) re[i] = Math.cos((2 * Math.PI * 5 * i) / n);
  fft(re, im);
  const size = Array.from(re, (r, i) => Math.hypot(r, im[i]!)).slice(0, n / 2);
  expect(size.indexOf(Math.max(...size))).toBe(5);
  const p = peaks([new Float32Array([0, 1, -1, 0])], 2);
  expect([p.hi[0], p.lo[1]]).toEqual([1, -1]);
  expect(voice(0, true).drums).toBe(true);
});

it('takes the programs and links out of a Lottie file', () => {
  const a = { w: 10, h: 10, ip: 0, op: 60, fr: 30, layers: [{ ty: 4, ks: { o: { k: 1, x: 'var $bm_rt = alert(1)' } } }], assets: [{ id: 'a', u: 'https://cdn.example/', p: 'x.png' }] } as unknown as Lottie;
  const d = defuse(a);
  expect(d.expressions).toBe(1);
  expect(d.remote).toEqual(['cdn.example']);
  expect(JSON.stringify(a)).not.toMatch(/alert|cdn\.example/);
});

it('accepts only plain colours and numbers from a drawing', () => {
  expect(paint('#ff0000', 'black')).toBe('#ff0000');
  expect(paint('url(https://evil.example)', 'black')).toBe('black');
  expect([num(Infinity, 3), num('5', 3), num(5)]).toEqual([3, 3, 5]);
  expect(bounds([{ type: 'rectangle', x: 10, y: 20, width: 30, height: 40 } as never])).toEqual(expect.arrayContaining([expect.any(Number)]));
});
