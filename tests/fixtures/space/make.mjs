// Writes the 3D test files next to this script. Usage: node tests/fixtures/space/make.mjs
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as T from 'three';
import { zipSync, strToU8 } from 'fflate';
import { STLExporter } from 'three/examples/jsm/exporters/STLExporter.js';
import { OBJExporter } from 'three/examples/jsm/exporters/OBJExporter.js';
import { PLYExporter } from 'three/examples/jsm/exporters/PLYExporter.js';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';

const dir = dirname(fileURLToPath(import.meta.url));
const put = (name, data) => { writeFileSync(join(dir, name), data); };
globalThis.FileReader = class {
  readAsArrayBuffer(b) { b.arrayBuffer().then((r) => { this.result = r; this.onloadend?.(); }); }
  readAsDataURL(b) { b.arrayBuffer().then((r) => { this.result = `data:${b.type || 'application/octet-stream'};base64,${Buffer.from(r).toString('base64')}`; this.onloadend?.(); }); }
};
let seed = 7;
const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;

// ---- a small machine: base plate, gear, shaft, knob
const gear = (r, teeth, h, hole) => {
  const s = new T.Shape();
  for (let i = 0; i < teeth; i++) {
    const a = (i / teeth) * Math.PI * 2, d = (Math.PI * 2) / teeth;
    for (const [k, q] of [[0, r * 0.84], [0.25, r * 0.84], [0.36, r], [0.64, r], [0.75, r * 0.84]]) { const x = Math.cos(a + k * d) * q, y = Math.sin(a + k * d) * q; i || k ? s.lineTo(x, y) : s.moveTo(x, y); }
  }
  s.closePath();
  s.holes.push(new T.Path().absarc(0, 0, hole, 0, Math.PI * 2, true));
  return new T.ExtrudeGeometry(s, { depth: h, bevelEnabled: false, curveSegments: 40 });
};
const mesh = (g, m) => new T.Mesh(g, m);
const knot = mesh(new T.TorusKnotGeometry(20, 6, 160, 24));
put('knot.stl', Buffer.from(new STLExporter().parse(knot, { binary: true }).buffer));

const a = mesh(gear(24, 18, 8, 6)); a.name = 'gear';
const b = mesh(new T.CylinderGeometry(5.8, 5.8, 46, 48).rotateX(Math.PI / 2)); b.position.z = 4; b.name = 'shaft';
const c = mesh(new T.SphereGeometry(10, 40, 24)); c.position.z = 30; c.name = 'knob';
const group = new T.Group().add(a, b, c);
group.updateMatrixWorld(true);
put('parts-ascii.stl', [a, b, c].map((m) => new STLExporter().parse(m).replace('solid exported', `solid ${m.name}`).replace('endsolid exported', `endsolid ${m.name}`)).join('\n'));
put('open.stl', Buffer.from(new STLExporter().parse(mesh(new T.CylinderGeometry(10, 14, 30, 40, 1, true).rotateX(Math.PI / 2)), { binary: true }).buffer));

const mats = [new T.MeshStandardMaterial({ name: 'Brass', color: 0xd8a33a, metalness: 0.9, roughness: 0.3 }), new T.MeshStandardMaterial({ name: 'Steel', color: 0x9aa7b0, metalness: 1, roughness: 0.35 }), new T.MeshStandardMaterial({ name: 'Red plastic', color: 0xb8231f, roughness: 0.4 })];
group.children.forEach((m, i) => { m.material = mats[i]; });
put('parts.obj', `mtllib parts.mtl\n${new OBJExporter().parse(group)}`);

const scene = new T.Group().add(...[a, b, c].map((m, i) => { const n = m.clone(); n.scale.setScalar(0.001); n.position.multiplyScalar(0.001); n.material = mats[i]; return n; }));
scene.name = 'Machine';
const spin = new T.Group().add(scene); spin.name = 'Spin'; scene.rotation.x = -Math.PI / 2;
const times = [0, 1, 2, 3, 4];
const turn = new T.QuaternionKeyframeTrack('Spin.quaternion', times, times.flatMap((t) => new T.Quaternion().setFromAxisAngle(new T.Vector3(0, 1, 0), (t / 4) * Math.PI * 2).toArray()));
const hop = new T.VectorKeyframeTrack('Spin.position', [0, 0.5, 1], [0, 0, 0, 0, 0.03, 0, 0, 0, 0]);
const clips = [new T.AnimationClip('Turn', 4, [turn]), new T.AnimationClip('Hop', 1, [hop])];
const gl = new GLTFExporter();
put('machine.glb', Buffer.from(await gl.parseAsync(spin, { binary: true, animations: clips })));
const plain = await gl.parseAsync(mesh(new T.TorusKnotGeometry(0.2, 0.06, 120, 20)), { binary: false });
delete plain.materials; plain.meshes.forEach((m) => m.primitives.forEach((p) => delete p.material));
put('plain.gltf', JSON.stringify(plain));
const lost = structuredClone(plain); lost.buffers[0].uri = 'scene.bin';
put('external-bin.gltf', JSON.stringify(lost));
const tex = structuredClone(plain);
tex.images = [{ uri: 'textures/paint.png' }]; tex.textures = [{ source: 0 }];
tex.materials = [{ name: 'Paint', pbrMetallicRoughness: { baseColorFactor: [0.2, 0.5, 0.3, 1], metallicFactor: 0, baseColorTexture: { index: 0 } } }];
tex.meshes[0].primitives[0].material = 0;
put('external-texture.gltf', JSON.stringify(tex));

