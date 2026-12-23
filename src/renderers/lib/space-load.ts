// Turns the bytes of a 3D file into three.js objects. Nothing here may use a URL
// that is not made from the file itself.
import {
  BufferAttribute, BufferGeometry, Color, DoubleSide, Group, LoadingManager, Mesh, MeshPhongMaterial, MeshStandardMaterial, Points, PointsMaterial,
  type AnimationClip, type Material, type Object3D,
} from 'three';
import { ascii, indexOf, startsWith } from '../../core/bytes';
import { quiet } from './space-quiet';
import type { Unit } from './space-ui';

export interface Loaded {
  root: Object3D;
  clips: AnimationClip[];
  unit: Unit;
  up: 'y' | 'z';
  /** The file does not say which way is up. */
  upUnknown?: boolean;
  /** The file has its own colours or textures. */
  own: boolean;
  /** Make smooth normals, because the file has none or only flat ones. */
  smooth: boolean;
  /** Files this one points to but does not contain. */
  missing: string[];
  facts: [string, string][];
  kind: string;
  /** Run when the view closes. */
  done?: () => void;
}

const PIXEL = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=';
const latin = (b: Uint8Array) => new TextDecoder('latin1').decode(b);
const utf8 = (b: Uint8Array) => new TextDecoder().decode(b);
const buffer = (b: Uint8Array) => (b.byteOffset === 0 && b.byteLength === b.buffer.byteLength ? b.buffer : b.slice().buffer) as ArrayBuffer;
const printable = (s: string) => s.replace(/[^\x20-\x7e]+/g, ' ').trim();
const base = (p: string) => { let s = p; try { s = decodeURIComponent(p); } catch { /* keep it */ } return s.split(/[\\/]/).pop() || s; };

export function sniff(b: Uint8Array, ext: string): string {
  if (startsWith(b, 'glTF')) return 'glb';
  if (startsWith(b, 'ply')) return 'ply';
  if (startsWith(b, 'VOX ')) return 'vox';
  if (startsWith(b, 'Kaydara FBX')) return 'fbx';
  if (startsWith(b, 'PK')) return ext === 'amf' ? 'amf' : '3mf';
  const head = utf8(b.subarray(0, 4096));
  if (/<COLLADA[\s>]/.test(head)) return 'dae';
  if (/<amf[\s>]/i.test(head)) return 'amf';
  return ext === 'glb' ? 'gltf' : ext;
}

export async function loadModel(b: Uint8Array, ext: string): Promise<Loaded> {
  const kind = sniff(b, ext);
  const by = LOADERS[kind];
  if (!by) throw new Error('This does not look like any 3D format that can be drawn here.');
  try {
    return (await quiet(() => by(b))).value;
  } catch (e) {
    // Loaders fail in their own words. Only sentences written here are shown.
    if (e instanceof Plain) throw new Error(e.message);
    throw new Error(`The ${NAMES[kind]} data is damaged or incomplete, so it cannot be drawn.`);
  }
}
class Plain extends Error {}
const NAMES: Record<string, string> = { stl: 'STL', obj: 'OBJ', glb: 'GLB', gltf: 'glTF', ply: 'PLY', '3mf': '3MF', fbx: 'FBX', dae: 'COLLADA', amf: 'AMF', vox: 'VOX' };

/** A manager that answers every outside address with one white pixel and writes the name down. */
function sealed(): { manager: LoadingManager; missing: Set<string>; settled: () => Promise<void> } {
  const manager = new LoadingManager();
  const missing = new Set<string>();
  manager.setURLModifier((u) => {
    if (/^(blob|data):/.test(u)) return u;
    if (missing.size < 500) missing.add(base(u));
    return PIXEL;
  });
  let open = 0;
  let wake = () => {};
  const start = manager.itemStart.bind(manager), end = manager.itemEnd.bind(manager);
  manager.itemStart = (u) => { open++; start(u); };
  manager.itemEnd = (u) => { open--; end(u); if (!open) wake(); };
  return {
    manager, missing,
    settled: () => new Promise((r) => { if (!open) return r(); wake = r; setTimeout(r, 8000); }),
  };
}

