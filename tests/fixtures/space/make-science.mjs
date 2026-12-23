// Writes the molecule and point cloud test files. Usage: node tests/fixtures/space/make-science.mjs
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const dir = dirname(fileURLToPath(import.meta.url));
const put = (n, d) => writeFileSync(join(dir, n), d);
let seed = 11;
const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const f = (v, w, d) => v.toFixed(d).padStart(w);

// ---- caffeine
const caf = `O .47 2.5688 .0006|O -3.1271 -.4436 -.0003|N -.9686 -1.3125 0|N 2.2182 .1412 -.0003|N -1.3477 1.0797 -.0001|N 1.4119 -1.9372 .0002|C .8579 .2592 -.0008|C .3897 -1.0264 -.0004|C .0307 1.422 -.0006|C -1.9061 -.2495 -.0004|C 2.5032 -1.1998 .0003|C -1.4276 -2.696 .0008|C 3.1926 1.2061 .0003|C -2.2969 2.1881 .0007|H 3.5163 -1.5787 .0008|H -1.0451 -3.1973 -.8937|H -2.5186 -2.7596 .0011|H -1.0447 -3.1963 .8957|H 4.1992 .7801 .0002|H 3.0468 1.8092 -.8992|H 3.0466 1.8083 .9004|H -1.8087 3.1651 -.0003|H -2.9322 2.1027 .8881|H -2.9346 2.1021 -.8849`.split('|').map((s) => { const q = s.split(' '); return [q[0], ...q.slice(1).map(Number)]; });
const cb = '1 9 2,2 10 2,3 8 1,3 10 1,3 12 1,4 7 1,4 11 1,4 13 1,5 9 1,5 10 1,5 14 1,6 8 1,6 11 2,7 8 2,7 9 1,11 15 1,12 16 1,12 17 1,12 18 1,13 19 1,13 20 1,13 21 1,14 22 1,14 23 1,14 24 1'.split(',').map((s) => s.split(' ').map(Number));
const molBlock = (name, at, bo) => `${name}\n  handmade3D\n\n${String(at.length).padStart(3)}${String(bo.length).padStart(3)}  0     0  0  0  0  0  0999 V2000\n${at.map((a) => `${f(a[1], 10, 4)}${f(a[2], 10, 4)}${f(a[3], 10, 4)} ${a[0].padEnd(3)} 0  0  0  0  0  0  0  0  0  0  0  0`).join('\n')}\n${bo.map((b) => b.map((v) => String(v).padStart(3)).join('') + '  0  0  0  0').join('\n')}\nM  END\n`;
put('caffeine.mol', molBlock('Caffeine', caf, cb));
const benz = [], bb = [];
for (let i = 0; i < 6; i++) { const a = (i * Math.PI) / 3; benz.push(['C', 1.39 * Math.cos(a), 1.39 * Math.sin(a), 0]); }
for (let i = 0; i < 6; i++) { const a = (i * Math.PI) / 3; benz.push(['H', 2.48 * Math.cos(a), 2.48 * Math.sin(a), 0]); bb.push([i + 1, ((i + 1) % 6) + 1, i % 2 ? 1 : 2], [i + 1, i + 7, 1]); }
put('two.sdf', `${molBlock('Caffeine', caf, cb)}> <NOTE>\nstimulant\n\n$$$$\n${molBlock('Benzene', benz, bb)}$$$$\n`);
put('v3000.mol', `Benzene\n  handmade3D\n\n  0  0  0     0  0            999 V3000\nM  V30 BEGIN CTAB\nM  V30 COUNTS 12 12 0 0 0\nM  V30 BEGIN ATOM\n${benz.map((a, i) => `M  V30 ${i + 1} ${a[0]} ${a[1].toFixed(4)} ${a[2].toFixed(4)} 0 0`).join('\n')}\nM  V30 END ATOM\nM  V30 BEGIN BOND\n${bb.map((b, i) => `M  V30 ${i + 1} ${b[2]} ${b[0]} ${b[1]}`).join('\n')}\nM  V30 END BOND\nM  V30 END CTAB\nM  END\n`);
put('benzene.mol2', `@<TRIPOS>MOLECULE\nBenzene\n 12 12 1\nSMALL\nNO_CHARGES\n\n@<TRIPOS>ATOM\n${benz.map((a, i) => `${i + 1} ${a[0]}${i + 1} ${a.slice(1).map((v) => v.toFixed(4)).join(' ')} ${a[0] === 'C' ? 'C.ar' : 'H'} 1 BNZ1 0.0`).join('\n')}\n@<TRIPOS>BOND\n${bb.map((b, i) => `${i + 1} ${b[0]} ${b[1]} ${b[0] <= 6 && b[1] <= 6 ? 'ar' : 1}`).join('\n')}\n`);
put('vibration.xyz', Array.from({ length: 24 }, (_, t) => `12\nstep ${t}\n${benz.map((a, i) => `${a[0]} ${(a[1] * (1 + 0.06 * Math.sin((t / 24) * 6.283))).toFixed(4)} ${(a[2] * (1 + 0.06 * Math.sin((t / 24) * 6.283))).toFixed(4)} ${(0.25 * Math.sin((t / 24) * 6.283) * (i % 2 ? 1 : -1)).toFixed(4)}`).join('\n')}\n`).join(''));

