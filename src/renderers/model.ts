import {
  AnimationMixer, BufferAttribute, BufferGeometry, Color, LoopRepeat, Mesh, Points, SkinnedMesh,
  type Material, type MeshStandardMaterial, type Object3D, type PointsMaterial,
} from 'three';
import type { Ctx, Renderer } from '../frame/contract';
import { h } from '../core/dom';
import { loadModel } from './lib/space-load';
import { homeFolder, slotOf, slots, smoothNormals, study, type Slot } from './lib/space-mesh';
import { createStage, type Stage, type SurfaceLook, type Tone } from './lib/space-stage';
import { calm, choice, count, cssVar, cube, dims, guarded, num, slider, toggle } from './lib/space-ui';

const TONES: Tone[] = ['orange', 'green', 'blue'];
const STUDY_LIMIT = 3_000_000; // triangles

const render: Renderer = async (ctx) => {
  if (ctx.format.id === 'gcode') return (await import('./lib/space-gcode-view')).showGcode(ctx);
  const bytes = await ctx.bytes();
  const home = homeFolder(bytes);
  if (home) ctx.finding('info', `The file records a folder on somebody's computer: ${home}`);
  const outside = ctx.ext === 'gltf' ? externalNames(bytes) : [];
  if (outside.length) tellMissing(ctx, outside, false);
  const got = await loadModel(bytes, ctx.ext);
  if (ctx.signal.aborted) return got.done?.();
  ctx.signal.addEventListener('abort', () => got.done?.());
  if (got.missing.length) tellMissing(ctx, got.missing);

  // ---- measure
  const { root } = got;
  root.updateMatrixWorld(true);
  root.traverse((o) => {
    const pos = (o as Mesh).geometry?.getAttribute('position');
    if (!pos) return;
    for (let i = 0; i < pos.count; i++) if (!(Math.abs(pos.getX(i)) + Math.abs(pos.getY(i)) + Math.abs(pos.getZ(i)) < 1e12)) throw new Error('Some of the points in this file are damaged, so it cannot be drawn.');
  });
  const meshes: Mesh[] = [];
  const clouds: Points[] = [];
  const materials = new Set<string>();
  let triangles = 0, vertices = 0, lines = 0;
  root.traverse((o) => {
    const m = o as Mesh;
    const g = m.geometry as BufferGeometry | undefined;
    const pos = g?.getAttribute('position');
    if (!g || !pos) return;
    vertices += pos.count;
    if (m.isMesh) {
      meshes.push(m);
      triangles += Math.floor((g.index?.count ?? pos.count) / 3);
      for (const x of listed(m.material)) materials.add(x.name || x.uuid);
    } else if ((o as Points).isPoints) clouds.push(o as Points);
    else lines += pos.count / 2;
  });
  if (!triangles && !clouds.length && !lines) throw new Error('There is no shape in this file, so there is nothing to draw.');

  const small = triangles <= STUDY_LIMIT;
  const parts: Part[] = [];
  let area = 0, volume = 0, open = 0, points = 0, rigid = true;
  for (const mesh of meshes) {
    const g = mesh.geometry;
    const moves = (mesh as SkinnedMesh).isSkinnedMesh || Object.keys(g.morphAttributes).length > 0;
    if (moves) rigid = false;
    if (!small || moves || (mesh as unknown as { isInstancedMesh?: boolean }).isInstancedMesh) { parts.push({ mesh, area: roughArea(g), closed: 0, shells: null }); area += parts.at(-1)!.area; rigid &&= !moves && small; continue; }
    const soup = corners(g);
    const s = study(soup);
    const k = Math.abs(mesh.matrixWorld.determinant()) || 1;
    const closed = s.openEdges === 0 && s.volume !== 0 ? (s.volume > 0 ? 1 : -1) : 0;
    const size = s.area * k ** (2 / 3);
    area += size;
    volume += Math.abs(s.volume) * k;
    open += s.openEdges;
    points += s.points;
    // Models without colours show their separate shells as different materials.
    const alone = meshes.length === 1 && !got.own && !Array.isArray(mesh.material) && s.shells.length > 1;
    const slot = alone ? shellSlots(s.shells, s.volume) : null;
    if (got.smooth || slot) {
      const normals = got.smooth ? smoothNormals(soup, s.ids, s.points) : null;
      mesh.geometry = regroup(g, soup, normals, slot && Uint8Array.from(s.shell, (i) => slot[i]!));
      if (got.smooth) for (const x of listed(mesh.material) as MeshStandardMaterial[]) if (x.flatShading) { x.flatShading = false; x.needsUpdate = true; }
      if (slot) { const m = mesh.material as Material; mesh.material = [m, m, m]; }
      g.dispose();
    }
    parts.push({ mesh, area: size, closed, shells: slot });
  }

  const stage = await createStage(ctx, { label: '3D model', unit: got.unit, scan: meshes.length > 0, wire: meshes.length > 0 });
  const sized = (box: { min: { x: number; y: number; z: number }; max: { x: number; y: number; z: number } }) => {
    const [x, y, z] = (['x', 'y', 'z'] as const).map((a) => box.max[a] - box.min[a]) as [number, number, number];
    return got.up === 'z' ? dims(x, z, y, got.unit) : dims(x, y, z, got.unit);
  };
  const facts: [string, string | number][] = [
    ...(triangles ? [['Triangles', count(triangles)] as [string, string]] : []),
    [triangles ? 'Vertices' : 'Points', count(points && got.kind === 'stl' ? points : vertices)],
    ...(meshes.length > 1 ? [['Parts', count(meshes.length)] as [string, string]] : []),
    ...(got.own && materials.size ? [['Materials', count(materials.size)] as [string, string]] : []),
    ...(got.clips.length ? [['Animations', got.clips.map((c) => c.name || 'unnamed').slice(0, 30).join(', ')] as [string, string]] : []),
    ...got.facts,
  ];
  if (rigid && meshes.length && got.kind !== 'vox') {
    facts.push(['Closed surface', open ? `No, ${count(open)} open ${open === 1 ? 'edge' : 'edges'}` : 'Yes, watertight']);
    if (!open) facts.push(['Volume', cubic(volume, got.unit)]);
  }
  if (got.unit === '') facts.push(['Unit', got.kind === 'stl' ? 'Not stored. STL sizes are usually mm.' : 'Not stored in the file']);
  ctx.facts(facts);
  if (!stage) return;

  // ---- looks
  stage.setUp(got.up);
  stage.content.add(root);
  paintParts(stage, parts, got.own);
  stage.setArea(area);
  for (const c of clouds) {
    const m = c.material as PointsMaterial;
    m.size = 2 * Math.min(2, devicePixelRatio || 1);
    if (!m.vertexColors) stage.onTheme(() => m.color.set(cssVar('--blue')));
  }
  ctx.facts([['Dimensions', sized(stage.place())]]);
  if (got.upUnknown) {
    stage.ui.tools.append(toggle('Z up', got.up === 'z', (on) => { stage.setUp(on ? 'z' : 'y'); stage.place(); }));
  }
  if (got.clips.length) player(ctx, stage, root, got.clips);
  stage.setScan(meshes.length > 0 && !got.own);
};

