import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { carve, jpegAt, pngAt } from '../../src/renderers/lib/media-carve';
import { blend, eps, pictures, xmp } from '../../src/renderers/lib/media-design';
import { exposure, position, shutter } from '../../src/renderers/lib/media-exif';
import { decodePixmap, develop } from '../../src/renderers/lib/media-pixmap';
import { readRaw } from '../../src/renderers/lib/media-raw';
import { inspectSvg, oneIcon, sniff, trailing } from '../../src/renderers/lib/media-sniff';

const read = (n: string) => new Uint8Array(readFileSync(new URL(`../fixtures/media/${n}`, import.meta.url)));
const ext = (n: string) => n.split('.').pop()!;
/** The largest difference between two pictures, over all colours. */
const gap = (a: ArrayLike<number>, b: ArrayLike<number>) => { let worst = 0; for (let i = 0; i < a.length; i++) if (i % 4 !== 3) worst = Math.max(worst, Math.abs(a[i]! - b[i]!)); return worst; };

it('decodes the same picture from every plain bitmap format', () => {
  const want = decodePixmap(read('photo.ppm'), 'ppm');
  expect([want.width, want.height]).toEqual([240, 160]);
  for (const n of ['photo.tga', 'photo.pcx', 'photo.qoi', 'photo.pam', 'plain.dds']) {
    const got = decodePixmap(read(n), ext(n));
    expect([n, got.width, got.height]).toEqual([n, 240, 160]);
    expect([n, gap(got.rgba!, want.rgba!)]).toEqual([n, 0]);
  }
});

it('keeps block-compressed textures close to the original', () => {
  const want = decodePixmap(read('photo.ppm'), 'ppm').rgba!;
  for (const n of ['bc1.dds', 'bc3.dds']) {
    const got = decodePixmap(read(n), 'dds').rgba!;
    let sum = 0;
    for (let i = 0; i < got.length; i++) if (i % 4 !== 3) sum += Math.abs(got[i]! - want[i]!);
    expect(sum / got.length).toBeLessThan(8);
  }
});

it('reads Radiance light and exposes it', () => {
  const p = decodePixmap(read('light.hdr'), 'hdr');
  expect(p.light!.length).toBe(240 * 160 * 3);
  expect(develop(new Float32Array([0, 0, 0]), 0)[0]).toBe(0);
  expect(develop(new Float32Array([0.1, 0.1, 0.1]), 2)[0]).toBeGreaterThan(develop(new Float32Array([0.1, 0.1, 0.1]), 0)[0]!);
});

it('reads headers, frames and what follows the end', () => {
  expect(sniff(read('photo.jpg'))).toMatchObject({ width: 480, height: 320, cut: false });
  expect(sniff(read('moving.gif'))!.frames).toBeGreaterThan(1);
  expect(sniff(read('moving.apng'))!.frames).toBeGreaterThan(1);
  for (const n of ['photo.webp', 'photo.avif', 'photo.bmp', 'photo.jpg', 'moving.gif', 'icon.ico']) { const b = read(n), s = sniff(b)!; expect([n, !!s.cut, trailing(b, s.end!)]).toEqual([n, false, null]); }
  const b = read('hidden-tail.png');
  expect(trailing(b, sniff(b)!.end!)).toMatchObject({ size: 500, what: 'a zip archive' });
  for (const n of ['photo.webp', 'photo.avif', 'photo.jpg', 'icon.ico']) { const c = read(n); expect([n, sniff(c.slice(0, c.length * 0.45))!.cut]).toEqual([n, true]); }
});

it('takes one size out of an icon', async () => {
  const b = read('icon.ico'), s = sniff(b)!;
  expect(s.icons!.map((i) => i.width)).toEqual([256, 32, 16]);
  const one = sniff(new Uint8Array(await oneIcon(b, s.icons![2]!).arrayBuffer()))!;
  expect([one.width, one.height]).toEqual([16, 16]);
});

it('finds pictures inside other files', () => {
  const j = read('photo.jpg');
  expect(jpegAt(j)).toMatchObject({ at: 0, end: j.length, width: 480, whole: true });
  expect(pngAt(read('hidden-tail.png'))!.whole).toBe(true);
  expect(pictures(read('page.afdesign')).length).toBeGreaterThan(0);
  const two = new Uint8Array(j.length * 2 + 10); two.set(j, 5); two.set(j, j.length + 10);
  expect(carve(two).length).toBe(2);
});

it('finds the camera preview in every raw kind', () => {
  for (const e of ['dng', 'cr2', 'cr3', 'nef', 'arw', 'raf', 'orf', 'rw2']) {
    const b = read(`photo.${e}`), r = readRaw(b);
    expect([e, r.preview?.width, r.preview?.height, !!r.cut]).toEqual([e, 480, 320, false]);
  }
});

it('finds saved previews in design files', () => {
  expect(blend(read('scene.blend')).previews[0]!.rgba).toMatchObject({ w: 128 });
  expect(eps(read('preview.eps')).previews[0]!.rgba).toMatchObject({ w: 120, h: 80 });
  expect(eps(read('dos.eps')).previews[0]!.tiff).toBeTruthy();
  expect(eps(read('bare.eps')).previews).toEqual([]);
  expect(xmp('<xmpGImg:image>not base64!</xmpGImg:image>')).toEqual([]);
});

it('sees scripts and remote links in an SVG, and ignores ordinary ones', () => {
  expect(inspectSvg('<svg xmlns="http://www.w3.org/2000/svg"><a href="https://a.example/"><rect/></a></svg>').scripts).toBe(0);
  const bad = inspectSvg('<svg onload="x()"><script>1</script><image href="https://evil.example/a.png"/><!-- <script> --></svg>');
  expect(bad.scripts).toBe(2);
  expect([...bad.remote]).toEqual(['evil.example']);
});

it('writes camera settings and positions in plain words', () => {
  expect(position(-33.85681, 151.21531)).toBe('33.85681° S, 151.21531° E');
  expect(shutter(0.004)).toContain('1/250');
  expect(exposure({ time: 0.004, f: 2.8, iso: 100 })).toContain('ISO 100');
});