const clay = () => new MeshStandardMaterial({ color: 0xb4c2c6, roughness: 0.62, metalness: 0, side: DoubleSide });
const tinted = () => new MeshStandardMaterial({ vertexColors: true, roughness: 0.75, side: DoubleSide });
const one = (o: Object3D) => new Group().add(o);
const listed = (m: Material | Material[]) => (Array.isArray(m) ? m : [m]);

/** True when any material says more than "plain white" or "plain grey". */
function coloured(root: Object3D): boolean {
  let yes = false;
  root.traverse((o) => {
    const mesh = o as Mesh;
    if (!mesh.isMesh) return;
    for (const m of listed(mesh.material) as (MeshPhongMaterial & MeshStandardMaterial)[]) {
      const c = m.color ? new Color().copy(m.color).convertLinearToSRGB() : null;
      if (m.map || m.vertexColors || (m.emissive && m.emissive.getHex() !== 0)) yes = true;
      else if (c && (Math.max(c.r, c.g, c.b) - Math.min(c.r, c.g, c.b) > 0.04 || Math.max(c.r, c.g, c.b) < 0.6)) yes = true;
    }
  });
  return yes;
}

/** Refuses zip files that would unpack to an unreasonable size. */
export function zipSize(b: Uint8Array): number {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let end = -1;
  for (let i = b.length - 22; i >= Math.max(0, b.length - 66_000); i--) if (v.getUint32(i, true) === 0x06054b50) { end = i; break; }
  if (end < 0) throw new Plain('The file ends too early. It is a package whose list of contents, at the end, is missing.');
  let at = v.getUint32(end + 16, true);
  const n = v.getUint16(end + 10, true);
  let total = 0;
  for (let i = 0; i < n; i++) {
    if (at + 46 > b.length || v.getUint32(at, true) !== 0x02014b50) throw new Plain('The list of contents in this package is damaged.');
    total += v.getUint32(at + 24, true);
    at += 46 + v.getUint16(at + 28, true) + v.getUint16(at + 30, true) + v.getUint16(at + 32, true);
  }
  return total;
}
const MAX_UNZIPPED = 700 * 1024 * 1024;

