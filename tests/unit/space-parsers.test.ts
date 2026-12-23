import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { parseGcode } from '../../src/renderers/lib/space-gcode';
import { aci, bulge, mtext, plain, readDxf, spline, turnEnd } from '../../src/renderers/lib/space-dxf';
import { cellOf, formula, isAtomXyz, parseCif, parseMol2, parsePdb, parseSdf, parseXyz, readCif, symop } from '../../src/renderers/lib/space-mol';
import { ribbon, strands } from '../../src/renderers/lib/space-ribbon';
import { lzf, parseLas, parsePcd, parsePts } from '../../src/renderers/lib/space-points';

const dir = 'tests/fixtures/space/';
const bytes = (f: string) => new Uint8Array(readFileSync(dir + f));
const text = (f: string) => readFileSync(dir + f, 'utf8');
const enc = (s: string) => new TextEncoder().encode(s);

describe('gcode', () => {
  it('separates printing from travel and finds layers', async () => {
    const p = await parseGcode('G90\nM83\nG1 Z0.2\nG1 X10 Y0 E1\nG0 X0 Y0\nG1 Z0.4\nG1 X10 E1\n');
    expect(p.layers.map((l) => +l.z.toFixed(2))).toEqual([0.2, 0.4]);
    expect(p.extrudeLength).toBeCloseTo(20);
    expect(p.filament).toBeCloseTo(2);
  });
  it('follows arcs', async () => {
    const p = await parseGcode('G90\nG0 X10 Y0\nG1 Z-1 F100\nG2 X10 Y0 I-10 J0\nM30');
    expect(p.extrudeLength).toBeGreaterThan(62);
    expect(p.extrudeLength).toBeLessThan(64);
  });
});

describe('dxf', () => {
  const doc = (e: string, more = '') => enc(`${more}0\nSECTION\n2\nENTITIES\n${e}0\nENDSEC\n0\nEOF\n`);
  it('reads the sample drawing', () => {
    const d = readDxf(bytes('drawing.dxf'));
    expect(d.unit).toBe(4);
    expect(d.layers.find((l) => l.name === 'HIDDEN')!.on).toBe(false);
    expect(d.labels.map((l) => l.lines.join('|'))).toContain('Ø 12 mm rail');
    expect(d.skipped.get('3DSOLID')).toBe(1);
  });
  it('turns a bulge of 1 into a half circle', () => {
    const p = [0, 0];
    bulge(0, 0, 2, 0, 1, p);
    expect(Math.min(...p.filter((_, i) => i % 2))).toBeCloseTo(-1);
    expect(p.slice(-2)).toEqual([2, 0]);
  });
  it('follows a spline to its ends', () => {
    const p = spline(3, [0, 0, 0, 0, 1, 1, 1, 1], [0, 0, 1, 2, 3, 2, 4, 0], []);
    expect(p.slice(0, 2)).toEqual([0, 0]);
    expect(p.slice(-2)).toEqual([4, 0]);
    expect(p[17]).toBeCloseTo(1.5);
  });
  it('removes text codes', () => {
    expect(mtext('{\\fArial|b0;A}\\PB \\S1/2; \\{x\\}')).toEqual(['A', 'B 1/2 {x}']);
    expect(plain('45%%d %%c10')).toBe('45° Ø10');
    expect(aci(1)).toBe('#ff0000');
    expect(aci(7)).toBe('');
  });
  it('survives blocks that contain themselves, and polylines that never end', () => {
    const block = '0\nSECTION\n2\nBLOCKS\n0\nBLOCK\n2\nA\n10\n0\n20\n0\n0\nLINE\n10\n0\n20\n0\n11\n1\n21\n1\n0\nINSERT\n2\nA\n10\n1\n20\n0\n0\nINSERT\n2\nA\n10\n0\n20\n1\n0\nENDBLK\n0\nENDSEC\n';
    expect(readDxf(doc('0\nINSERT\n2\nA\n10\n0\n20\n0\n', block)).runs.length).toBeGreaterThan(0);
    expect(readDxf(doc('0\nPOLYLINE\n66\n1\n0\nVERTEX\n10\n0\n20\n0\n0\nVERTEX\n10\n5\n20\n5\n')).max).toEqual([5, 5]);
  });
  it('says when it was cut short', () => {
    expect(() => readDxf(bytes('drawing.dxf').slice(0, 3000))).toThrow('ends too early');
  });
});

