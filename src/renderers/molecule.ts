import {
  BufferAttribute, BufferGeometry, Color, CylinderGeometry, DoubleSide, Group, IcosahedronGeometry, InstancedMesh, LineBasicMaterial, LineSegments, Matrix4, Mesh, MeshStandardMaterial, Quaternion, Raycaster, Vector2, Vector3,
} from 'three';
import type { Renderer } from '../frame/contract';
import { h } from '../core/dom';
import { colourOf, covalent, formula, isAtomXyz, parseCif, parseMol2, parsePdb, parseSdf, parseXyz, symbol, waals, type Mol, type MolFile, type Residue } from './lib/space-mol';
import { ribbon } from './lib/space-ribbon';
import { clearObject, createStage } from './lib/space-stage';
import { calm, checklist, choice, count, cssVar, dims, guarded, type Item, num, slider, toggle } from './lib/space-ui';

type Style = 'ribbon' | 'ball' | 'stick' | 'space';
const AMINO = 'ALA ARG ASN ASP CYS GLN GLU GLY HIS ILE LEU LYS MET PHE PRO SER THR TRP TYR VAL MSE'.split(' ');
const NAMES: Record<string, string> = { ALA: 'alanine', ARG: 'arginine', ASN: 'asparagine', ASP: 'aspartate', CYS: 'cysteine', GLN: 'glutamine', GLU: 'glutamate', GLY: 'glycine', HIS: 'histidine', ILE: 'isoleucine', LEU: 'leucine', LYS: 'lysine', MET: 'methionine', PHE: 'phenylalanine', PRO: 'proline', SER: 'serine', THR: 'threonine', TRP: 'tryptophan', TYR: 'tyrosine', VAL: 'valine' };