// ---- PLY: coloured mesh, and points
const col = new T.TorusKnotGeometry(2, 0.6, 140, 22);
const cols = new Float32Array(col.attributes.position.count * 3);
for (let i = 0; i < cols.length / 3; i++) new T.Color().setHSL(i / (cols.length / 3), 0.6, 0.5).toArray(cols, i * 3);
col.setAttribute('color', new T.BufferAttribute(cols, 3));
put('colour.ply', Buffer.from(new PLYExporter().parse(mesh(col), undefined, { binary: true, littleEndian: true })));
put('mesh-ascii.ply', new PLYExporter().parse(mesh(new T.IcosahedronGeometry(3, 5).deleteAttribute('normal')), undefined, { binary: false }));
const pts = []; for (let i = 0; i < 6000; i++) { const u = rnd() * 6.283, v = Math.acos(2 * rnd() - 1); pts.push(`${Math.cos(u) * Math.sin(v)} ${Math.cos(v)} ${Math.sin(u) * Math.sin(v)} ${Math.round(127 + 127 * Math.cos(u))} ${Math.round(127 + 120 * Math.cos(v))} 160`); }
put('points.ply', `ply\nformat ascii 1.0\ncomment sphere of points\nelement vertex ${pts.length}\nproperty float x\nproperty float y\nproperty float z\nproperty uchar red\nproperty uchar green\nproperty uchar blue\nend_header\n${pts.join('\n')}\n`);

// ---- 3MF and AMF
const xmlMesh = (m) => {
  m.updateMatrixWorld(true);
  const g = m.geometry.index ? m.geometry : m.geometry; const p = g.attributes.position; const v = new T.Vector3(); const ids = new Map(); const vs = []; const ts = [];
  const id = (i) => { v.fromBufferAttribute(p, i).applyMatrix4(m.matrixWorld); const k = [v.x, v.y, v.z].map((q) => +q.toFixed(4)); const s = k.join(' '); if (!ids.has(s)) { ids.set(s, vs.length); vs.push(k); } return ids.get(s); };
  const n = g.index?.count ?? p.count;
  for (let i = 0; i < n; i += 3) { const t = [0, 1, 2].map((k) => id(g.index ? g.index.getX(i + k) : i + k)); if (new Set(t).size === 3) ts.push(t); }
  return { vs, ts };
};
const obj3 = (m, i, extra) => { const { vs, ts } = xmlMesh(m); return `<object id="${i}" type="model" ${extra}><mesh><vertices>${vs.map((q) => `<vertex x="${q[0]}" y="${q[1]}" z="${q[2]}"/>`).join('')}</vertices><triangles>${ts.map((t) => `<triangle v1="${t[0]}" v2="${t[1]}" v3="${t[2]}"/>`).join('')}</triangles></mesh></object>`; };
const make3mf = (coloured) => zipSync({
  '[Content_Types].xml': strToU8('<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/></Types>'),
  '_rels/.rels': strToU8('<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>'),
  '3D/3dmodel.model': strToU8(`<?xml version="1.0"?><model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02"><metadata name="Title">Small machine</metadata><metadata name="Application">make.mjs</metadata><resources>${coloured ? '<basematerials id="1"><base name="Orange PLA" displaycolor="#E07010"/><base name="Green PLA" displaycolor="#30A050"/><base name="Blue PLA" displaycolor="#2060C0"/></basematerials>' : ''}${[a, b, c].map((m, i) => obj3(m, i + 2, coloured ? `pid="1" pindex="${i}"` : '')).join('')}</resources><build>${[2, 3, 4].map((i) => `<item objectid="${i}"/>`).join('')}</build></model>`),
});
put('plain.3mf', make3mf(false));
put('colour.3mf', make3mf(true));
const amfObj = (m, i, mat) => { const { vs, ts } = xmlMesh(m); return `<object id="${i}"><mesh><vertices>${vs.map((q) => `<vertex><coordinates><x>${q[0]}</x><y>${q[1]}</y><z>${q[2]}</z></coordinates></vertex>`).join('')}</vertices><volume${mat ? ` materialid="${mat}"` : ''}>${ts.map((t) => `<triangle><v1>${t[0]}</v1><v2>${t[1]}</v2><v3>${t[2]}</v3></triangle>`).join('')}</volume></mesh></object>`; };
put('two.amf', `<?xml version="1.0"?><amf unit="millimeter" version="1.1"><material id="1"><metadata type="name">Green</metadata><color><r>0.2</r><g>0.6</g><b>0.3</b></color></material>${amfObj(a, 1, 1)}${amfObj(c, 2, 0)}</amf>`);