interface Part { mesh: Mesh; area: number; closed: -1 | 0 | 1; shells: Slot[] | null }
const listed = (m: Material | Material[]) => (Array.isArray(m) ? m : [m]);

function tellMissing(ctx: Ctx, files: string[], drawn = true) {
  const names = [...new Set(files)];
  ctx.finding('info', `${names.length === 1 ? 'A file this model needs is' : `${names.length} files this model needs are`} not included: ${names.slice(0, 6).join(', ')}${names.length > 6 ? ' and more' : ''}.${drawn ? ` The model is shown without ${names.length === 1 ? 'it' : 'them'}.` : ''}`);
}
function externalNames(b: Uint8Array): string[] {
  try {
    const j = JSON.parse(new TextDecoder().decode(b)) as { buffers?: { uri?: string }[] };
    return (j.buffers ?? []).map((x) => x.uri ?? 'data:').filter((u) => !u.startsWith('data:')).map((u) => u.split(/[\\/]/).pop()!);
  } catch { return []; }
}

function cubic(v: number, unit: string): string {
  return unit === 'mm' ? cube(v) : unit === 'm' ? cube(v * 1e9) : `${num(v)} cubic units`;
}

/** Three corners for each triangle, without the index. */
function corners(g: BufferGeometry): Float32Array {
  const pos = g.getAttribute('position');
  const ix = g.index;
  if (!ix && pos instanceof BufferAttribute && pos.array instanceof Float32Array && pos.itemSize === 3 && !pos.normalized) return pos.array;
  const n = Math.floor((ix?.count ?? pos.count) / 3) * 3;
  const out = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    const v = ix ? ix.getX(i) : i;
    out[i * 3] = pos.getX(v); out[i * 3 + 1] = pos.getY(v); out[i * 3 + 2] = pos.getZ(v);
  }
  return out;
}
function roughArea(g: BufferGeometry): number {
  g.computeBoundingSphere();
  return 4 * Math.PI * (g.boundingSphere?.radius ?? 1) ** 2 * 0.6;
}

