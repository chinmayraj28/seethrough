import { BufferAttribute, BufferGeometry, Color, Group, LineBasicMaterial, LineSegments, Mesh, MeshStandardMaterial, type Object3D } from 'three';
import type { Renderer } from '../frame/contract';
import { h } from '../core/dom';
import { note } from '../frame/kit';
import { faceEdges, igesFacts, readCad, stepFacts, type CadNode } from './lib/space-cad';
import { homeFolder, slotOf, slots, study } from './lib/space-mesh';
import { createStage, type Tone } from './lib/space-stage';
import { checklist, count, cssVar, cube, dims, guarded, type Item, num, toggle, type Unit } from './lib/space-ui';

const TONES: Tone[] = ['orange', 'green', 'blue'];
const MAX_ROWS = 2000;

const render: Renderer = async (ctx) => {
  const bytes = await ctx.bytes(400 * 1024 * 1024);
  const text = new TextDecoder('latin1').decode(bytes.subarray(0, 60_000));
  const end = new TextDecoder('latin1').decode(bytes.subarray(-4000));
  const kind = /^\s*ISO-10303-21/.test(text) ? 'step' : /^\s*(DBRep_DrawableShape|CASCADE Topology)/m.test(text.slice(0, 400)) ? 'brep' : /^.{72}[SBC] *\d+\s*$/m.test(text.slice(0, 400)) ? 'iges' : null;
  if (!kind) throw new Error('This is not a STEP, IGES or BREP file. The start of the file does not match any of them.');
  if (kind === 'step' && !/END-ISO-10303-21/.test(end)) throw new Error('The file ends too early. The closing line of the STEP file is missing.');
  if (kind === 'iges' && !/^.{72}T *\d+\s*$/m.test(end)) throw new Error('The file ends too early. The closing line of the IGES file is missing.');
  const home = homeFolder(bytes);
  if (home) ctx.finding('info', `The file records a folder on somebody's computer: ${home}`);
  ctx.facts([['Format', { step: 'STEP', iges: 'IGES', brep: 'OpenCascade BREP' }[kind]], ...(kind === 'step' ? stepFacts(text) : kind === 'iges' ? igesFacts(text) : [])]);

  const wait = note('Working out the shape', 'CAD files store exact curves, which have to be turned into triangles first. Large ones can take a minute.');
  ctx.root.append(wait);
  const got = await readCad(bytes, kind, ctx.signal);
  if (!got || ctx.signal.aborted) return;
  wait.remove();
  if (!got.meshes.length) throw new Error('There are no solid parts or surfaces in this file, so there is nothing to draw.');

  // ---- build the parts
  const unit: Unit = kind === 'brep' ? '' : 'mm';
  // Many programs write plain grey, white or black, which says nothing.
  const own = got.meshes.some((m) => [m.color, ...m.faceColors.map((f) => f.color)].some((c) => c && slotOf(...c) !== null));
  const root = new Group();
  const items: Item[] = [];
  const nodes: { from: number; to: number; parts: Object3D[] }[] = [];
  const all: { mesh: Mesh; lines: LineSegments; closed: -1 | 0 | 1; area: number; colour: Color | null }[] = [];
  let triangles = 0, faces = 0, volume = 0, area = 0, open = 0, edgeLength = 0;

  const add = (i: number): Object3D => {
    const m = got.meshes[i]!;
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(m.position, 3));
    if (m.normal) g.setAttribute('normal', new BufferAttribute(m.normal, 3));
    g.setIndex(new BufferAttribute(m.index, 1));
    if (!m.normal) g.computeVertexNormals();
    const colour = m.color && Math.max(...m.color) > 0.12 ? new Color().setRGB(...m.color, 'srgb') : null;
    const mat = new MeshStandardMaterial({ color: colour ?? 0xb4c2c6, roughness: 0.55, side: 2, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 });
    if (m.faceColors.length) {
      const c = new Float32Array(m.position.length);
      const base = colour ?? new Color(0xb4c2c6);
      for (let v = 0; v < c.length; v += 3) base.toArray(c, v);
      const t = new Color();
      for (const f of m.faceColors) { t.setRGB(...f.color, 'srgb'); for (let k = f.first * 3; k <= f.last * 3 + 2 && k < m.index.length; k++) t.toArray(c, m.index[k]! * 3); }
      g.setAttribute('color', new BufferAttribute(c, 3));
      mat.color.set(0xffffff);
      mat.vertexColors = true;
    }
    const mesh = new Mesh(g, mat);
    const e = faceEdges(m);
    for (let k = 0; k < e.length; k += 6) edgeLength += Math.hypot(e[k]! - e[k + 3]!, e[k + 1]! - e[k + 4]!, e[k + 2]! - e[k + 5]!);
    const lines = new LineSegments(new BufferGeometry().setAttribute('position', new BufferAttribute(e, 3)), new LineBasicMaterial());
    const soup = new Float32Array(m.index.length * 3);
    for (let k = 0; k < m.index.length; k++) for (let a = 0; a < 3; a++) soup[k * 3 + a] = m.position[m.index[k]! * 3 + a]!;
    const s = study(soup);
    triangles += s.triangles; faces += m.faces.length / 2; volume += Math.abs(s.volume); area += s.area; open += s.openEdges;
    all.push({ mesh, lines, closed: s.openEdges || !s.volume ? 0 : s.volume > 0 ? 1 : -1, area: s.area, colour: colour ?? (m.faceColors[0] ? new Color().setRGB(...m.faceColors[0].color, 'srgb') : null) });
    return new Group().add(mesh, lines);
  };
  const walk = (n: CadNode, depth: number): Object3D[] => {
    if (depth > 60) return [];
    const row = items.length;
    const parts: Object3D[] = [];
    const named = n.name || (depth ? 'Unnamed' : '');
    const listed = !!named || n.meshes.length > 0;
    if (listed) { items.push({ label: named || 'Part', depth }); nodes.push({ from: row, to: row, parts }); }
    for (const i of n.meshes) {
      const o = add(i);
      root.add(o);
      parts.push(o);
      if (n.meshes.length > 1) { const at = items.length; items.push({ label: got.meshes[i]!.name || `Body ${at - row}`, depth: depth + 1 }); nodes.push({ from: at, to: at, parts: [o] }); }
    }
    for (const c of n.children ?? []) parts.push(...walk(c, depth + (listed ? 1 : 0)));
    if (listed) nodes[row]!.to = items.length - 1;
    return parts;
  };
  walk(got.root, 0);
  // Anything the tree does not mention is still drawn.
  if (!all.length) { const parts = got.meshes.map((_, i) => add(i)); root.add(...parts); items.push({ label: 'Part' }); nodes.push({ from: 0, to: 0, parts }); }

  ctx.facts([
    ['Parts', count(all.length)], ['Faces', count(faces)], ['Triangles when drawn', count(triangles)],
    ...(open ? [] : [['Volume', unit ? `about ${cube(volume)}` : `about ${num(volume)} cubic units`] as [string, string]]),
    ...(unit ? [] : [['Unit', 'Not stored. BREP sizes are usually mm.'] as [string, string]]),
  ]);
  const stage = await createStage(ctx, { label: 'CAD part', unit, scan: true, wire: false });
  if (!stage) return;

  // ---- colours
  const slot = all.map((p) => (p.colour ? slotOf(...(p.colour.clone().convertLinearToSRGB().toArray() as [number, number, number])) : null));
  const one = new Set(slot).size === 1;
  const spread = slots(all.map((p) => p.area));
  const edge = stage.scanLine('ink', edgeLength, 0.3);
  all.forEach((p, i) => {
    stage.scanSurface(p.mesh, { tone: TONES[(one ? null : slot[i]) ?? spread[i]!]!, closed: p.closed });
    stage.scanLines(p.lines, edge);
  });
  stage.setArea(area);
  stage.onTheme(() => { for (const p of all) (p.lines.userData.solid as LineBasicMaterial).color.set(cssVar('--ink')); });

  stage.setUp('z');
  stage.content.add(root);
  const box = stage.place();
  ctx.facts([['Dimensions', dims(box.max.x - box.min.x, box.max.z - box.min.z, box.max.y - box.min.y, unit)]]);
  stage.ui.tools.append(toggle('Edges', true, (on) => { for (const p of all) p.lines.visible = on; stage.invalidate(); }));

  // ---- part tree
  if (items.length > 1) {
    const sync = () => {
      for (let i = Math.min(items.length, MAX_ROWS) - 1; i >= 0; i--) {
        const vis = nodes[i]!.parts.filter((p) => p.visible).length;
        const b = list.boxes[i]!;
        b.checked = vis > 0;
        b.indeterminate = vis > 0 && vis < nodes[i]!.parts.length;
      }
      stage.invalidate();
    };
    items.forEach((it, i) => { it.change = (on) => { for (const p of nodes[i]!.parts) p.visible = on; sync(); }; });
    const list = checklist(items.slice(0, MAX_ROWS));
    const every = (on: boolean) => { for (const n of nodes) for (const p of n.parts) p.visible = on; sync(); };
    stage.ui.side('Parts', h('div', null,
      h('div', { class: 'space-all' }, h('button', { class: 'btn', onclick: () => every(true) }, 'All'), h('button', { class: 'btn', onclick: () => every(false) }, 'None')),
      list.el, items.length > MAX_ROWS ? h('p', { class: 'dim', style: { padding: '4px 12px' } }, `Only the first ${count(MAX_ROWS)} of ${count(items.length)} parts are listed.`) : null));
  }
  stage.setScan(!own);
};

export default guarded(render, 'This CAD file is damaged, so it cannot be drawn.');