// ---- COLLADA
const cub = new T.BoxGeometry(2, 2, 2).toNonIndexed();
const floats = (x) => [...x.array].map((q) => +q.toFixed(4)).join(' ');
const cn = cub.attributes.position.count;
put('box.dae', `<?xml version="1.0"?><COLLADA xmlns="http://www.collada.org/2005/11/COLLADASchema" version="1.4.1"><asset><contributor><author>Test</author><authoring_tool>make.mjs</authoring_tool></contributor><unit name="centimeter" meter="0.01"/><up_axis>Z_UP</up_axis></asset><library_images><image id="im"><init_from>crate.jpg</init_from></image></library_images><library_effects><effect id="e1"><profile_COMMON><technique sid="common"><lambert><diffuse><color>0.8 0.35 0.1 1</color></diffuse></lambert></technique></profile_COMMON></effect></library_effects><library_materials><material id="m1" name="Clay"><instance_effect url="#e1"/></material></library_materials><library_geometries><geometry id="g1" name="Box"><mesh><source id="p"><float_array id="pa" count="${cn * 3}">${floats(cub.attributes.position)}</float_array><technique_common><accessor source="#pa" count="${cn}" stride="3"><param name="X" type="float"/><param name="Y" type="float"/><param name="Z" type="float"/></accessor></technique_common></source><source id="n"><float_array id="na" count="${cn * 3}">${floats(cub.attributes.normal)}</float_array><technique_common><accessor source="#na" count="${cn}" stride="3"><param name="X" type="float"/><param name="Y" type="float"/><param name="Z" type="float"/></accessor></technique_common></source><vertices id="v"><input semantic="POSITION" source="#p"/></vertices><triangles count="${cn / 3}" material="mm"><input semantic="VERTEX" source="#v" offset="0"/><input semantic="NORMAL" source="#n" offset="0"/><p>${Array.from({ length: cn }, (_, i) => i).join(' ')}</p></triangles></mesh></geometry></library_geometries><library_visual_scenes><visual_scene id="s"><node id="n1" name="Box"><instance_geometry url="#g1"><bind_material><technique_common><instance_material symbol="mm" target="#m1"/></technique_common></bind_material></instance_geometry></node><node id="n2" name="Box2"><translate>3 0 0</translate><instance_geometry url="#g1"><bind_material><technique_common><instance_material symbol="mm" target="#m1"/></technique_common></bind_material></instance_geometry></node></visual_scene></library_visual_scenes><scene><instance_visual_scene url="#s"/></scene></COLLADA>`);