/** Rebuilds a mesh without an index, with new normals and with triangles sorted by scan material. */
function regroup(g: BufferGeometry, soup: Float32Array, normals: Float32Array | null, slot: Uint8Array | null): BufferGeometry {
  const src = g.index ? g.toNonIndexed() : g;
  const out = new BufferGeometry();
  const tris = soup.length / 9;
  let order: Uint32Array | null = null;
  if (slot) {
    order = new Uint32Array(tris);
    let n = 0;
    for (const s of [0, 1, 2]) {
      const from = n;
      for (let t = 0; t < tris; t++) if (slot[t] === s) order[n++] = t;
      if (n > from) out.addGroup(from * 3, (n - from) * 3, s);
    }
  } else for (const q of src.groups) out.addGroup(q.start, q.count, q.materialIndex);
  const take = (a: ArrayLike<number>, w: number, Kind: Float32ArrayConstructor = Float32Array) => {
    if (!order) return a instanceof Float32Array ? a : Kind.from(a);
    const r = new Kind(tris * 3 * w);
    for (let t = 0; t < tris; t++) for (let k = 0; k < 3 * w; k++) r[t * 3 * w + k] = a[order[t]! * 3 * w + k]!;
    return r;
  };
  out.setAttribute('position', new BufferAttribute(take(soup, 3), 3));
  const old = src.getAttribute('normal');
  if (normals) out.setAttribute('normal', new BufferAttribute(take(normals, 3), 3));
  else if (old) out.setAttribute('normal', new BufferAttribute(take(flat(old), 3), 3));
  for (const name of ['color', 'uv', 'uv1']) { const a = src.getAttribute(name); if (a) out.setAttribute(name, new BufferAttribute(take(flat(a), a.itemSize), a.itemSize)); }
  if (src !== g) src.dispose();
  return out;
}
function flat(a: { count: number; itemSize: number; getComponent(i: number, k: number): number }): Float32Array {
  const out = new Float32Array(a.count * a.itemSize);
  for (let i = 0; i < a.count; i++) for (let k = 0; k < a.itemSize; k++) out[i * a.itemSize + k] = a.getComponent(i, k);
  return out;
}

/** A hollow inside a shell runs the other way round, so it has to share its owner's material. */
function shellSlots(shells: { area: number; volume: number }[], volume: number): Slot[] {
  const s = slots(shells.map((x) => x.area));
  return s.map((v, i) => (shells[i]!.volume * volume < 0 ? 0 : v));
}

