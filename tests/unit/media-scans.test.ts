import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import dicomParser from 'dicom-parser';
import { expect, it } from 'vitest';
import { day, person, readScan, tagRows, unpackRle } from '../../src/renderers/lib/media-dicom';
import { card, fitsPlane, readFits, readNifti, stretch, volume } from '../../src/renderers/lib/media-volume';
import { middle } from '../../src/renderers/lib/media-tiff';

const read = (n: string) => new Uint8Array(readFileSync(new URL(`../fixtures/media/${n}`, import.meta.url)));

it('unpacks DICOM run-length data', () => {
  // Two byte planes for three 16-bit values: high bytes 1,1,1 and low bytes 7,8,9.
  const f = new Uint8Array(64 + 6), v = new DataView(f.buffer);
  v.setUint32(0, 2, true); v.setUint32(4, 64, true); v.setUint32(8, 66, true);
  f.set([254, 1, 2, 7, 8, 9], 64);
  const out = unpackRle(f, 3, 1, 2);
  expect(Array.from(new Uint16Array(out.buffer, out.byteOffset, 3))).toEqual([0x107, 0x108, 0x109]);
});

it('reads the shape of a scan and its tags', () => {
  const s = dicomParser.parseDicom(read('frames.dcm'));
  expect(readScan(s)).toMatchObject({ rows: 96, cols: 96, frames: 12, stored: 12 });
  expect(tagRows(s).length).toBeGreaterThan(15);
  expect(person('EXAMPLE^PAT')).toBe('EXAMPLE PAT');
  expect(day('19700102')).toBe('1970-01-02');
});

it('reads NIfTI volumes and their orientation', () => {
  const n = readNifti(read('brain.nii'));
  expect(n.dim).toEqual([64, 64, 64]);
  expect(n.axes.map((a) => a.axis).sort()).toEqual([0, 1, 2]);
  const b = new Uint8Array(gunzipSync(read('brain4d.nii.gz'))), four = readNifti(b);
  expect([four.volumes, volume(b, four, 3).length]).toEqual([4, 32 ** 3]);
});

it('reads FITS headers, planes and stretches', () => {
  const b = read('galaxy.fits'), all = readFits(b);
  expect(all.map((h) => h.picture)).toEqual([true, true, false]);
  expect(card(all[1]!, 'EXTNAME')).toContain('CUBE');
  const p = fitsPlane(b, all[1]!, 2);
  expect([p.w, p.h, p.v.length, p.cut]).toEqual([256, 256, 65536, false]);
  for (const k of ['Linear', 'Log', 'Asinh'] as const) { const f = stretch(k, 10, 20); expect(f(10)).toBeCloseTo(0); expect(f(20)).toBeGreaterThan(f(15)); expect(f(15)).toBeGreaterThan(0); }
});

it('finds the range a picture mostly uses', () => {
  const v = Array.from({ length: 1000 }, (_, i) => i); v[0] = -1e9; v[1] = NaN; v[999] = 1e9;
  const [lo, hi] = middle(v);
  expect(lo).toBeGreaterThan(-10); expect(hi).toBeLessThan(1010);
  expect(middle([5, 5, 5])).toEqual([5, 6]);
});