// ---- FBX, the same tree as text and as binary
const kg = new T.TorusKnotGeometry(20, 6, 90, 16);
const P = (name, type, ...v) => ['P', [name, type, '', 'A', ...v], []];
const D = (v) => ({ d: v }), I32 = (v) => ({ i: v }), L = (v) => ({ l: v });
const idx = [...kg.index.array].map((v, i) => (i % 3 === 2 ? -v - 1 : v));
const nrm = [...kg.index.array].flatMap((v) => [0, 1, 2].map((k) => +kg.attributes.normal.getComponent(v, k).toFixed(4)));
const tree = [
  ['FBXHeaderExtension', [], [['FBXHeaderVersion', [I32(1003)], []], ['FBXVersion', [I32(7400)], []], ['Creator', ['make.mjs'], []]]],
  ['GlobalSettings', [], [['Version', [I32(1000)], []], ['Properties70', [], [P('UpAxis', 'int', I32(1)), P('UnitScaleFactor', 'double', 1.0)]]]],
  ['Objects', [], [
    ['Geometry', [L(1001), 'Geometry::Knot', 'Mesh'], [['Vertices', [D([...kg.attributes.position.array].map((v) => +v.toFixed(4)))], []], ['PolygonVertexIndex', [{ ia: idx }], []],
      ['LayerElementNormal', [I32(0)], [['Version', [I32(101)], []], ['Name', [''], []], ['MappingInformationType', ['ByPolygonVertex'], []], ['ReferenceInformationType', ['Direct'], []], ['Normals', [D(nrm)], []]]],
      ['LayerElementMaterial', [I32(0)], [['Version', [I32(101)], []], ['Name', [''], []], ['MappingInformationType', ['AllSame'], []], ['ReferenceInformationType', ['IndexToDirect'], []], ['Materials', [{ ia: [0] }], []]]]]],
    ['Model', [L(1002), 'Model::Knot', 'Mesh'], [['Version', [I32(232)], []], ['Properties70', [], [P('Lcl Rotation', 'Lcl Rotation', 0.0, 30.0, 0.0)]]]],
    ['Material', [L(1003), 'Material::Teal', ''], [['Version', [I32(102)], []], ['ShadingModel', ['phong'], []], ['Properties70', [], [P('DiffuseColor', 'Color', 0.1, 0.45, 0.5)]]]],
  ]],
  ['Connections', [], [['C', ['OO', L(1002), L(0)], []], ['C', ['OO', L(1001), L(1002)], []], ['C', ['OO', L(1003), L(1002)], []]]],
];
const fnum = (v) => (Number.isInteger(v) ? `${v}.0` : `${v}`);
const txt = (n, k = 0) => {
  const t = '\t'.repeat(k);
  const [name, props, kids] = n;
  const arr = props.find((p) => p?.d || p?.ia);
  if (arr) { const v = arr.d ?? arr.ia; return `${t}${name}: *${v.length} {\n${t}\ta: ${v.join(',')}\n${t}}\n`; }
  const s = props.map((p) => (typeof p === 'string' ? `"${p}"` : typeof p === 'number' ? fnum(p) : p.i ?? p.l)).join(', ');
  return `${t}${name}: ${s}${kids.length ? ` {\n${kids.map((x) => txt(x, k + 1)).join('')}${t}}` : ''}\n`;
};
put('knot-ascii.fbx', `; FBX 7.4.0 project file\n; ----------------------------------------------------\n\n${tree.map((n) => txt(n)).join('\n')}`);
const bin = (nodes) => {
  const out = [];
  const u32 = (v) => { const q = Buffer.alloc(4); q.writeUInt32LE(v); return q; };
  const prop = (p) => {
    if (typeof p === 'string') { const s = Buffer.from(p.includes('::') ? p.split('::').reverse().join('\0\x01') : p, 'latin1'); return Buffer.concat([Buffer.from('S'), u32(s.length), s]); }
    if (typeof p === 'number') { const q = Buffer.alloc(9); q.write('D'); q.writeDoubleLE(p, 1); return q; }
    if (p.i !== undefined) { const q = Buffer.alloc(5); q.write('I'); q.writeInt32LE(p.i, 1); return q; }
    if (p.l !== undefined) { const q = Buffer.alloc(9); q.write('L'); q.writeBigInt64LE(BigInt(p.l), 1); return q; }
    const v = p.d ?? p.ia; const w = p.d ? 8 : 4; const q = Buffer.alloc(13 + v.length * w); q.write(p.d ? 'd' : 'i'); q.writeUInt32LE(v.length, 1); q.writeUInt32LE(0, 5); q.writeUInt32LE(v.length * w, 9);
    v.forEach((x, i) => (p.d ? q.writeDoubleLE(x, 13 + i * 8) : q.writeInt32LE(x, 13 + i * 4))); return q;
  };
  const node = ([name, props, kids], at) => {
    const ps = Buffer.concat(props.map(prop)); const nm = Buffer.from(name);
    let pos = at + 13 + nm.length + ps.length; const parts = [];
    for (const k of kids) { const x = node(k, pos); parts.push(x); pos += x.length; }
    if (kids.length) { parts.push(Buffer.alloc(13)); pos += 13; }
    return Buffer.concat([u32(pos), u32(props.length), u32(ps.length), Buffer.from([nm.length]), nm, ps, ...parts]);
  };
  const h = Buffer.concat([Buffer.from('Kaydara FBX Binary  \0\x1a\0', 'latin1'), u32(7400)]);
  out.push(h); let at = h.length;
  for (const n of nodes) { const x = node(n, at); out.push(x); at += x.length; }
  out.push(Buffer.alloc(13), Buffer.alloc(176));
  return Buffer.concat(out);
};
put('knot.fbx', bin(tree));