const render: Renderer = async (ctx) => {
  const text = await ctx.text(400 * 1024 * 1024);
  if (/^Microsoft C\/C\+\+/.test(text)) throw new Error('This is a Windows debug symbol file, which shares its ending with protein files. It has no molecule in it.');
  if (ctx.ext === 'xyz' && !isAtomXyz(text)) return (await import('./pointcloud')).default(ctx);
  const file = read(text, ctx.ext);
  if (ctx.signal.aborted) return;
  const main = file.mols[0]!;
  const crystal = file.crystal;
  let mol: Mol = crystal ? (crystal.whole ? crystal.unit : crystal.packed) : main;
  const kinds = tally(main);
  const big = kinds.protein + kinds.nucleic > 2;
  ctx.facts([...file.facts, ...facts(main, file, kinds, big)]);
  for (const n of file.notes) ctx.finding('info', n);

  const stage = await createStage(ctx, { label: 'Molecule', unit: 'Å', scan: false, wire: false });
  if (!stage) return;
  const group = new Group();
  stage.content.add(group);

  // ---- state
  let style: Style = big ? 'ribbon' : 'ball';
  let paint = main.chains.length > 1 && big ? 'chain' : 'structure';
  let frame = 0;
  let waters = !big && kinds.water > 0 && kinds.water === main.residues.length;
  let hydrogens = true;
  const chains = main.chains.map(() => true);
  let shown: { i: number; r: number }[] = [];

  let carbon = new Color(), tints: Color[] = [], ssTint: Record<Residue['ss'], Color> = { H: new Color(), E: new Color(), C: new Color() };
  const theme = () => {
    const dark = new Color(cssVar('--paper')).getHSL({ h: 0, s: 0, l: 0 }).l < 0.4;
    const [o, g, b] = ['--orange', '--green', '--blue'].map((v) => new Color(cssVar(v)));
    carbon = new Color(dark ? 0x93a1a8 : 0x48545c);
    const mix = (x: Color, y: Color, t: number) => x.clone().lerp(y, t);
    const far = new Color(dark ? 0xffffff : 0x10202a);
    tints = [b!, o!, g!, mix(b!, g!, 0.5), mix(o!, far, 0.45), mix(o!, g!, 0.5), mix(b!, far, 0.45), mix(g!, far, 0.45), mix(b!, o!, 0.5)];
    ssTint = { H: o!, E: b!, C: new Color(dark ? 0x9fb0b6 : 0x8fa1a7) };
  };

  const ball = (n: number) => new IcosahedronGeometry(1, n > 60_000 ? 1 : n > 12_000 ? 2 : n > 1500 ? 4 : 9);
  const m4 = new Matrix4(), q = new Quaternion(), up = new Vector3(0, 1, 0), a = new Vector3(), b = new Vector3(), dir = new Vector3(), mid = new Vector3(), size = new Vector3();
  const colour = (i: number) => { const c = colourOf(mol.z[i]!); return c === null ? carbon : tmp.setHex(c); };
  const tmp = new Color();
  const skin = () => new MeshStandardMaterial({ roughness: 0.42 });

  const build = () => {
    clearObject(group);
    group.clear();
    const pos = mol.frames[frame] ?? mol.pos;
    const owner = new Int32Array(mol.n).fill(-1);
    mol.residues.forEach((r, i) => owner.fill(i, r.from, r.to));
    const drawRibbon = style === 'ribbon' && big;
    // ---- which atoms
    const vis = new Uint8Array(mol.n);
    const bonded = new Uint8Array(mol.n);
    for (let i = 0; i < mol.bonds.length; i += 3) bonded[mol.bonds[i]!] = bonded[mol.bonds[i + 1]!] = 1;
    for (let i = 0; i < mol.n; i++) {
      const r = mol.residues[owner[i]!];
      if (r && !chains[r.chain]) continue;
      if (r?.kind === 'water' && !waters) continue;
      if (mol.z[i] === 1 && !hydrogens) continue;
      if (drawRibbon && r && (r.kind === 'protein' || r.kind === 'nucleic')) continue;
      vis[i] = 1;
    }
    const list: number[] = [];
    for (let i = 0; i < mol.n; i++) if (vis[i]) list.push(i);
    shown = [];
    const crowd = list.length > 400_000;
    const radius = (i: number) => (style === 'space' ? waals(mol.z[i]!) : style === 'stick' && bonded[i] ? 0.17 : mol.residues[owner[i]!]?.kind === 'water' ? 0.3 : Math.max(0.24, covalent(mol.z[i]!) * 0.42) * (big ? 0.85 : 1));
    if (list.length) {
      const mesh = new InstancedMesh(ball(list.length), skin(), list.length);
      list.forEach((i, k) => {
        const r = radius(i);
        m4.makeScale(r, r, r).setPosition(pos[i * 3]!, pos[i * 3 + 1]!, pos[i * 3 + 2]!);
        mesh.setMatrixAt(k, m4);
        mesh.setColorAt(k, colour(i));
        shown.push({ i, r });
      });
      mesh.frustumCulled = false;
      group.add(mesh);
    }
    // ---- bonds, each half in the colour of its atom
    if (style !== 'space' && !crowd) {
      const rods: [number, number, number, number, number][] = [];
      const thin = big ? 0.13 : 0.12;
      for (let i = 0; i < mol.bonds.length; i += 3) {
        const x = mol.bonds[i]!, y = mol.bonds[i + 1]!, o = mol.bonds[i + 2]!;
        if (!vis[x] || !vis[y]) continue;
        if (style === 'stick' || o === 1) rods.push([x, y, 0, style === 'stick' ? 0.17 : thin, 0]);
        else if (o === 2) rods.push([x, y, 0.13, 0.075, 0], [x, y, -0.13, 0.075, 0]);
        else if (o === 3) rods.push([x, y, 0.17, 0.06, 0], [x, y, 0, 0.06, 0], [x, y, -0.17, 0.06, 0]);
        else rods.push([x, y, 0.1, 0.085, 0], [x, y, -0.12, 0.045, 0]);
      }
      if (rods.length) {
        const mesh = new InstancedMesh(new CylinderGeometry(1, 1, 1, rods.length > 20_000 ? 6 : 16, 1, true), skin(), rods.length * 2);
        const near = neighbours(mol);
        const off = new Vector3();
        rods.forEach(([x, y, shift, r], k) => {
          a.fromArray(pos, x * 3); b.fromArray(pos, y * 3);
          dir.subVectors(b, a);
          const l = dir.length() || 1e-6;
          dir.divideScalar(l);
          off.set(0, 0, 0);
          if (shift) {
            // Side by side in the plane of the neighbouring atoms.
            const n = near(x, y) ?? near(y, x);
            off.set(0.31, 0.52, 0.8);
            if (n !== null) off.fromArray(pos, n * 3).sub(a);
            off.addScaledVector(dir, -off.dot(dir));
            if (off.lengthSq() < 1e-4) off.set(-dir.y, dir.x, dir.z ? 0 : 0.01);
            off.normalize().multiplyScalar(shift);
          }
          q.setFromUnitVectors(up, dir);
          for (const [e, t] of [[x, 0.25], [y, 0.75]] as const) {
            mid.copy(a).addScaledVector(dir, l * t).add(off);
            mesh.setMatrixAt(k * 2 + (t > 0.5 ? 1 : 0), m4.compose(mid, q, size.set(r, l / 2, r)));
            mesh.setColorAt(k * 2 + (t > 0.5 ? 1 : 0), colour(e));
          }
        });
        mesh.frustumCulled = false;
        group.add(mesh);
      }
    }
    if (drawRibbon) {
      const g = ribbon(mol, pos, (c) => chains[c]!);
      const tone = (r: Residue) => (paint === 'chain' ? tints[r.chain % tints.length]! : r.kind === 'nucleic' ? tints[r.chain % tints.length]! : ssTint[r.ss]);
      if (g.index.length) {
        const c = new Float32Array(g.position.length);
        for (let i = 0; i < g.residue.length; i++) tone(mol.residues[g.residue[i]!]!).toArray(c, i * 3);
        const geo = new BufferGeometry().setAttribute('position', new BufferAttribute(g.position, 3)).setAttribute('normal', new BufferAttribute(g.normal, 3)).setAttribute('color', new BufferAttribute(c, 3));
        geo.setIndex(new BufferAttribute(g.index, 1));
        group.add(new Mesh(geo, new MeshStandardMaterial({ vertexColors: true, roughness: 0.5, side: DoubleSide })));
      }
      // The steps of the ladder in DNA and RNA
      const rungs = mol.residues.filter((r) => r.kind === 'nucleic' && chains[r.chain] && r.sugar >= 0 && r.base >= 0);
      if (rungs.length) {
        const mesh = new InstancedMesh(new CylinderGeometry(0.28, 0.28, 1, 10), skin(), rungs.length * 2);
        rungs.forEach((r, k) => [[r.p, r.sugar], [r.sugar, r.base]].forEach(([x, y], e) => {
          a.fromArray(pos, x! * 3); b.fromArray(pos, y! * 3);
          const l = dir.subVectors(b, a).length() || 1e-6;
          mesh.setMatrixAt(k * 2 + e, m4.compose(mid.addVectors(a, b).multiplyScalar(0.5), q.setFromUnitVectors(up, dir.divideScalar(l)), size.set(1, l + 0.2, 1)));
          mesh.setColorAt(k * 2 + e, tone(r));
        }));
        mesh.frustumCulled = false;
        group.add(mesh);
      }
      // Residues can be pointed at too.
      for (const r of mol.residues) if ((r.kind === 'protein' || r.kind === 'nucleic') && chains[r.chain]) shown.push({ i: r.kind === 'protein' ? r.ca : r.p, r: 1.3 });
    }
    if (mol.cell && (!big || style !== 'ribbon')) {
      const c = mol.cell, p: number[] = [];
      const corner = (x: number, y: number, z: number) => [0, 1, 2].map((k) => x * c[k]! + y * c[3 + k]! + z * c[6 + k]!);
      for (const [x, y, z] of [[0, 0, 0], [1, 1, 0], [1, 0, 1], [0, 1, 1]] as const) for (const [i, j, k] of [[1 - x, y, z], [x, 1 - y, z], [x, y, 1 - z]] as const) p.push(...corner(x, y, z), ...corner(i, j, k));
      if (!(crystal?.whole && mol === crystal.unit)) group.add(new LineSegments(new BufferGeometry().setAttribute('position', new BufferAttribute(new Float32Array(p), 3)), new LineBasicMaterial({ color: cssVar('--ink-2') })));
    }
    hide();
    stage.invalidate();
  };
  const place = () => {
    // Nothing visible, such as a file of water only, must not be an error.
    if (!shown.length && kinds.water && !waters) { waters = true; build(); }
    return stage.place();
  };

  // ---- tools
  const t = stage.ui.tools;
  t.append(choice('Style', [...(big ? [['ribbon', 'Ribbon'] as [string, string]] : []), ['ball', 'Balls and sticks'], ['stick', 'Sticks'], ['space', 'Space filling']], style, (v) => { style = v as Style; build(); }));
  if (big) t.append(choice('Colour', [['structure', 'By structure'], ['chain', 'By chain']], paint, (v) => { paint = v; build(); }));
  if (crystal) t.append(choice('Show', [['one', crystal.whole ? 'Molecule' : 'Listed atoms'], ['cell', 'Whole cell']], crystal.whole ? 'one' : 'cell', (v) => { mol = v === 'one' ? crystal.unit : crystal.packed; build(); stage.place(); }));
  if (kinds.water && big) t.append(toggle('Water', waters, (on) => { waters = on; build(); }));
  if (!big && main.z.includes(1) && main.z.some((z) => z > 1)) t.append(toggle('Hydrogen', true, (on) => { hydrogens = on; build(); }));
  const many = mol.frames.length > 1 ? mol.frames.length : file.mols.length;
  if (many > 1) {
    const move = mol.frames.length > 1;
    const s = slider(move ? 'Model' : 'Molecule', 1, many, 1, (v) => `${v} of ${count(many)}`, (v) => go(v - 1));
    const go = (v: number) => {
      if (move) { frame = v; build(); } else { mol = file.mols[v]!; build(); stage.place(); }
    };
    if (move) {
      let on = false, clock = 0;
      const b = h('button', { class: 'btn' }, 'Play');
      b.onclick = () => { on = !on; b.textContent = on ? 'Pause' : 'Play'; stage.invalidate(); };
      stage.onFrame((dt) => {
        if (!on) return false;
        clock += dt;
        if (clock > (calm() ? 0.5 : Math.max(0.06, Math.min(0.25, 4 / many)))) { clock = 0; const v = s.get() % many; s.set(v + 1); go(v); }
        return true;
      });
      t.append(b);
    }
    t.append(s.el);
  }

  // ---- list beside the view
  const elements = new Map<number, number>();
  for (const z of main.z) elements.set(z, (elements.get(z) ?? 0) + 1);
  const kindsOf = [...elements].sort((x, y) => x[0] - y[0]);
  const items: Item[] = big && main.chains.length > 1
    ? main.chains.map((c, i) => ({ label: `Chain ${c || '(no name)'}`, note: count(main.residues.reduce((n, r) => n + (r.chain === i && r.kind !== 'water' ? 1 : 0), 0)), swatch: '', change: (on: boolean) => { chains[i] = on; build(); } }))
    : [];
  const list = checklist(items), legend = checklist(kindsOf.map(([z, n]) => ({ label: z ? symbol(z) : 'Unknown', note: count(n), swatch: '' })));
  const swatches = () => {
    list.swatches.forEach((s, i) => { s!.style.background = `#${tints[i % tints.length]!.getHexString()}`; });
    legend.swatches.forEach((s, i) => { const c = colourOf(kindsOf[i]![0]); s!.style.background = `#${(c === null ? carbon : new Color(c)).getHexString()}`; });
  };
  stage.ui.side(items.length ? 'Chains' : 'Elements', h('div', null, items.length ? list.el : null, legend.el));

  // ---- the name of what is under the pointer
  const tip = h('div', { class: 'space-tip', hidden: true });
  stage.ui.view.append(tip);
  const hide = () => { tip.hidden = true; };
  const ray = new Raycaster(), ndc = new Vector2(), local = new Vector3(), away = new Vector3();
  const seek = (e: PointerEvent) => {
    const r = stage.ui.view.getBoundingClientRect();
    const x = e.clientX - r.left, y = e.clientY - r.top;
    ray.setFromCamera(ndc.set((x / r.width) * 2 - 1, 1 - (y / r.height) * 2), stage.camera);
    // The ray in the molecule's own space, then a sphere test for every atom.
    group.updateWorldMatrix(true, false);
    m4.copy(group.matrixWorld).invert();
    local.copy(ray.ray.origin).applyMatrix4(m4);
    away.copy(ray.ray.direction).transformDirection(m4);
    const pos = mol.frames[frame] ?? mol.pos;
    let best = Infinity, hit = -1;
    for (const s of shown) {
      const dx = pos[s.i * 3]! - local.x, dy = pos[s.i * 3 + 1]! - local.y, dz = pos[s.i * 3 + 2]! - local.z;
      const along = dx * away.x + dy * away.y + dz * away.z;
      const far = dx * dx + dy * dy + dz * dz - along * along;
      const rr = (s.r + 0.05) ** 2;
      if (along > 0 && far < rr && along - Math.sqrt(rr - far) < best) { best = along - Math.sqrt(rr - far); hit = s.i; }
    }
    if (hit < 0) return hide();
    tip.textContent = name(mol, hit, style === 'ribbon');
    tip.hidden = false;
    tip.style.left = `${Math.max(4, Math.min(x + 14, r.width - tip.offsetWidth - 6))}px`;
    tip.style.top = `${Math.max(4, Math.min(y + 14, r.height - tip.offsetHeight - 6))}px`;
  };
  let wait = 0;
  stage.ui.view.addEventListener('pointermove', (e) => { cancelAnimationFrame(wait); if (e.buttons) return hide(); wait = requestAnimationFrame(() => seek(e)); });
  stage.ui.view.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse') { cancelAnimationFrame(wait); hide(); } });
  stage.ui.view.addEventListener('pointerup', (e) => { if (e.pointerType !== 'mouse') seek(e); });
  stage.controls.addEventListener('change', hide);

  let ready = false;
  stage.onTheme(() => { theme(); swatches(); if (ready) build(); });
  build();
  const box = place();
  ready = true;
  ctx.facts([['Dimensions', dims(box.max.x - box.min.x, box.max.y - box.min.y, box.max.z - box.min.z, 'Å')]]);
};