// ---- a protein built from its backbone angles
const sub = (a, b) => a.map((v, i) => v - b[i]), add = (a, b, k = 1) => a.map((v, i) => v + b[i] * k), cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], unit = (a) => { const l = Math.hypot(...a); return a.map((v) => v / l); };
const D = Math.PI / 180;
const next = (a, b, c, len, ang, tor) => { const bc = unit(sub(c, b)), n = unit(cross(sub(b, a), bc)), m = cross(n, bc); const x = -len * Math.cos(ang * D), y = len * Math.sin(ang * D) * Math.cos(tor * D), z = len * Math.sin(ang * D) * Math.sin(tor * D); return [0, 1, 2].map((i) => c[i] + x * bc[i] + y * m[i] + z * n[i]); };
const H = [-60, -45], S = [-120, 130];
const plan = [...Array(3).fill(S), ...Array(22).fill(H), [-90, 0], [70, 20], [-90, 120], ...Array(9).fill(S), [55, 38], [80, 5], ...Array(9).fill(S), [-70, 150], [60, 40], [-80, -10], ...Array(16).fill(H), [-90, 120], [-100, 120]];
const seq = 'MET LYS ALA LEU GLU GLU ALA ARG LYS TYR ALA GLU GLU LEU GLY'.split(' ');
const build = (jig = 0) => {
  const out = []; let N = [0, 0, 0], CA = [1.458, 0, 0], C = next([0, 1, 0], N, CA, 1.525, 111, -60);
  plan.forEach(([phi, psi], i) => {
    const p = psi + jig * (rnd() - 0.5), h = phi + jig * (rnd() - 0.5);
    const res = seq[i % seq.length];
    const Nn = next(N, CA, C, 1.329, 116.6, p), O = next(N, CA, C, 1.231, 120.4, p + 180);
    const CB = next(C, N, CA, 1.53, 110.4, -122.6 + 0 * h);
    out.push(['N', N, res, i + 1], ['CA', CA, res, i + 1], ['C', C, res, i + 1], ['O', O, res, i + 1]);
    if (res !== 'GLY') out.push(['CB', CB, res, i + 1], ['CG', next(N, CA, CB, 1.52, 114, -60), res, i + 1]);
    const CAn = next(CA, C, Nn, 1.458, 121.7, 180), ph = plan[i + 1]?.[0] ?? -60;
    const Cn = next(C, Nn, CAn, 1.525, 111, ph + jig * (rnd() - 0.5));
    N = Nn; CA = CAn; C = Cn;
  });
  return out;
};
const prot = build();
// ---- a stretch of DNA beside it
const dna = [];
for (let s = 0; s < 2; s++) for (let k = 0; k < 14; k++) {
  const i = s ? 13 - k : k, a0 = i * 36 * D, z = i * 3.38;
  const at = (r, a, dz) => [r * Math.cos(a0 + (s ? -a : a) * D) + 34, r * Math.sin(a0 + (s ? -a : a) * D), z + (s ? -dz : dz)];
  const o = s ? 150 : 0; const g = (r, a, dz) => at(r, a + (s ? -o : 0), dz);
  for (const [n, r, a, dz] of [['P', 8.9, -10, -1.9], ["O5'", 7.7, -4, -1.7], ["C5'", 7.7, 4, -1.9], ["C4'", 7.6, 14, -1], ["C3'", 8.2, 24, -0.4], ["C1'", 5.9, 30, -0.1], ['N1', 3.8, 24, 0], ['C2', 2.9, 45, 0], ['N3', 1.5, 45, 0], ['C6', 3.9, 5, 0]]) dna.push([n, g(r, a, dz), ['DA', 'DC', 'DG', 'DT'][(k + s) % 4], k + 1, s ? 'C' : 'B']);
}
const lig = caf.slice(0, 14).map((a, i) => [`${a[0]}${i + 1}`, [a[1] + 14, a[2] + 16, a[3] + 6], 'CFF', 201, 'A', a[0]]);
const wat = Array.from({ length: 40 }, (_, i) => ['O', [rnd() * 50 - 5, rnd() * 40 - 10, rnd() * 40 - 5], 'HOH', 301 + i, 'A', 'O']);
let serial = 0;
const row = (a, het) => { const [n, p, r, q, ch = 'A', el = n[0]] = a; serial++; return `${het ? 'HETATM' : 'ATOM  '}${String(serial % 100000).padStart(5)} ${(el.length === 2 ? n : ` ${n}`).padEnd(4)} ${r.padStart(3)} ${ch}${String(q).padStart(4)}    ${p.map((v) => f(v, 8, 3)).join('')}  1.00 20.00          ${el.padStart(2)}`; };
const model = (p) => { serial = 0; return [...p.map((a) => row(a)), 'TER', ...dna.map((a) => row(a)), 'TER', ...lig.map((a) => row(a, 1)), ...wat.map((a) => row(a, 1))].join('\n'); };
const headr = 'HEADER    DNA BINDING PROTEIN                     01-JAN-26   0SYN              \nTITLE     A MADE UP PROTEIN NEXT TO A SHORT PIECE OF DNA                        \nEXPDTA    THEORETICAL MODEL                                                     \nREMARK   2 RESOLUTION.    1.80 ANGSTROMS.                                       \n';
put('protein.pdb', `${headr}${model(prot)}\nEND\n`);
put('models.pdb', `${headr}${Array.from({ length: 8 }, (_, i) => `MODEL     ${String(i + 1).padStart(4)}\n${model(build(5))}\nENDMDL`).join('\n')}\nEND\n`);
const cifRow = (a, het, i) => { const [n, p, r, q, ch = 'A', el = n[0]] = a; return `${het ? 'HETATM' : 'ATOM'} ${i} ${el} ${n.includes("'") ? `"${n}"` : n} . ${r} ${ch} ${q} ? ${p.map((v) => v.toFixed(3)).join(' ')} ${q} ${r} ${ch} ${n.includes("'") ? `"${n}"` : n} 1`; };
put('protein.cif', `data_0SYN\n_entry.id 0SYN\n_struct.title 'A made up protein'\n_exptl.method 'X-RAY DIFFRACTION'\n_refine.ls_d_res_high 1.80\nloop_\n_struct_conf.conf_type_id\n_struct_conf.id\n_struct_conf.beg_auth_asym_id\n_struct_conf.beg_auth_seq_id\n_struct_conf.end_auth_asym_id\n_struct_conf.end_auth_seq_id\nHELX_P H1 A 4 A 25\nHELX_P H2 A 52 A 67\n#\nloop_\n_struct_sheet_range.sheet_id\n_struct_sheet_range.beg_auth_asym_id\n_struct_sheet_range.beg_auth_seq_id\n_struct_sheet_range.end_auth_seq_id\nS1 A 29 37\nS1 A 40 48\n#\nloop_\n${'group_PDB id type_symbol label_atom_id label_alt_id label_comp_id label_asym_id label_seq_id pdbx_PDB_ins_code Cartn_x Cartn_y Cartn_z auth_seq_id auth_comp_id auth_asym_id auth_atom_id pdbx_PDB_model_num'.split(' ').map((s) => `_atom_site.${s}`).join('\n')}\n${[...prot, ...dna].map((a, i) => cifRow(a, 0, i + 1)).join('\n')}\n${lig.map((a, i) => cifRow(a, 1, i + 5000)).join('\n')}\n#\n`);
if (process.argv.includes('--big')) { // 54,000 atoms, for speed checks; not kept
  const l = []; serial = 0; for (let k = 0; k < 135; k++) { const o = [(k % 5) * 60, (Math.floor(k / 5) % 5) * 45, Math.floor(k / 25) * 45]; for (const a of prot) l.push(row([a[0], add(a[1], o), a[2], a[3], String.fromCharCode(65 + (k % 26))])); l.push('TER'); }
  writeFileSync(process.argv.at(-1), `${l.join('\n')}\nEND\n`);
}
put('salt.cif', "data_NaCl\n_chemical_name_mineral Halite\n_chemical_formula_sum 'Cl Na'\n_cell_length_a 5.6402(2)\n_cell_length_b 5.6402(2)\n_cell_length_c 5.6402(2)\n_cell_angle_alpha 90\n_cell_angle_beta 90\n_cell_angle_gamma 90\n_symmetry_space_group_name_H-M 'F m -3 m'\nloop_\n_symmetry_equiv_pos_as_xyz\n  'x,y,z'\n  'x,y+1/2,z+1/2'\n  'x+1/2,y,z+1/2'\n  'x+1/2,y+1/2,z'\nloop_\n_atom_site_label\n_atom_site_fract_x\n_atom_site_fract_y\n_atom_site_fract_z\nNa 0.00000 0.00000 0.00000\nCl 0.50000 0.50000 0.50000\n");
put('urea.cif', "data_urea\n_chemical_name_common Urea\n_cell_length_a 5.565\n_cell_length_b 5.565\n_cell_length_c 4.684\n_cell_angle_alpha 90\n_cell_angle_beta 90\n_cell_angle_gamma 90\n_symmetry_space_group_name_H-M 'P -4 21 m'\nloop_\n_symmetry_equiv_pos_as_xyz\nx,y,z\n-x,-y,z\ny,-x,-z\n-y,x,-z\n1/2-x,1/2+y,-z\n1/2+x,1/2-y,-z\n1/2-y,1/2-x,z\n1/2+y,1/2+x,z\nloop_\n_atom_site_label\n_atom_site_type_symbol\n_atom_site_fract_x\n_atom_site_fract_y\n_atom_site_fract_z\nC1 C 0 .5 .326\nO1 O 0 .5 .5953\nN1 N .1459 .6459 .1766\nH1 H .2575 .7575 .2827\nH2 H .1441 .6441 -.0380\n");