// ---- MagicaVoxel: a little tree on grass
const vox = []; for (let x = 0; x < 16; x++) for (let y = 0; y < 16; y++) vox.push([x, y, 0, 2]);
for (let z = 1; z < 7; z++) for (const [x, y] of [[7, 7], [8, 7], [7, 8], [8, 8]]) vox.push([x, y, z, 3]);
for (let x = 2; x < 14; x++) for (let y = 2; y < 14; y++) for (let z = 7; z < 16; z++) if ((x - 7.5) ** 2 + (y - 7.5) ** 2 + (z - 11) ** 2 < 24) vox.push([x, y, z, (x + y + z) % 5 ? 1 : 4]);
const chunk = (id, body) => { const q = Buffer.alloc(12); q.write(id); q.writeUInt32LE(body.length, 4); return Buffer.concat([q, body]); };
const sz = Buffer.alloc(12); [16, 16, 16].forEach((v, i) => sz.writeUInt32LE(v, i * 4));
const nv = Buffer.alloc(4); nv.writeUInt32LE(vox.length);
const pal = Buffer.alloc(1024, 255); [[70, 150, 60], [120, 170, 70], [120, 80, 45], [230, 120, 40]].forEach((q, i) => pal.set([...q, 255], i * 4));
const kids = Buffer.concat([chunk('SIZE', sz), chunk('XYZI', Buffer.concat([nv, Buffer.from(vox.flat())])), chunk('RGBA', pal)]);
const main = Buffer.alloc(12); main.write('MAIN'); main.writeUInt32LE(kids.length, 8);
const vh = Buffer.alloc(8); vh.write('VOX '); vh.writeUInt32LE(150, 4);
put('tree.vox', Buffer.concat([vh, main, kids]));

// ---- printer path: a twisted star vase with infill at the bottom
const gcode = ['; generated by PrusaSlicer 2.8.0 on 2026-01-02', '; printer_model = MK4', 'M104 S215', 'M140 S60', 'G28', 'G90', 'M83', 'G92 E0', 'G1 Z0.2 F600'];
const star = (z, k = 1) => Array.from({ length: 121 }, (_, i) => { const t = (i / 120) * 2 * Math.PI; const r = k * (18 + 4 * Math.cos(5 * t + z * 0.09) + 5 * Math.sin(z / 11)); return [100 + r * Math.cos(t), 100 + r * Math.sin(t)]; });
let used = 0;
for (let l = 0; l < 110; l++) {
  const z = 0.2 + l * 0.35;
  gcode.push(';LAYER_CHANGE', `;Z:${z.toFixed(2)}`, `G1 Z${z.toFixed(2)} F6000`);
  for (const k of [1, 0.95]) {
    const s = star(z, k); gcode.push(`G0 X${s[0][0].toFixed(3)} Y${s[0][1].toFixed(3)} F9000`);
    for (let i = 1; i < s.length; i++) { const d = Math.hypot(s[i][0] - s[i - 1][0], s[i][1] - s[i - 1][1]) * 0.033; used += d; gcode.push(`G1 X${s[i][0].toFixed(3)} Y${s[i][1].toFixed(3)} E${d.toFixed(5)}`); }
  }
  if (l < 6) for (let y = -12; y <= 12; y += 1) { const w = Math.sqrt(170 - y * y); const [p, q] = l % 2 ? [[100 + y, 100 - w], [100 + y, 100 + w]] : [[100 - w, 100 + y], [100 + w, 100 + y]]; gcode.push(`G0 X${p[0].toFixed(3)} Y${p[1].toFixed(3)}`, `G1 X${q[0].toFixed(3)} Y${q[1].toFixed(3)} E${(w * 0.066).toFixed(5)}`); used += w * 0.066; }
}
gcode.push('G1 E-2 F2400', 'M104 S0', `; filament used [mm] = ${used.toFixed(2)}`, `; filament used [g] = ${(used * 0.00298).toFixed(2)}`, '; estimated printing time (normal mode) = 42m 10s', '; filament_type = PLA', '; layer_height = 0.35', '; nozzle_diameter = 0.4');
put('vase.gcode', gcode.join('\n'));
put('mill.gcode', ['(pocket)', 'G21 G90', 'M3 S12000', 'G0 Z5', 'G0 X0 Y0', ...[-1, -2, -3].flatMap((z) => ['G0 X10 Y0', `G1 Z${z} F200`, 'G2 X10 Y0 I-10 J0 F600', 'X5 Y0', 'G3 X5 Y0 I-5 J0', 'G0 Z5']), 'M5', 'M30'].join('\n'));
console.log('model fixtures written');
