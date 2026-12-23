import { describe, expect, it } from 'vitest';
import { BoxGeometry, SphereGeometry } from 'three';
import { homeFolder, slotOf, slots, smoothNormals, study } from '../../src/renderers/lib/space-mesh';
import { checkVox, loadModel, zipSize } from '../../src/renderers/lib/space-load';
import { faceEdges, igesFacts, stepFacts, stepText, withoutEval } from '../../src/renderers/lib/space-cad';
import { readFileSync } from 'node:fs';

const soup = (g: { toNonIndexed(): { attributes: Record<string, { array: ArrayLike<number> }> } }) => Float32Array.from(g.toNonIndexed().attributes.position!.array);

describe('mesh facts', () => {
  it('measures a closed box', () => {
    const s = study(soup(new BoxGeometry(2, 3, 4)));
    expect([s.triangles, s.points, s.openEdges]).toEqual([12, 8, 0]);
    expect(s.volume).toBeCloseTo(24);
    expect(s.area).toBeCloseTo(52);
  });
  it('finds the hole when a triangle is missing', () => {
    expect(study(soup(new BoxGeometry(1, 1, 1)).slice(9)).openEdges).toBe(3);
  });
  it('tells separate shells apart', () => {
    const a = soup(new BoxGeometry(1, 1, 1)), b = soup(new SphereGeometry(1, 12, 8)).map((v) => v + 5);
    const both = new Float32Array(a.length + b.length);
    both.set(a); both.set(b, a.length);
    expect(study(both).shells).toHaveLength(2);
  });
  it('keeps the edges of a box sharp', () => {
    const p = soup(new BoxGeometry(1, 1, 1)), s = study(p), n = smoothNormals(p, s.ids, s.points);
    for (let i = 0; i < n.length; i += 3) expect(Math.max(...[0, 1, 2].map((k) => Math.abs(n[i + k]!)))).toBeCloseTo(1);
  });
  it('sorts colours into the three scan materials', () => {
    expect([slotOf(0.9, 0.4, 0.1), slotOf(0.2, 0.7, 0.3), slotOf(0.1, 0.2, 0.9), slotOf(0.5, 0.5, 0.5)]).toEqual([0, 1, 2, null]);
    expect(slots([10, 1, 1])[0]).toBe(0);
  });
  it('finds a home folder left in a file', () => {
    expect(homeFolder(new TextEncoder().encode('xx C:\\Users\\anna\\part.sldprt'))).toContain('anna');
    expect(homeFolder(new TextEncoder().encode('nothing here'))).toBeFalsy();
  });
});

describe('model files', () => {
  const text = (s: string) => new TextEncoder().encode(s);
  it('says how much of a cut STL is there', async () => {
    const b = new Uint8Array(84 + 50 * 2);
    new DataView(b.buffer).setUint32(80, 9, true);
    await expect(loadModel(b, 'stl')).rejects.toThrow('promises 9 triangles and holds 2');
  });
  it('names the missing buffer of a glTF', async () => {
    await expect(loadModel(text('{"asset":{"version":"2.0"},"buffers":[{"uri":"a/scene.bin","byteLength":4}]}'), 'gltf')).rejects.toThrow('scene.bin');
  });
  it('refuses a glTF scene that contains itself', async () => {
    await expect(loadModel(text('{"asset":{"version":"2.0"},"nodes":[{"children":[1]},{"children":[0]}]}'), 'gltf')).rejects.toThrow('loop');
  });
  it('refuses a voxel scene that contains itself', () => {
    const w = (...v: number[]) => new Uint8Array(new Uint32Array(v).buffer);
    const chunk = (id: string, body: Uint8Array) => [...text(id), ...w(body.length, 0), ...body];
    const b = new Uint8Array([...text('VOX '), ...w(150), ...text('MAIN'), ...w(0, 0), ...chunk('SIZE', w(1, 1, 1)), ...chunk('nGRP', w(0, 0, 1, 0))]);
    expect(() => checkVox(b)).toThrow('nested');
  });
  it('adds up what a zip unpacks to', () => {
    expect(zipSize(readFileSync('tests/fixtures/space/plain.3mf'))).toBeGreaterThan(60_000);
    expect(() => zipSize(new Uint8Array(100))).toThrow('ends too early');
  });
});

describe('CAD files', () => {
  it('reads the STEP header', () => {
    const f = Object.fromEntries(stepFacts("ISO-10303-21;\nHEADER;\nFILE_NAME('part','2024-01-02T03:04:05',('A. Person'),('Works'),'pre','CAD 9','');\nFILE_SCHEMA(('AUTOMOTIVE_DESIGN'));\nENDSEC;"));
    expect(f).toEqual({ 'Name in file': 'part', Created: '2024-01-02 03:04:05', Author: 'A. Person', Organisation: 'Works', 'Made with': 'CAD 9', Schema: 'AUTOMOTIVE_DESIGN' });
    expect(stepText("Stra\\X2\\00DF\\X0\\e ''x''")).toBe("Straße 'x'");
  });
  it('reads the IGES header', () => {
    const f = Object.fromEntries(igesFacts(readFileSync('tests/fixtures/space/cube.igs', 'latin1')));
    expect(f['Made with']).toBe('Autodesk Inventor 2019');
    expect(f.Author).toBe('Best Computer');
  });
  it('outlines a face without its inner diagonal', () => {
    const e = faceEdges({ position: new Float32Array([0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0]), index: new Uint32Array([0, 1, 2, 0, 2, 3]), faces: new Uint32Array([0, 1]) });
    expect(e.length / 6).toBe(4);
  });
  it('can still replace the compiled functions in the library', () => {
    const js = withoutEval(readFileSync('node_modules/occt-import-js/dist/occt-import-js.js', 'utf8'));
    expect(js).not.toContain('newFunc(Function');
  });
});