// ---- a hill with a house and trees
const pts = [];
const ground = (x, y) => 6 * Math.sin(x / 22) * Math.cos(y / 27) + 2 * Math.sin(x / 7 + y / 9);
for (let i = 0; i < 60000; i++) { const x = rnd() * 120, y = rnd() * 90; const inside = x > 50 && x < 68 && y > 35 && y < 48; if (inside) { const z = 10 + 5 - Math.abs(y - 41.5) * 0.55; pts.push([x, y, z, 6, 900, [178, 74, 52]]); } else { const g = ground(x, y); const road = Math.abs(y - 20 - 4 * Math.sin(x / 20)) < 3; pts.push([x, y, g + (rnd() - 0.5) * 0.15, road ? 11 : 2, road ? 300 : 1400, road ? [120, 122, 126] : [104 + rnd() * 30, 132 + rnd() * 30, 72]]); } }
for (let t = 0; t < 26; t++) { const cx = rnd() * 116 + 2, cy = 52 + rnd() * 35, r = 2 + rnd() * 2, g = ground(cx, cy); for (let i = 0; i < 1100; i++) { const u = rnd() * 6.283, v = Math.acos(2 * rnd() - 1); pts.push([cx + r * Math.cos(u) * Math.sin(v), cy + r * Math.sin(u) * Math.sin(v), g + 6 + r * 1.3 * Math.cos(v), 5, 700, [48 + rnd() * 30, 96 + rnd() * 40, 44]]); } }
const las = (minor, fmt, len) => {
  const head = minor === 4 ? 375 : 227; const b = Buffer.alloc(head + pts.length * len); b.write('LASF'); b[24] = 1; b[25] = minor; b.write('TEST SCANNER', 26); b.write('make-science.mjs', 58); b.writeUInt16LE(120, 90); b.writeUInt16LE(2026, 92); b.writeUInt16LE(head, 94); b.writeUInt32LE(head, 96); b[104] = fmt; b.writeUInt16LE(len, 105); b.writeUInt32LE(minor === 4 ? 0 : pts.length, 107);
  for (let i = 0; i < 3; i++) { b.writeDoubleLE(0.001, 131 + i * 8); b.writeDoubleLE([431000, 5412000, 120][i], 155 + i * 8); }
  if (minor === 4) b.writeBigUInt64LE(BigInt(pts.length), 247);
  pts.forEach((p, i) => { const o = head + i * len; for (let k = 0; k < 3; k++) b.writeInt32LE(Math.round(p[k] * 1000), o + k * 4); b.writeUInt16LE(p[4], o + 12); b[o + (fmt >= 6 ? 16 : 15)] = p[3]; const c = fmt === 7 ? 30 : fmt === 3 ? 28 : 0; if (c) p[5].forEach((v, k) => b.writeUInt16LE(Math.round(v) * 257, o + c + k * 2)); });
  return b;
};
put('hill.las', las(2, 3, 34)); put('hill14.las', las(4, 6, 30));
const few = pts.filter((_, i) => i % 6 === 0);
const pack = (c) => (Math.round(c[0]) << 16) | (Math.round(c[1]) << 8) | Math.round(c[2]);
const ph = (kind, n) => `# .PCD v0.7 - Point Cloud Data file format\nVERSION 0.7\nFIELDS x y z rgb\nSIZE 4 4 4 4\nTYPE F F F U\nCOUNT 1 1 1 1\nWIDTH ${n}\nHEIGHT 1\nVIEWPOINT 0 0 0 1 0 0 0\nPOINTS ${n}\nDATA ${kind}\n`;
put('hill-ascii.pcd', ph('ascii', few.length) + few.map((p) => `${p.slice(0, 3).map((v) => v.toFixed(3)).join(' ')} ${pack(p[5])}`).join('\n') + '\n');
const raw = Buffer.alloc(few.length * 16); few.forEach((p, i) => { for (let k = 0; k < 3; k++) raw.writeFloatLE(p[k], i * 16 + k * 4); raw.writeUInt32LE(pack(p[5]), i * 16 + 12); });
put('hill-binary.pcd', Buffer.concat([Buffer.from(ph('binary', few.length)), raw]));
const soa = Buffer.alloc(raw.length); few.forEach((_, i) => { for (let k = 0; k < 4; k++) raw.copy(soa, k * few.length * 4 + i * 4, i * 16 + k * 4, i * 16 + k * 4 + 4); });
const lzf = (s) => { const o = []; const seen = new Map(); let lit = 0; const flush = (e) => { while (lit < e) { const n = Math.min(32, e - lit); o.push(n - 1, ...s.subarray(lit, lit + n)); lit += n; } }; for (let i = 0; i < s.length - 2;) { const k = (s[i] << 16) | (s[i + 1] << 8) | s[i + 2]; const j = seen.get(k); seen.set(k, i); if (j !== undefined && i - j <= 8192) { let n = 3; while (n < 264 && i + n < s.length && s[j + n] === s[i + n]) n++; flush(i); const d = i - j - 1, l = n - 2; if (l < 7) o.push((l << 5) | (d >> 8)); else o.push((7 << 5) | (d >> 8), l - 7); o.push(d & 255); i += n; lit = i; } else i++; } flush(s.length); return Buffer.from(o); };
const z = lzf(soa); const zs = Buffer.alloc(8); zs.writeUInt32LE(z.length, 0); zs.writeUInt32LE(soa.length, 4);
put('hill-compressed.pcd', Buffer.concat([Buffer.from(ph('binary_compressed', few.length)), zs, z]));
put('hill.pts', `${few.length}\n${few.map((p) => `${p.slice(0, 3).map((v) => v.toFixed(3)).join(' ')} ${-p[4]} ${p[5].map(Math.round).join(' ')}`).join('\n')}\n`);
console.log('science fixtures written');