describe('molecules', () => {
  it('reads a PDB with its chains and structure', () => {
    const m = parsePdb(text('protein.pdb')).mols[0]!;
    expect(m.chains).toEqual(['A', 'B', 'C']);
    expect(m.residues.filter((r) => r.kind === 'protein')).toHaveLength(69);
    expect(m.residues.slice(5, 20).every((r) => r.ss === 'H')).toBe(true);
    expect(m.residues.filter((r) => r.kind === 'water')).toHaveLength(40);
    expect(strands(m, m.pos)).toHaveLength(3);
    const r = ribbon(m, m.pos, () => true);
    expect(r.position.every(Number.isFinite)).toBe(true);
    expect(Math.max(...r.index)).toBeLessThan(r.position.length / 3);
  });
  it('keeps models as frames of one molecule', () => expect(parsePdb(text('models.pdb')).mols[0]!.frames).toHaveLength(8));
  it('reads mmCIF with the same atoms', () => {
    const m = parseCif(text('protein.cif')).mols[0]!;
    expect(m.names).toContain("C1'");
    expect(m.residues[30]!.ss).toBe('E');
  });
  it('reads MOL, SDF, V3000 and MOL2', () => {
    const c = parseSdf(text('caffeine.mol')).mols[0]!;
    expect(formula(c.z).text).toBe('C₈H₁₀N₄O₂');
    expect(formula(c.z).mass).toBeCloseTo(194.19, 1);
    expect(parseSdf(text('two.sdf')).mols).toHaveLength(2);
    expect(parseSdf(text('v3000.mol')).mols[0]!.bonds.length / 3).toBe(12);
    expect(parseMol2(text('benzene.mol2')).mols[0]!.bonds[2]).toBe(4);
  });
  it('finds bonds in XYZ by distance and keeps the steps', () => {
    const m = parseXyz(text('vibration.xyz')).mols[0]!;
    expect(m.bonds.length / 3).toBe(12);
    expect(m.frames).toHaveLength(24);
    expect(isAtomXyz('1.0 2.0 3.0\n')).toBe(false);
  });
  it('fills a salt cell and completes molecules across its edge', () => {
    const salt = parseCif(text('salt.cif')).crystal!;
    expect([salt.whole, salt.packed.n]).toEqual([false, 27]);
    const urea = parseCif(text('urea.cif')).crystal!;
    expect([urea.whole, urea.unit.n, urea.packed.n]).toEqual([true, 8, 16]);
  });
  it('reads symmetry without running it', () => {
    expect(symop("'1/2-x, y+0.25, -z'")).toEqual([-1, 0, 0, 0.5, 0, 1, 0, 0.25, 0, 0, -1, 0]);
    expect(symop('alert(1),y,z')).toBeNull();
    expect(cellOf(1, 1, 1, 90, 90, 200)).toBeNull();
  });
  it('reads quoted and long CIF values', () => {
    const c = readCif("data_x\n_a 'it's here'\n_b\n;line one\nline two\n;\nloop_\n_c\n_d\n1 'two words'\n");
    expect(c.one.get('_a')).toBe("it's here");
    expect(c.one.get('_b')).toBe('line one\nline two');
    expect(c.loops[0]!.rows).toEqual(['1', 'two words']);
  });
  it('rejects files that were cut or damaged', () => {
    expect(() => parseSdf(text('caffeine.mol').slice(0, 900))).toThrow('ends too early');
    expect(() => parseXyz('5\nx\nC 0 0 0\n')).toThrow('ends too early');
    expect(() => parsePdb('hello')).toThrow('no atoms');
  });
});

describe('point clouds', () => {
  const las = (f: string) => { const b = bytes(f); return parseLas(b.length, async (x, y) => b.slice(x, y), () => false); };
  it('reads LAS 1.2 and 1.4', async () => {
    const a = await las('hill.las'), b = await las('hill14.las');
    expect([a.n, b.n]).toEqual([88600, 88600]);
    expect(a.rgb).not.toBeNull();
    expect(b.rgb).toBeNull();
    expect(a.min[0]).toBeGreaterThan(430_999);
    expect(new Set(b.kind)).toEqual(new Set([2, 5, 6, 11]));
  });
  it('refuses compressed LAS', async () => {
    const b = bytes('hill.las');
    b[104] = 0x83;
    await expect(parseLas(b.length, async (x, y) => b.slice(x, y), () => false)).rejects.toThrow('LAZ');
  });
  it('reads the three kinds of PCD the same way', () => {
    const [a, b, c] = ['ascii', 'binary', 'compressed'].map((k) => parsePcd(bytes(`hill-${k}.pcd`)));
    expect(b!.pos).toEqual(c!.pos);
    expect(a!.rgb).toEqual(b!.rgb);
    expect(a!.pos[300]).toBeCloseTo(b!.pos[300]!, 2);
  });
  it('checks compressed data', () => {
    expect([...lzf(new Uint8Array([1, 7, 8, 0x20, 1]), 5)]).toEqual([7, 8, 7, 8, 7]);
    expect(() => lzf(new Uint8Array([0x20, 9]), 3)).toThrow('damaged');
    expect(() => lzf(new Uint8Array([31, 1]), 32)).toThrow('damaged');
  });
  it('reads PTS and plain lists', () => {
    expect(parsePts(bytes('hill.pts')).rgb).not.toBeNull();
    expect(parsePts(enc('1 2 3\n4 5 6\n')).n).toBe(2);
    expect(() => parsePts(enc('9\n1 2 3\n'))).toThrow('ends too early');
    expect(() => parsePts(enc('hello there\n'.repeat(30)))).toThrow('not a readable list');
  });
});

describe('arcs with any angle', () => {
  it('ends after the start, at most once round, without counting up to it', () => {
    const T = 2 * Math.PI;
    expect(turnEnd(0, T)).toBeCloseTo(T);
    expect(turnEnd(6, 1)).toBeCloseTo(1 + T);
    expect(turnEnd(1, 1)).toBeCloseTo(1 + T);
    expect(turnEnd(0, 50)).toBeCloseTo(T);
    for (const [a, z] of [[1e17, 0], [-1e300, 5], [5, -1e300], [Infinity, 0], [NaN, 1]] as const) turnEnd(a, z);
  });
});
