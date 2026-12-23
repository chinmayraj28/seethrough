import { readdirSync, readFileSync } from 'node:fs';
import dicomParser from 'dicom-parser';
import { expect, it } from 'vitest';
import { readFilm } from '../../src/renderers/lib/media-av';
import { blend, clipDatabase, eps, pictures } from '../../src/renderers/lib/media-design';
import { readScan, tagRows } from '../../src/renderers/lib/media-dicom';
import { readFonts } from '../../src/renderers/lib/media-font';
import { decodePixmap } from '../../src/renderers/lib/media-pixmap';
import { readRaw } from '../../src/renderers/lib/media-raw';
import { sniff } from '../../src/renderers/lib/media-sniff';
import { readSound } from '../../src/renderers/lib/media-tags';
import { decodePage, directories } from '../../src/renderers/lib/media-tiff';
import { fitsPlane, readFits, readNifti, volume } from '../../src/renderers/lib/media-volume';

const dir = new URL('../fixtures/media/', import.meta.url);
type Try = (b: Uint8Array, ext: string) => unknown;
const image: Try = (b) => sniff(b), pixmap: Try = (b, e) => decodePixmap(b, e), raw: Try = (b) => readRaw(b), sound: Try = (b, e) => readSound(new Blob([b as BlobPart]), b, e), film: Try = (b) => readFilm(new Blob([b as BlobPart]));
const tiff: Try = async (b) => { const d = directories(b); for (const p of d.pages.slice(0, 5)) await decodePage(b, p, d.le); };
const font: Try = (b) => readFonts(b);
const WITH: Record<string, Try> = {
  jpg: image, png: image, gif: image, apng: image, webp: image, avif: image, bmp: image, ico: image, tga: pixmap, pcx: pixmap, ppm: pixmap, pgm: pixmap, pbm: pixmap, pam: pixmap, qoi: pixmap, dds: pixmap, hdr: pixmap,
  dng: raw, cr2: raw, cr3: raw, nef: raw, arw: raw, raf: raw, orf: raw, rw2: raw, tiff, mp3: sound, m4a: sound, flac: sound, ogg: sound, opus: sound, wav: sound, aiff: sound, wma: sound, aac: sound, caf: sound, amr: sound,
  mp4: film, webm: film, mkv: film, mov: film, avi: film, wmv: film, m2ts: film, mpg: film, flv: film, ttf: font, woff: font, woff2: font, ttc: font, blend: (b) => blend(b), eps: (b) => eps(b), indd: (b) => pictures(b), afdesign: (b) => pictures(b), clip: (b) => clipDatabase(b),
  nii: (b) => { const n = readNifti(b); volume(b, n, 0); }, fits: (b) => { for (const h of readFits(b)) if (h.picture) fitsPlane(b, h, 0); }, dcm: (b) => { const d = dicomParser.parseDicom(b); tagRows(d); readScan(d); },
};
let seed = 11;
const dice = (n: number) => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return seed % n; };

it('never hangs on cut, scrambled or slightly wrong files', { timeout: 60_000 }, async () => {
  const slow: string[] = [];
  let ran = 0;
  for (const n of readdirSync(dir)) {
    const ext = n.split('.').pop()!, go = WITH[ext];
    if (!go) continue;
    const b = new Uint8Array(readFileSync(new URL(n, dir)));
    const tries = [b.slice(0, 3), b.slice(0, b.length >> 2), b.slice(0, (b.length * 9) / 10)];
    for (let i = 0; i < 6; i++) { const c = b.slice(); for (let k = 0; k < 4 + i * 8; k++) c[dice(i < 3 ? Math.min(512, c.length) : c.length)] = i % 2 ? 255 : dice(256); tries.push(c); }
    for (const c of tries) {
      const t = performance.now();
      try { await go(c, ext); } catch (e) { expect(e === null || typeof e === 'object' || typeof e === 'string').toBe(true); }
      if (performance.now() - t > 1500) slow.push(`${n} ${Math.round(performance.now() - t)} ms`);
      ran++;
    }
  }
  expect(slow).toEqual([]);
  expect(ran).toBeGreaterThan(500);
});