function paintParts(stage: Stage, parts: Part[], own: boolean) {
  // One entry for every material slot of every mesh.
  const all: { part: Part; at: number; slot: Slot | null; key: string }[] = [];
  const named = new Set(parts.flatMap((p) => listed(p.mesh.material).map((m) => m.name))).size;
  for (const part of parts) {
    if (part.shells) { for (const s of [0, 1, 2] as Slot[]) all.push({ part, at: s, slot: s, key: '' }); continue; }
    listed(part.mesh.material).forEach((m, at) => {
      const x = m as MeshStandardMaterial;
      const c = own && x.color ? new Color().copy(x.color).convertLinearToSRGB() : null;
      const slot = c && !x.map ? slotOf(c.r, c.g, c.b) ?? (x.metalness > 0.5 ? 2 : null) : null;
      all.push({ part, at, slot, key: own ? m.uuid : named > 1 ? m.name : `${part.mesh.uuid}${at}` });
    });
  }
  const free = all.filter((x) => !x.part.shells);
  if (free.length) {
    const spread = new Set(free.map((x) => x.slot));
    if (spread.has(null) || (spread.size === 1 && free.length > 1)) {
      const sums = new Map<string, number>();
      for (const x of free) sums.set(x.key, (sums.get(x.key) ?? 0) + x.part.area);
      const keys = [...sums.keys()];
      const s = slots([...sums.values()]);
      for (const x of free) if (x.slot === null || spread.size === 1) x.slot = s[keys.indexOf(x.key)]!;
    }
  }
  const looks = new Map<Part, SurfaceLook[]>();
  for (const x of all) {
    const l = looks.get(x.part) ?? [];
    l[x.at] = { tone: TONES[x.slot ?? 0]!, closed: x.part.closed };
    looks.set(x.part, l);
  }
  for (const [part, l] of looks) stage.scanSurface(part.mesh, Array.isArray(part.mesh.material) ? l : l[0]!);
}

function player(ctx: Ctx, stage: Stage, root: Object3D, clips: import('three').AnimationClip[]) {
  const mixer = new AnimationMixer(root);
  let clip = clips[0]!;
  let action = mixer.clipAction(clip);
  let on = false;
  const button = h('button', { class: 'btn' }, 'Play');
  const time = slider('Time', 0, 1000, 0, (v) => `${((v / 1000) * clip.duration).toFixed(1)} s`, (v) => {
    play(false);
    action.time = (v / 1000) * clip.duration;
    mixer.update(0);
    stage.invalidate();
  });
  const play = (now: boolean) => {
    on = now;
    button.textContent = on ? 'Pause' : 'Play';
    stage.invalidate();
  };
  const pick = (i: number) => {
    mixer.stopAllAction();
    clip = clips[i]!;
    action = mixer.clipAction(clip);
    action.setLoop(LoopRepeat, Infinity).reset().play();
    mixer.update(0);
    time.set(0);
    stage.invalidate();
  };
  button.onclick = () => play(!on);
  stage.onFrame((s) => {
    if (!on) return false;
    mixer.update(Math.min(s, 0.1));
    time.set(Math.round((clip.duration ? action.time / clip.duration : 0) * 1000));
    return true;
  });
  stage.ui.tools.append(button);
  if (clips.length > 1) stage.ui.tools.append(choice('Animation', clips.map((c, i) => [String(i), c.name || `Animation ${i + 1}`]), '0', (v) => pick(+v)));
  stage.ui.tools.append(time.el);
  pick(0);
  play(!calm());
  ctx.signal.addEventListener('abort', () => { mixer.stopAllAction(); mixer.uncacheRoot(root); });
}

export default guarded(render, 'This 3D file is damaged, so it cannot be drawn.');