const LOADERS: Record<string, (b: Uint8Array) => Promise<Loaded>> = {
  async stl(b) {
    const n = b.length >= 84 ? new DataView(b.buffer, b.byteOffset).getUint32(80, true) : 0;
    const exact = b.length >= 84 && 84 + n * 50 === b.length;
    if (!exact && /^\s*solid/i.test(ascii(b, 0, 80)) && (indexOf(b, 'facet', 0, 4096) >= 0 || indexOf(b, 'endsolid', 0, 4096) >= 0)) return asciiStl(b);
    if (b.length < 84 || 84 + n * 50 > b.length) {
      const have = Math.max(0, Math.floor((b.length - 84) / 50));
      throw new Plain(have > 0 && n < 500_000_000 && /^[\x20-\x7e\0]*$/.test(ascii(b, 0, 80))
        ? `The file ends too early. It promises ${n.toLocaleString('en')} triangles and holds ${have.toLocaleString('en')}.`
        : 'This is not a readable STL file. Its size does not fit the number of triangles it claims to have.');
    }
    if (n === 0) throw new Plain('This STL file has no triangles in it.');
    const { STLLoader } = await import('three/examples/jsm/loaders/STLLoader.js');
    const g = new STLLoader().parse(buffer(b.subarray(0, 84 + n * 50)));
    const own = !!g.getAttribute('color');
    const head = printable(ascii(b, 0, 80));
    return { root: one(new Mesh(g, own ? tinted() : clay())), clips: [], unit: '', up: 'z', upUnknown: true, own, smooth: true, missing: [], facts: head && !own ? [['Header', head]] : [], kind: 'stl' };
  },

  async obj(b) {
    const text = utf8(b);
    const missing = [...text.matchAll(/^\s*mtllib\s+(.+?)\s*$/gm)].slice(0, 50).map((m) => base(m[1]!));
    if (!/^\s*v\s/m.test(text)) throw new Plain('There are no points in this OBJ file, so there is nothing to draw.');
    const { OBJLoader } = await import('three/examples/jsm/loaders/OBJLoader.js');
    const root = new OBJLoader().parse(text);
    const names = new Set<string>();
    let colours = false;
    root.traverse((o) => {
      const m = o as Mesh;
      if (m.geometry?.getAttribute('color')) colours = true;
      if (m.isMesh) for (const x of listed(m.material)) { if (x.name) names.add(x.name); x.side = DoubleSide; }
    });
    if (!colours) root.traverse((o) => { const m = o as Mesh; if (m.isMesh) m.material = Array.isArray(m.material) ? m.material.map((x) => Object.assign(clay(), { name: x.name })) : Object.assign(clay(), { name: m.material.name }); });
    return { root, clips: [], unit: '', up: 'y', upUnknown: true, own: colours, smooth: !/^\s*vn\s/m.test(text), missing, facts: names.size ? [['Material names', [...names].slice(0, 30).join(', ')]] : [], kind: 'obj' };
  },

  async ply(b) {
    const end = indexOf(b, 'end_header', 0, 65536);
    if (end < 0) throw new Plain('The start of this PLY file is damaged or missing.');
    const head = ascii(b, 0, end);
    let total = 0;
    for (const m of head.matchAll(/^element\s+\S+\s+(\d+)/gm)) total += +m[1]!;
    if (total > b.length) throw new Plain(`The file ends too early. It promises ${total.toLocaleString('en')} points and faces, more than can fit in it.`);
    if (/^format ascii/m.test(head)) {
      let rows = 0;
      for (let i = b.indexOf(10, end) + 1; i > 0 && i < b.length; i++) if (b[i] === 10 || i === b.length - 1) rows++;
      if (rows < total) throw new Plain('The file ends too early. Some of its points or faces are missing.');
    }
    const { PLYLoader } = await import('three/examples/jsm/loaders/PLYLoader.js');
    const loader = new PLYLoader();
    const splat = /property float f_dc_0/.test(head);
    if (splat) loader.setCustomPropertyNameMapping({ dc: ['f_dc_0', 'f_dc_1', 'f_dc_2'] });
    const g = loader.parse(buffer(b));
    const want = +(/^element\s+vertex\s+(\d+)/m.exec(head)?.[1] ?? 0);
    const pos = g.getAttribute('position');
    const faces = +(/^element\s+face\s+(\d+)/m.exec(head)?.[1] ?? 0);
    if (!pos || (!g.index && pos.count < want && !faces) || !tail(pos.array)) throw new Plain('The file ends too early. Some of its points are missing.');
    if (faces && g.index && !tail(g.index.array)) throw new Plain('The file ends too early. Some of its faces are missing.');
    const dc = g.getAttribute('dc');
    if (dc) {
      const c = new Float32Array(dc.count * 3);
      const t = new Color();
      for (let i = 0; i < dc.count; i++) {
        t.setRGB(...([0, 1, 2].map((k) => Math.min(1, Math.max(0, 0.5 + 0.2820948 * dc.getComponent(i, k)))) as [number, number, number]), 'srgb');
        c.set([t.r, t.g, t.b], i * 3);
      }
      g.setAttribute('color', new BufferAttribute(c, 3));
      g.deleteAttribute('dc');
    }
    const own = !!g.getAttribute('color');
    const comments = [...head.matchAll(/^comment\s+(.+?)\s*$/gm)].map((m) => m[1]!).join('. ');
    const facts: [string, string][] = comments ? [['Comment', comments]] : [];
    if (splat) facts.push(['Kind', 'Gaussian splats, shown as points']);
    const mesh = !!g.index && g.index.count > 0;
    const root = mesh ? new Mesh(g, own ? tinted() : clay()) : new Points(g, new PointsMaterial({ size: 2, sizeAttenuation: false, vertexColors: own }));
    return { root: one(root), clips: [], unit: '', up: 'y', upUnknown: true, own: own || !mesh, smooth: mesh && !g.getAttribute('normal'), missing: [], facts, kind: 'ply' };
  },

  async glb(b) { return gltf(b); },
  async gltf(b) { return gltf(b); },

  async '3mf'(b) {
    if (!startsWith(b, 'PK')) throw new Plain('This is not a 3MF package.');
    if (zipSize(b) > MAX_UNZIPPED) throw new Plain('This package unpacks to more than 700 MB, which is too much to open safely.');
    const [{ ThreeMFLoader }, { unzipSync }] = await Promise.all([import('three/examples/jsm/loaders/3MFLoader.js'), import('fflate')]);
    const files = unzipSync(b, { filter: (f) => /^3D\/[^/]*\.model$/i.test(f.name) });
    const model = Object.values(files)[0];
    if (!model) throw new Plain('There is no model inside this 3MF package.');
    const head = utf8(model.subarray(0, 20_000));
    const unit = (/<model[^>]*\sunit="(\w+)"/.exec(head)?.[1] ?? 'millimeter').toLowerCase();
    const { manager, missing, settled } = sealed();
    const root = new ThreeMFLoader(manager).parse(buffer(b));
    await settled();
    const k = { micron: 0.001, millimeter: 1, centimeter: 10, inch: 25.4, foot: 304.8, meter: 1000 }[unit] ?? 1;
    root.scale.multiplyScalar(k);
    const facts = [...head.matchAll(/<metadata\s+name="([\w:]+)"[^>]*>([^<]{1,300})</g)].filter((m) => /^(Title|Designer|Description|Application|CreationDate|Copyright|LicenseTerms)$/.test(m[1]!) && m[2]!.trim())
      .map((m) => [m[1]!.replace('LicenseTerms', 'Licence').replace('CreationDate', 'Created').replace('Application', 'Made with'), m[2]!.trim()] as [string, string]);
    return { root, clips: [], unit: 'mm', up: 'z', own: coloured(root), smooth: true, missing: [...missing], facts, kind: '3mf' };
  },

  async amf(b) {
    if (startsWith(b, 'PK') && zipSize(b) > MAX_UNZIPPED) throw new Plain('This package unpacks to more than 700 MB, which is too much to open safely.');
    if (!startsWith(b, 'PK') && !/<\/amf>\s*$/i.test(latin(b.subarray(-200)))) throw new Plain('The file ends too early. The closing line of the AMF model is missing.');
    const { AMFLoader } = await import('three/examples/jsm/loaders/AMFLoader.js');
    const root = new AMFLoader().parse(buffer(b));
    return { root, clips: [], unit: 'mm', up: 'z', own: coloured(root), smooth: true, missing: [], facts: [], kind: 'amf' };
  },

  async dae(b) {
    const text = utf8(b);
    if (!/<\/COLLADA>/.test(text)) throw new Plain('The file ends too early. The end of the COLLADA scene is missing.');
    const { ColladaLoader } = await import('three/examples/jsm/loaders/ColladaLoader.js');
    const { manager, missing, settled } = sealed();
    const got = new ColladaLoader(manager).parse(text, '');
    if (!got) throw new Plain('This COLLADA file is not valid XML.');
    await settled();
    const root = got.scene;
    const tool = /<authoring_tool>([^<]{1,200})</.exec(text)?.[1];
    const author = /<author>([^<]{1,200})</.exec(text)?.[1];
    return { root: one(root), clips: root.animations ?? [], unit: 'm', up: 'y', own: coloured(root), smooth: false, missing: [...missing], facts: [...(tool ? [['Made with', tool] as [string, string]] : []), ...(author ? [['Author', author] as [string, string]] : [])], kind: 'dae' };
  },

  async fbx(b) {
    const { FBXLoader } = await import('three/examples/jsm/loaders/FBXLoader.js');
    const { manager, missing, settled } = sealed();
    // The loader trips over spaces between the numbers of a text FBX.
    const plain = startsWith(b, 'Kaydara') ? b : new TextEncoder().encode(utf8(b).replace(/^(\s*P: [^\n]*",)([-+\d.,eE \t]+)$/gm, (_, k: string, v: string) => k + v.replace(/[ \t]/g, '')));
    if (startsWith(b, 'Kaydara') ? b.length < 200 : !/^Objects:/m.test(utf8(b))) throw new Plain('The file ends too early. There are no objects in this FBX file.');
    const root = new FBXLoader(manager).parse(buffer(plain), '');
    await settled();
    const cm = Number(root.userData.unitScaleFactor) || 1;
    root.scale.multiplyScalar(cm / 100);
    const text = latin(b.subarray(0, 400_000));
    const tool = /Original\|ApplicationName\W+(?:KString\W+)*?([A-Za-z][\w .()-]{2,60})/.exec(text)?.[1];
    return { root: one(root), clips: root.animations ?? [], unit: 'm', up: 'y', own: coloured(root), smooth: false, missing: [...missing], facts: tool ? [['Made with', tool.trim()]] : [], kind: 'fbx' };
  },

  async vox(b) {
    checkVox(b);
    const { VOXLoader, buildMesh } = await import('three/examples/jsm/loaders/VOXLoader.js');
    const r = new VOXLoader().parse(buffer(b));
    if (!r?.chunks.length) throw new Plain('There are no voxels in this file.');
    const root = r.scene ?? new Group().add(...r.chunks.map(buildMesh));
    const voxels = r.chunks.reduce((n, c) => n + (c.data?.length ?? 0) / 4, 0);
    return { root: one(root), clips: [], unit: 'voxels', up: 'y', own: true, smooth: false, missing: [], facts: [['Voxels', voxels.toLocaleString('en')], ['Models', String(r.chunks.length)]], kind: 'vox' };
  },
};

/** False when the end of a list was filled with nothing, as happens with files that were cut short. */
function tail(a: ArrayLike<number>): boolean {
  for (let i = Math.max(0, a.length - 9); i < a.length; i++) if (!Number.isFinite(a[i]!)) return false;
  return a.length > 0;
}

function asciiStl(b: Uint8Array): Loaded {
  const text = latin(b);
  const verts: number[] = [];
  const groups: { start: number; name: string }[] = [];
  const re = /\b(?:vertex\s+(\S+)\s+(\S+)\s+(\S+)|(end)?solid\b[ \t]*([^\r\n]*))/gi;
  let closed = false;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    if (m[1] !== undefined) verts.push(+m[1], +m[2]!, +m[3]!);
    else if (m[4]) closed = true;
    else { closed = false; groups.push({ start: verts.length / 3, name: m[5]!.trim() }); }
  }
  if (!closed) throw new Plain('The file ends too early. The closing line of the STL model is missing.');
  if (!verts.length) throw new Plain('This STL file has no triangles in it.');
  if (verts.length % 9 || verts.some(Number.isNaN)) throw new Plain('Some triangles in this STL file are damaged.');
  const g = new BufferGeometry();
  const n = verts.length / 3;
  g.setAttribute('position', new BufferAttribute(new Float32Array(verts), 3));
  const real = groups.filter((q, i) => (groups[i + 1]?.start ?? n) > q.start);
  if (real.length > 1) real.forEach((q, i) => g.addGroup(q.start, (real[i + 1]?.start ?? n) - q.start, i));
  const names = real.map((q) => q.name).filter(Boolean);
  const mat = real.length > 1 ? real.map((q) => Object.assign(clay(), { name: q.name })) : clay();
  return { root: one(new Mesh(g, mat)), clips: [], unit: '', up: 'z', upUnknown: true, own: false, smooth: true, missing: [], facts: names.length ? [[names.length > 1 ? 'Solids' : 'Name', names.slice(0, 40).join(', ')]] : [], kind: 'stl' };
}

export function checkVox(b: Uint8Array): void {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  if (b.length < 20) throw new Plain('This voxel file is empty.');
  let at = 8;
  let models = 0;
  const kids = new Map<number, number[]>();
  while (at + 12 <= b.length) {
    const id = ascii(b, at, at + 4);
    const size = v.getUint32(at + 4, true);
    const body = at + 12;
    if (id === 'MAIN') { at = body; continue; }
    if (body + size > b.length) throw new Plain('The file ends too early. Some of its voxels are missing.');
    if (id === 'SIZE') {
      if (size < 12 || [0, 4, 8].some((o) => v.getUint32(body + o, true) > 256)) throw new Plain('This voxel file has a model of an impossible size.');
      if (++models > 4000) throw new Plain('This voxel file has too many models to draw.');
    }
    if (id === 'XYZI' && 4 + v.getUint32(body, true) * 4 > size) throw new Plain('This voxel file is damaged.');
    if (id === 'nGRP' || id === 'nTRN') {
      // Skip the attributes to reach the children.
      let p = body + 8;
      for (let n = Math.min(v.getUint32(body + 4, true), 64) * 2; n > 0; n--) p += 4 + v.getUint32(p, true);
      const node = v.getUint32(body, true);
      if (id === 'nTRN') kids.set(node, [v.getUint32(p, true)]);
      else { const list: number[] = []; for (let n = Math.min(v.getUint32(p, true), 100_000); n > 0; n--) list.push(v.getUint32((p += 4), true)); kids.set(node, list); }
    }
    at = body + size;
  }
  if (at !== b.length && at + 12 > b.length && at < b.length) throw new Plain('The file ends too early. Some of its voxels are missing.');
  if (!models) throw new Plain('There are no voxels in this file.');
  let seen = 0;
  const walk = (n: number, depth: number) => {
    if (++seen > 50_000 || depth > 200) throw new Plain('The scene in this voxel file is nested too deeply.');
    for (const k of kids.get(n) ?? []) walk(k, depth + 1);
  };
  walk(0, 0);
}

interface GltfJson {
  asset?: { version?: string; generator?: string; copyright?: string };
  buffers?: { uri?: string; byteLength?: number }[];
  images?: { uri?: string; mimeType?: string }[];
  textures?: { source?: number; extensions?: Record<string, { source?: number }> }[];
  materials?: Record<string, unknown>[];
  accessors?: { count?: number; bufferView?: number }[];
  nodes?: { children?: number[] }[];
  meshes?: unknown[];
  extensionsUsed?: string[];
  extensionsRequired?: string[];
}

async function gltf(b: Uint8Array): Promise<Loaded> {
  let json: GltfJson;
  let bin: Uint8Array | null = null;
  if (startsWith(b, 'glTF')) {
    const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
    if (b.length < 20) throw new Plain('This GLB file is empty.');
    if (v.getUint32(4, true) < 2) throw new Plain('This GLB file uses glTF 1.0, an old version that cannot be drawn here.');
    if (v.getUint32(8, true) > b.length) throw new Plain('The file ends too early. Part of the model is missing.');
    const n = v.getUint32(12, true);
    if (20 + n > b.length) throw new Plain('The file ends too early. Part of the model is missing.');
    json = JSON.parse(utf8(b.subarray(20, 20 + n))) as GltfJson;
    const at = 20 + n;
    if (at + 8 <= b.length) {
      const m = v.getUint32(at, true);
      if (at + 8 + m > b.length) throw new Plain('The file ends too early. Part of the model is missing.');
      bin = b.subarray(at + 8, at + 8 + m);
    }
  } else {
    try { json = JSON.parse(utf8(b).replace(/^\uFEFF/, '')) as GltfJson; } catch { throw new Plain('This glTF file is not valid JSON. It may have been cut short.'); }
  }
  if (!json || typeof json !== 'object' || !json.asset) throw new Plain('This file has no glTF scene in it.');
  if (/^[01]\b/.test(String(json.asset.version))) throw new Plain('This file uses glTF 1.0, an old version that cannot be drawn here.');

  const missing: string[] = [];
  const outside = (u: unknown) => typeof u === 'string' && !u.startsWith('data:');
  const bins = (json.buffers ?? []).filter((x) => outside(x.uri)).map((x) => base(x.uri!));
  if (bins.length) throw new Missing(bins);
  for (const a of json.accessors ?? []) if (a.bufferView === undefined && (a.count ?? 0) > 5_000_000) throw new Plain('This glTF file asks for more memory than it has data for.');
  const parent = new Set<number>();
  for (const n of json.nodes ?? []) for (const k of n.children ?? []) { if (parent.has(k)) throw new Plain('The scene in this glTF file refers to itself in a loop.'); parent.add(k); }
  if (json.nodes?.length && parent.size === json.nodes.length) throw new Plain('The scene in this glTF file refers to itself in a loop.');

  // Pictures that are not here, or that need a decoder we do not have, are taken out of the materials.
  const lost = new Set<number>();
  let ktx = false;
  (json.images ?? []).forEach((im, i) => { if (outside(im.uri)) { lost.add(i); missing.push(base(im.uri!)); } else if (/ktx2/.test(im.mimeType ?? '') || /^data:image\/ktx2/.test(im.uri ?? '')) { lost.add(i); ktx = true; } });
  const dead = new Set<number>();
  (json.textures ?? []).forEach((t, i) => {
    for (const [k, x] of Object.entries(t.extensions ?? {})) if (x?.source !== undefined && lost.has(x.source)) delete t.extensions![k];
    const left = t.source !== undefined && !lost.has(t.source);
    if (!left && !Object.values(t.extensions ?? {}).some((x) => x?.source !== undefined)) dead.add(i);
  });
  const strip = (o: unknown, depth: number) => {
    if (!o || typeof o !== 'object' || depth > 8) return;
    for (const [k, x] of Object.entries(o as Record<string, unknown>)) {
      if (/Texture$/.test(k) && x && typeof x === 'object' && dead.has((x as { index: number }).index)) delete (o as Record<string, unknown>)[k];
      else strip(x, depth + 1);
    }
  };
  if (dead.size) strip(json.materials, 0);

  const [{ GLTFLoader }, used] = [await import('three/examples/jsm/loaders/GLTFLoader.js'), new Set(json.extensionsUsed ?? [])];
  const { manager } = sealed();
  const loader = new GLTFLoader(manager);
  const urls: string[] = [];
  let draco: { dispose(): void } | null = null;
  if (used.has('KHR_draco_mesh_compression')) {
    const [{ DRACOLoader }, js, wasm] = await Promise.all([
      import('three/examples/jsm/loaders/DRACOLoader.js'),
      import('three/examples/jsm/libs/draco/gltf/draco_wasm_wrapper.js?bytes'),
      import('three/examples/jsm/libs/draco/gltf/draco_decoder.wasm?bytes'),
    ]);
    const at = (x: Uint8Array) => { const u = URL.createObjectURL(new Blob([x as BlobPart])); urls.push(u); return u; };
    const d = new DRACOLoader(manager).setDecoderPath({ js: at(js.default), wasm: at(wasm.default) });
    loader.setDRACOLoader(d);
    draco = d;
  }
  if (used.has('EXT_meshopt_compression') || used.has('KHR_meshopt_compression')) {
    const { MeshoptDecoder } = await import('three/examples/jsm/libs/meshopt_decoder.module.js');
    loader.setMeshoptDecoder(MeshoptDecoder);
  }
  const done = () => { draco?.dispose(); urls.forEach((u) => URL.revokeObjectURL(u)); };
  try {
    const got = await Promise.race([
      loader.parseAsync(pack(json, bin), ''),
      new Promise<never>((_, no) => setTimeout(() => no(new Plain('This glTF file never finished loading. It may be damaged.')), 60_000)),
    ]);
    const facts: [string, string][] = [];
    if (json.asset.generator) facts.push(['Made with', String(json.asset.generator)]);
    if (json.asset.copyright) facts.push(['Copyright', String(json.asset.copyright)]);
    if (ktx) facts.push(['Not shown', 'Textures stored as KTX2']);
    let vertexColours = false;
    got.scene.traverse((o) => { if ((o as Mesh).geometry?.getAttribute('color')) vertexColours = true; });
    return { root: got.scene, clips: got.animations, unit: 'm', up: 'y', own: vertexColours || !!json.materials?.length, smooth: false, missing, facts, kind: 'gltf', done };
  } catch (e) {
    done();
    throw e;
  }
}
/** The file is fine, but its shape is in another file. */
export class Missing extends Plain {
  constructor(public files: string[]) { super(`The shape itself is in ${files.slice(0, 3).join(', ')}, which is a separate file. Export the model as GLB to keep everything in one file.`); }
}

/** Puts the edited JSON and the binary part back together as a GLB. */
function pack(json: object, bin: Uint8Array | null): ArrayBuffer {
  const j = new TextEncoder().encode(JSON.stringify(json));
  const jl = (j.length + 3) & ~3;
  const bl = bin ? (bin.length + 3) & ~3 : 0;
  const out = new Uint8Array(20 + jl + (bin ? 8 + bl : 0));
  const v = new DataView(out.buffer);
  v.setUint32(0, 0x46546c67, true);
  v.setUint32(4, 2, true);
  v.setUint32(8, out.length, true);
  v.setUint32(12, jl, true);
  v.setUint32(16, 0x4e4f534a, true);
  out.fill(32, 20, 20 + jl);
  out.set(j, 20);
  if (bin) {
    v.setUint32(20 + jl, bl, true);
    v.setUint32(24 + jl, 0x004e4942, true);
    out.set(bin, 28 + jl);
  }
  return out.buffer;
}