function read(text: string, ext: string): MolFile {
  const head = text.slice(0, 4000);
  if (/^data_/m.test(head) && /^\s*(_|loop_|#|data_)/m.test(head)) return parseCif(text);
  if (/^@<TRIPOS>/m.test(head)) return parseMol2(text);
  if (/V[23]000\s*$/m.test(head)) return parseSdf(text);
  if (/^(HEADER|TITLE |CRYST1|ATOM  |HETATM|REMARK|MODEL |COMPND)/m.test(head)) return parsePdb(text);
  switch (ext) {
    case 'cif': return parseCif(text);
    case 'mol2': return parseMol2(text);
    case 'mol': case 'sdf': return parseSdf(text);
    case 'xyz': return parseXyz(text);
    default: if (isAtomXyz(text)) return parseXyz(text); return parsePdb(text);
  }
}

function tally(m: Mol) {
  const t = { protein: 0, nucleic: 0, water: 0, other: 0 };
  for (const r of m.residues) t[r.kind]++;
  return t;
}

function facts(m: Mol, f: MolFile, k: ReturnType<typeof tally>, big: boolean): [string, string][] {
  const out: [string, string][] = [];
  const listed = f.mols.length > 1;
  if (!big && m.title && !f.facts.some(([q]) => q === 'Title')) out.push([listed ? 'First molecule' : 'Name', m.title]);
  if (listed) out.push(['Molecules', count(f.mols.length)]);
  if (!big && m.n <= 2000 && !f.crystal) {
    const x = formula(m.z);
    out.push(['Formula', x.text], ['Molar mass', `${num(x.mass)} g/mol`]);
  }
  if (f.crystal) out.push(['Atoms in the cell', count(f.crystal.packed.n)]);
  out.push([f.crystal ? 'Atoms listed' : 'Atoms', count(m.n)]);
  if (!big && m.bonds.length && !f.crystal) out.push(['Bonds', count(m.bonds.length / 3)]);
  if (big) {
    const chains = m.chains.map((c, i) => {
      let p = 0, n = 0;
      for (const r of m.residues) if (r.chain === i) { if (r.kind === 'protein') p++; else if (r.kind === 'nucleic') n++; }
      return p ? `${c || '(no name)'} protein, ${count(p)} residues` : n ? `${c || '(no name)'} nucleic acid, ${count(n)} units` : '';
    }).filter(Boolean);
    out.push([chains.length === 1 ? 'Chain' : 'Chains', chains.length > 12 ? `${chains.length}: ${chains.slice(0, 12).join('; ')} and more` : chains.join('; ')]);
    const ss = (q: Residue['ss']) => m.residues.filter((r) => r.kind === 'protein' && r.ss === q).length;
    if (k.protein) out.push(['Structure', `${Math.round((ss('H') / k.protein) * 100)}% helix, ${Math.round((ss('E') / k.protein) * 100)}% strand`]);
    const others = new Map<string, number>();
    for (const r of m.residues) if (r.kind === 'other') others.set(r.name, (others.get(r.name) ?? 0) + 1);
    if (others.size) out.push(['Other molecules', [...others].slice(0, 20).map(([n, c]) => (c > 1 ? `${n} (${c})` : n)).join(', ')]);
    if (k.water) out.push(['Water', `${count(k.water)} molecules`]);
  }
  return out;
}

function name(m: Mol, i: number, whole: boolean): string {
  let lo = 0, hi = m.residues.length - 1;
  while (lo < hi) { const q = (lo + hi + 1) >> 1; if (m.residues[q]!.from <= i) lo = q; else hi = q - 1; }
  const r = m.residues[lo];
  const atom = m.names?.[i] ?? '';
  const el = symbol(m.z[i]!);
  if (!r || (!r.name && !m.chains[r.chain])) return atom && atom !== el ? `${atom} (${el} ${i + 1})` : `${el} ${i + 1}`;
  const full = NAMES[r.name];
  const place = `${r.name} ${r.seq}${m.chains[r.chain] ? `, chain ${m.chains[r.chain]}` : ''}`;
  if (whole && (r.kind === 'protein' || r.kind === 'nucleic')) return `${place}${full ? `, ${full}` : ''}`;
  return `${atom}, ${place}${full && AMINO.includes(r.name) ? `, ${full}` : ''}`;
}

/** Any other atom bonded to x, to find the plane of a double bond. */
function neighbours(m: Mol): (x: number, not: number) => number | null {
  const first = new Int32Array(m.n).fill(-1), second = new Int32Array(m.n).fill(-1);
  for (let i = 0; i < m.bonds.length; i += 3) for (const [x, y] of [[m.bonds[i]!, m.bonds[i + 1]!], [m.bonds[i + 1]!, m.bonds[i]!]] as const) if (first[x]! < 0) first[x] = y; else if (second[x]! < 0) second[x] = y;
  return (x, not) => (first[x]! >= 0 && first[x] !== not ? first[x]! : second[x]! >= 0 && second[x] !== not ? second[x]! : null);
}

export default guarded(render, 'This molecule file is damaged, so it cannot be drawn.');
