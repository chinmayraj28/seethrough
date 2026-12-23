// Reads molecule files: PDB, mmCIF and CIF, MOL and SDF, MOL2, XYZ.

const SYMBOLS = 'H He Li Be B C N O F Ne Na Mg Al Si P S Cl Ar K Ca Sc Ti V Cr Mn Fe Co Ni Cu Zn Ga Ge As Se Br Kr Rb Sr Y Zr Nb Mo Tc Ru Rh Pd Ag Cd In Sn Sb Te I Xe Cs Ba La Ce Pr Nd Pm Sm Eu Gd Tb Dy Ho Er Tm Yb Lu Hf Ta W Re Os Ir Pt Au Hg Tl Pb Bi Po At Rn Fr Ra Ac Th Pa U Np Pu Am Cm Bk Cf Es Fm Md No Lr Rf Db Sg Bh Hs Mt Ds Rg Cn Nh Fl Mc Lv Ts Og'.split(' ');
const NUMBER = new Map(SYMBOLS.map((s, i) => [s.toUpperCase(), i + 1]));
NUMBER.set('D', 1);
NUMBER.set('T', 1);
/** Covalent radii in hundredths of an angstrom, hydrogen first. */
const COVALENT = [31, 28, 128, 96, 84, 76, 71, 66, 57, 58, 166, 141, 121, 111, 107, 105, 102, 106, 203, 176, 170, 160, 153, 139, 139, 132, 126, 124, 132, 122, 122, 120, 119, 120, 120, 116, 220, 195, 190, 175, 164, 154, 147, 146, 142, 139, 145, 144, 142, 139, 139, 138, 139, 140, 244, 215, 207, 204, 203, 201, 199, 198, 198, 196, 194, 192, 192, 189, 190, 187, 187, 175, 170, 162, 151, 144, 141, 136, 136, 132, 145, 146, 148, 140, 150, 150, 260, 221, 215, 206, 200, 196, 190, 187, 180, 169];
const WAALS: Record<number, number> = { 1: 1.1, 2: 1.4, 3: 1.82, 5: 1.92, 6: 1.7, 7: 1.55, 8: 1.52, 9: 1.47, 10: 1.54, 11: 2.27, 12: 1.73, 14: 2.1, 15: 1.8, 16: 1.8, 17: 1.75, 18: 1.88, 19: 2.75, 20: 2.31, 28: 1.63, 29: 1.4, 30: 1.39, 34: 1.9, 35: 1.85, 47: 1.72, 53: 1.98, 78: 1.75, 79: 1.66, 80: 1.55, 92: 1.86 };
const MASS = [1.008, 4.0026, 6.94, 9.0122, 10.81, 12.011, 14.007, 15.999, 18.998, 20.18, 22.99, 24.305, 26.982, 28.085, 30.974, 32.06, 35.45, 39.95, 39.098, 40.078, 44.956, 47.867, 50.942, 51.996, 54.938, 55.845, 58.933, 58.693, 63.546, 65.38, 69.723, 72.63, 74.922, 78.971, 79.904, 83.798, 85.468, 87.62, 88.906, 91.224, 92.906, 95.95, 97, 101.07, 102.91, 106.42, 107.87, 112.41, 114.82, 118.71, 121.76, 127.6, 126.9, 131.29, 132.91, 137.33, 138.91, 140.12, 140.91, 144.24, 145, 150.36, 151.96, 157.25, 158.93, 162.5, 164.93, 167.26, 168.93, 173.05, 174.97, 178.49, 180.95, 183.84, 186.21, 190.23, 192.22, 195.08, 196.97, 200.59, 204.38, 207.2, 208.98, 209, 210, 222, 223, 226, 227, 232.04, 231.04, 238.03];
const COLOURS: Record<number, number> = { 1: 0xe4e9ea, 2: 0xb8e2e6, 3: 0x9a63c7, 4: 0x9bbf3b, 5: 0xe0a094, 7: 0x3f68d8, 8: 0xd8382c, 9: 0x6fbf4a, 10: 0x9fd3de, 11: 0x8d5bc9, 12: 0x5d9a3c, 13: 0xb09a9a, 14: 0xc9a878, 15: 0xe3821f, 16: 0xdcb52a, 17: 0x35a84a, 18: 0x7fc4d4, 19: 0x7c49b5, 20: 0x4f9a48, 22: 0x9a9fa6, 24: 0x7c8fc0, 25: 0x9071bd, 26: 0xc9642c, 27: 0xd9808f, 28: 0x58ad58, 29: 0xbd7337, 30: 0x7579a8, 34: 0xd98f1e, 35: 0x9c3127, 47: 0xaeb4b8, 53: 0x7c2aa0, 56: 0x3f9a42, 78: 0xb9bcc6, 79: 0xd8ac2a, 80: 0xa3a4bc, 82: 0x5d6168, 92: 0x3b8fd0 };

export const symbol = (z: number) => SYMBOLS[z - 1] ?? '?';
export const covalent = (z: number) => (COVALENT[z - 1] ?? 150) / 100;
export const waals = (z: number) => WAALS[z] ?? Math.min(2.4, covalent(z) + 0.6);
/** Null for carbon, whose colour follows the theme. */
export const colourOf = (z: number): number | null => (z === 6 ? null : COLOURS[z] ?? (z === 0 ? 0x9a9a9a : 0x7f9aa8));

export type Kind = 'protein' | 'nucleic' | 'water' | 'other';
export interface Residue { chain: number; seq: string; name: string; from: number; to: number; kind: Kind; ss: 'H' | 'E' | 'C'; ca: number; o: number; p: number; base: number; sugar: number }
export interface Mol {
  n: number; z: Uint8Array; pos: Float32Array; names: string[] | null;
  bonds: Uint32Array; // a, b, order
  frames: Float32Array[]; // more positions for the same atoms
  chains: string[]; residues: Residue[];
  cell: number[] | null; // three vectors
  title: string;
}
export interface MolFile { mols: Mol[]; facts: [string, string][]; crystal?: { unit: Mol; packed: Mol; whole: boolean }; notes: string[] }

const MAX_ATOMS = 3_000_000;
const bad = (s: string) => new Error(s);
const short = (what: string) => bad(`The file ends too early. Some of its ${what} are missing.`);

export function element(s: string): number { return NUMBER.get(s.trim().toUpperCase()) ?? 0; }
/** The element of an atom that is only named, such as CA in a protein or Cl1 in a crystal. */
export function guess(name: string, protein = false): number {
  const m = /[A-Za-z]+/.exec(name)?.[0].toUpperCase() ?? '';
  if (protein && /^[CNOSPH]/.test(m)) return NUMBER.get(m[0]!)!;
  return NUMBER.get(m.slice(0, 2)) ?? NUMBER.get(m[0] ?? '') ?? 0;
}

class Build {
  z: number[] = []; pos: number[] = []; names: string[] = []; res: { chain: string; seq: string; name: string; from: number }[] = [];
  add(z: number, x: number, y: number, w: number, name: string, chain?: string, seq?: string, res?: string) {
    if (!(Math.abs(x) < 1e6 && Math.abs(y) < 1e6 && Math.abs(w) < 1e6)) throw bad(`Atom ${this.z.length + 1} has no readable position. The file is damaged or cut short.`);
    if (this.z.length >= MAX_ATOMS) throw bad('This file has more than 3 million atoms, which is too many to draw.');
    if (chain !== undefined) {
      const last = this.res.at(-1);
      if (!last || last.chain !== chain || last.seq !== seq || last.name !== res) this.res.push({ chain, seq: seq!, name: res!, from: this.z.length });
    }
    this.z.push(z);
    this.pos.push(x, y, w);
    this.names.push(name);
  }
  mol(bonds: number[] | null, title = '', cell: number[] | null = null, extra: number[] = []): Mol {
    const n = this.z.length;
    const z = Uint8Array.from(this.z), pos = Float32Array.from(this.pos);
    const chains: string[] = [];
    const residues = this.res.map((r, i): Residue => {
      let c = chains.indexOf(r.chain);
      if (c < 0) c = chains.push(r.chain) - 1;
      return classify({ chain: c, seq: r.seq, name: r.name, from: r.from, to: this.res[i + 1]?.from ?? n, kind: 'other', ss: 'C', ca: -1, o: -1, p: -1, base: -1, sugar: -1 }, this.names);
    });
    const got = bonds ?? findBonds(z, pos);
    if (extra.length) { const seen = new Set<number>(); for (let i = 0; i < got.length; i += 3) seen.add(Math.min(got[i]!, got[i + 1]!) * n + Math.max(got[i]!, got[i + 1]!)); for (let i = 0; i < extra.length; i += 2) { const k = Math.min(extra[i]!, extra[i + 1]!) * n + Math.max(extra[i]!, extra[i + 1]!); if (!seen.has(k)) { seen.add(k); got.push(extra[i]!, extra[i + 1]!, 1); } } }
    return { n, z, pos, names: this.names, bonds: Uint32Array.from(got), frames: [], chains, residues, cell, title };
  }
}

const WATER = new Set(['HOH', 'WAT', 'DOD', 'H2O', 'SOL', 'TIP', 'TIP3', 'TP3', 'SPC']);
function classify(r: Residue, names: string[]): Residue {
  if (WATER.has(r.name)) { r.kind = 'water'; return r; }
  let c = false, sugar = false;
  for (let i = r.from; i < r.to; i++) {
    const a = names[i]!;
    if (a === 'CA') r.ca = i; else if (a === 'O' || a === 'OXT' && r.o < 0) r.o = i; else if (a === 'P') r.p = i;
    else if (a === 'C' || a === 'N') c = true;
    else if (a === "C4'" || a === 'C4*') { sugar = true; if (r.p < 0) r.p = i; }
    else if (a === "C1'" || a === 'C1*') r.sugar = i;
    if (a === 'N1' || (a === 'N3' && r.base < 0)) r.base = i;
  }
  if (r.ca >= 0 && (c || r.to - r.from === 1)) r.kind = 'protein';
  else if (r.p >= 0 && (sugar || r.sugar >= 0 || (r.to - r.from === 1 && names[r.from] === 'P'))) r.kind = 'nucleic';
  return r;
}

/** Bonds between atoms that are close enough, found through a grid of small boxes. */
export function findBonds(z: Uint8Array, pos: Float32Array): number[] {
  const n = z.length;
  const out: number[] = [];
  if (n < 2) return out;
  let top = 0;
  for (let i = 0; i < n; i++) if (covalent(z[i]!) > top) top = covalent(z[i]!);
  const size = Math.max(1, top * 2 + 0.45);
  const cell = new Map<string, number[]>();
  const key = (x: number, y: number, w: number) => `${x},${y},${w}`;
  for (let i = 0; i < n; i++) { const k = key(Math.floor(pos[i * 3]! / size), Math.floor(pos[i * 3 + 1]! / size), Math.floor(pos[i * 3 + 2]! / size)); const l = cell.get(k); if (l) l.push(i); else cell.set(k, [i]); }
  const degree = new Uint8Array(n);
  for (const [k, list] of cell) {
    const [x, y, w] = k.split(',').map(Number) as [number, number, number];
    // A damaged file can put everything in one place. Real boxes hold few atoms.
    if (list.length > 400) continue;
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (let c = -1; c <= 1; c++) {
      const near = cell.get(key(x + a, y + b, w + c));
      if (!near || near.length > 400) continue;
      for (const i of list) for (const j of near) {
        if (j <= i || (z[i] === 1 && z[j] === 1)) continue;
        const dx = pos[i * 3]! - pos[j * 3]!, dy = pos[i * 3 + 1]! - pos[j * 3 + 1]!, dz = pos[i * 3 + 2]! - pos[j * 3 + 2]!;
        const d = dx * dx + dy * dy + dz * dz;
        const max = covalent(z[i]!) + covalent(z[j]!) + (z[i] === 1 || z[j] === 1 ? 0.3 : 0.42);
        if (d > max * max || d < 0.16 || degree[i]! > 12 || degree[j]! > 12) continue;
        degree[i]!++; degree[j]!++;
        out.push(i, j, 1);
      }
    }
  }
  return out;
}

// ---- which parts are helices and strands, when the file does not say
export function secondary(m: Mol): void {
  const r = m.residues;
  const d = (i: number, j: number) => { const a = r[i]!.ca * 3, b = r[j]!.ca * 3; return Math.hypot(m.pos[a]! - m.pos[b]!, m.pos[a + 1]! - m.pos[b + 1]!, m.pos[a + 2]! - m.pos[b + 2]!); };
  const run = (i: number) => i + 4 < r.length && [0, 1, 2, 3, 4].every((k) => r[i + k]!.kind === 'protein' && r[i + k]!.chain === r[i]!.chain && (k === 0 || d(i + k - 1, i + k) < 4.3));
  for (let i = 0; i < r.length; i++) {
    if (!run(i)) continue;
    const a = d(i, i + 2), b = d(i, i + 3), c = d(i, i + 4);
    if (Math.abs(a - 5.5) < 0.6 && Math.abs(b - 5.2) < 0.7 && Math.abs(c - 6.3) < 0.9) for (let k = 0; k <= 4; k++) r[i + k]!.ss = 'H';
    else if (Math.abs(a - 6.7) < 0.6 && Math.abs(b - 10) < 0.9 && Math.abs(c - 13) < 1.2) for (let k = 0; k <= 3; k++) if (r[i + k]!.ss !== 'H') r[i + k]!.ss = 'E';
  }
  tidy(r);
}
/** A helix or strand of one or two residues is noise. */
function tidy(r: Residue[]): void {
  for (let i = 0; i < r.length;) {
    let j = i;
    while (j < r.length && r[j]!.ss === r[i]!.ss && r[j]!.chain === r[i]!.chain) j++;
    if (r[i]!.ss !== 'C' && j - i < 3) for (let k = i; k < j; k++) r[k]!.ss = 'C';
    i = j;
  }
}
interface Range { chain: string; a: string; b: string; ss: 'H' | 'E' }
function applyRanges(m: Mol, ranges: Range[]): void {
  if (!ranges.length) { secondary(m); return; }
  const at = new Map<string, number>();
  m.residues.forEach((r, i) => { const k = `${m.chains[r.chain]}|${r.seq}`; if (!at.has(k)) at.set(k, i); });
  for (const q of ranges) {
    const a = at.get(`${q.chain}|${q.a}`), b = at.get(`${q.chain}|${q.b}`);
    if (a !== undefined && b !== undefined && b >= a && b - a < 5000) for (let i = a; i <= b; i++) m.residues[i]!.ss = q.ss;
  }
}

/** The vectors of a crystal cell from its lengths and angles. */
export function cellOf(a: number, b: number, c: number, al: number, be: number, ga: number): number[] | null {
  if (![a, b, c, al, be, ga].every((v) => Number.isFinite(v) && v > 0) || Math.max(al, be, ga) >= 180) return null;
  const D = Math.PI / 180;
  const ca = Math.cos(al * D), cb = Math.cos(be * D), cg = Math.cos(ga * D), sg = Math.sin(ga * D);
  const y = (ca - cb * cg) / sg;
  const q = 1 - cb * cb - y * y;
  return q > 0 ? [a, 0, 0, b * cg, b * sg, 0, c * cb, c * y, c * Math.sqrt(q)] : null;
}

// ---- PDB
export function parsePdb(text: string): MolFile {
  if (!/^(ATOM  |HETATM)/m.test(text)) throw bad('There are no atoms in this file.');
  const facts: [string, string][] = [];
  const notes: string[] = [];
  const ranges: Range[] = [];
  const conect: number[] = [];
  const serial = new Map<number, number>();
  const title: string[] = [], method: string[] = [];
  let first: Build | null = null, now = new Build(), cell: number[] | null = null, differ = 0, models = 0, id = '', kind = '', resolution = '';
  const frames: Float32Array[] = [];
  const alt = new Map<string, string>();
  const finish = () => {
    if (!now.z.length) return;
    models++;
    if (!first) first = now; else if (now.z.length === first.z.length) { if (frames.length < 2000) frames.push(Float32Array.from(now.pos)); } else differ++;
    now = new Build();
    alt.clear();
  };
  for (const line of lines(text)) {
    const tag = line.slice(0, 6);
    if (tag === 'ATOM  ' || tag === 'HETATM') {
      const name = line.slice(12, 16).trim(), res = line.slice(17, 21).trim(), chain = line[21]?.trim() ?? '', seq = line.slice(22, 27).trim();
      const a = line[16] ?? ' ';
      if (a !== ' ') { const k = chain + seq; const keep = alt.get(k); if (keep === undefined) alt.set(k, a); else if (keep !== a) continue; }
      if (line.length < 54) throw short('atoms');
      if (!first) serial.set(parseInt(line.slice(6, 11)), now.z.length);
      const z = element(line.slice(76, 78)) || (line[12] === ' ' || /^\d/.test(name) ? guess(name, true) : guess(name, tag === 'ATOM  '));
      now.add(z, num(line.slice(30, 38)), num(line.slice(38, 46)), num(line.slice(46, 54)), name, chain, seq, res);
    } else if (tag === 'ENDMDL') finish();
    else if (tag === 'CONECT') { const a = parseInt(line.slice(6, 11)); for (let i = 11; i + 5 <= Math.min(line.length, 31); i += 5) { const b = parseInt(line.slice(i, i + 5)); if (b > a && conect.length < 2_000_000) conect.push(a, b); } }
    else if (tag === 'HELIX ') ranges.push({ chain: line[19]?.trim() ?? '', a: line.slice(21, 26).trim(), b: line.slice(33, 38).trim(), ss: 'H' });
    else if (tag === 'SHEET ') ranges.push({ chain: line[21]?.trim() ?? '', a: line.slice(22, 27).trim(), b: line.slice(33, 38).trim(), ss: 'E' });
    else if (tag === 'TITLE ') title.push(line.slice(10).trim());
    else if (tag === 'HEADER') { kind = line.slice(10, 50).trim(); id = line.slice(62, 66).trim(); }
    else if (tag === 'EXPDTA') method.push(line.slice(10).trim());
    else if (tag === 'CRYST1') cell = cellOf(...([6, 15, 24, 33, 40, 47].map((v, i) => num(line.slice(v, v + (i < 3 ? 9 : 7)))) as [number, number, number, number, number, number]));
    else if (!resolution && tag === 'REMARK' && line.slice(7, 10) === '  2') resolution = /RESOLUTION\.\s+([\d.]+)/.exec(line)?.[1] ?? '';
  }
  finish();
  if (!first) throw bad('There are no atoms in this file.');
  const extra: number[] = [];
  for (let i = 0; i < conect.length; i += 2) { const a = serial.get(conect[i]!), b = serial.get(conect[i + 1]!); if (a !== undefined && b !== undefined && a !== b) extra.push(a, b); }
  const mol = (first as Build).mol(null, title.join(' '), cell && cell[0]! > 1.5 ? cell : null, extra);
  mol.frames = frames.length ? [mol.pos, ...frames] : [];
  applyRanges(mol, ranges);
  if (title.length) facts.push(['Title', sentenceCase(title.join(' '))]);
  if (id) facts.push(['PDB entry', id]);
  if (kind) facts.push(['Kind', sentenceCase(kind)]);
  if (method.length) facts.push(['Method', sentenceCase(method.join(' '))]);
  if (resolution) facts.push(['Resolution', `${+resolution} Å`]);
  if (models > 1) facts.push(['Models', String(models)]);
  if (differ) notes.push(`${differ} of the ${models} models have a different number of atoms and are not shown.`);
  if (!/^(END|CONECT|MASTER|TER|ENDMDL)/m.test(text.slice(-400)) && /^(HEADER|TITLE )/m.test(text.slice(0, 2000))) notes.push('The file has no closing line, so it may have been cut short.');
  return { mols: [mol], facts, notes };
}
const num = (s: string) => (s.trim() ? Number(s) : NaN);
const sentenceCase = (s: string) => (s === s.toUpperCase() ? s.charAt(0) + s.slice(1).toLowerCase() : s);
function* lines(text: string): Generator<string> {
  for (let at = 0; at < text.length;) { let e = text.indexOf('\n', at); if (e < 0) e = text.length; yield text.slice(at, text[e - 1] === '\r' ? e - 1 : e); at = e + 1; }
}

// ---- MOL and SDF
export function parseSdf(text: string): MolFile {
  const all = text.replace(/\r\n?/g, '\n').split(/^\$\$\$\$.*$/m).filter((s) => s.trim());
  const mols: Mol[] = [];
  const facts: [string, string][] = [];
  for (const [at, part] of all.entries()) {
    if (mols.length >= 5000) break;
    const l = part.replace(/^\n(?=[^\n]*\n[^\n]*\n[^\n]*\n[^\n]*V[23]000)/, '').split('\n');
    const row = l.findIndex((s, i) => i < 12 && /V[23]000\s*$/.test(s));
    const c = l[row >= 0 ? row : 3] ?? '';
    const start = (row >= 0 ? row : 3) + 1;
    const b = new Build(), bonds: number[] = [];
    if (/V3000/.test(c)) {
      const id = new Map<string, number>();
      let mode = '', closed = false;
      const joined = part.replace(/-\nM {2}V30 /g, '').split('\n');
      for (const s of joined) {
        if (!s.startsWith('M  V30 ')) continue;
        const f = s.slice(7).trim();
        const m = /^(BEGIN|END) (\w+)/.exec(f);
        if (m) { mode = m[1] === 'BEGIN' ? m[2]! : ''; if (m[1] === 'END' && m[2] === 'CTAB') closed = true; continue; }
        const q = f.split(/\s+/);
        if (mode === 'ATOM') { id.set(q[0]!, b.z.length); b.add(element(q[1]!), +q[2]!, +q[3]!, +q[4]!, q[1]!); }
        else if (mode === 'BOND') { const x = id.get(q[2]!), y = id.get(q[3]!); if (x === undefined || y === undefined) throw bad('A bond in this file points to an atom that does not exist.'); bonds.push(x, y, order(+q[1]!)); }
      }
      if (!closed) throw short('atoms or bonds');
    } else {
      const n = parseInt(c.slice(0, 3)), k = parseInt(c.slice(3, 6));
      if (!Number.isFinite(n) || !Number.isFinite(k) || n < 0 || k < 0) { if (at) break; throw bad('This is not a readable MOL file. The line with the number of atoms is missing.'); }
      if (l.length < start + n + k) throw short('atoms or bonds');
      for (let i = 0; i < n; i++) { const s = l[start + i]!; b.add(element(s.slice(31, 34)), num(s.slice(0, 10)), num(s.slice(10, 20)), num(s.slice(20, 30)), s.slice(31, 34).trim()); }
      for (let i = 0; i < k; i++) { const s = l[start + n + i]!; const x = parseInt(s.slice(0, 3)) - 1, y = parseInt(s.slice(3, 6)) - 1; if (!(x >= 0 && y >= 0 && x < n && y < n)) throw bad('A bond in this file points to an atom that does not exist.'); bonds.push(x, y, order(parseInt(s.slice(6, 9)))); }
      if (!/^M {2}END/m.test(part)) throw short('lines');
    }
    if (!b.z.length) continue;
    const m = b.mol(bonds, (l[0] ?? '').trim());
    mols.push(m);
    if (!at) {
      const made = (l[1] ?? '').slice(2, 10).trim();
      if (made) facts.push(['Made with', made]);
      const data = [...part.matchAll(/^> .*<([^>\n]{1,60})>.*\n([^\n]{1,300})/gm)].slice(0, 12);
      if (all.length === 1) for (const d of data) facts.push([d[1]!, d[2]!.trim()]);
    }
  }
  if (!mols.length) throw bad('There are no atoms in this file.');
  if (mols.every((m) => { for (let i = 2; i < m.pos.length; i += 3) if (m.pos[i]) return false; return true; }) && mols[0]!.n > 4) facts.push(['Layout', 'Flat, drawn for paper. The file has no depth.']);
  return { mols, facts, notes: [] };
}
const order = (o: number) => (o === 2 || o === 3 || o === 4 ? o : 1); // 4 is aromatic

// ---- MOL2
export function parseMol2(text: string): MolFile {
  const mols: Mol[] = [];
  for (const part of text.split(/^@<TRIPOS>MOLECULE[^\n]*\n/m).slice(1, 5001)) {
    const sect = new Map<string, string[]>();
    let cur: string[] = [];
    sect.set('MOLECULE', cur);
    for (const s of lines(part)) { const m = /^@<TRIPOS>(\w+)/.exec(s); if (m) sect.set(m[1]!, (cur = [])); else if (s.trim() && !s.startsWith('#')) cur.push(s); }
    const [n, k] = (sect.get('MOLECULE')![1] ?? '').trim().split(/\s+/).map(Number) as [number, number];
    const atoms = sect.get('ATOM') ?? [], bonds = sect.get('BOND') ?? [];
    if (atoms.length < n || bonds.length < (k || 0)) throw short('atoms or bonds');
    const b = new Build(), id = new Map<string, number>(), list: number[] = [];
    for (const s of atoms) { const q = s.trim().split(/\s+/); id.set(q[0]!, b.z.length); b.add(element((q[5] ?? '').split('.')[0]!) || guess(q[1] ?? ''), +q[2]!, +q[3]!, +q[4]!, q[1] ?? '', '', q[6] ?? '1', (q[7] ?? '').replace(/\d+$/, '')); }
    for (const s of bonds) { const q = s.trim().split(/\s+/); const x = id.get(q[1]!), y = id.get(q[2]!); if (x === undefined || y === undefined) throw bad('A bond in this file points to an atom that does not exist.'); list.push(x, y, q[3] === 'ar' ? 4 : order(+q[3]!)); }
    if (b.z.length) { const m = b.mol(list, (sect.get('MOLECULE')![0] ?? '').trim()); secondary(m); mols.push(m); }
  }
  if (!mols.length) throw bad('There are no molecules in this file.');
  return { mols, facts: [], notes: [] };
}

// ---- XYZ
export function isAtomXyz(text: string): boolean { return /^\s*\d+\s*(\r?\n|$)/.test(text.slice(0, 200)); }
export function parseXyz(text: string): MolFile {
  const l = text.split(/\r?\n/);
  const mols: Mol[] = [];
  const frames: Float32Array[] = [];
  let at = 0, same = true, count = 0;
  let first: Build | null = null, title = '', cell: number[] | null = null;
  while (at < l.length) {
    if (!l[at]!.trim()) { at++; continue; }
    const n = Number(l[at]!.trim());
    if (!Number.isInteger(n) || n < 1) { if (first) break; throw bad('This is not a readable XYZ file. It should start with the number of atoms.'); }
    if (at + 1 + n >= l.length + (l.at(-1) === '' ? 0 : 1) || !l[at + 1 + n]?.trim()) { if (l.length - at - 2 < n || !l[at + 1 + n]?.trim()) throw short('atoms'); }
    const b = new Build();
    for (let i = 0; i < n; i++) { const q = l[at + 2 + i]!.trim().split(/[\s,]+/); const z = /^\d+$/.test(q[0]!) ? +q[0]! : element(q[0]!) || guess(q[0]!); b.add(z, +q[1]!, +q[2]!, +q[3]!, q[0]!); }
    if (!first) {
      first = b;
      title = l[at + 1]!.trim();
      const m = /Lattice="([^"]+)"/i.exec(title)?.[1]?.trim().split(/\s+/).map(Number);
      if (m?.length === 9 && m.every(Number.isFinite)) cell = m;
    } else if (b.z.length !== first.z.length || b.z.some((z, i) => z !== first!.z[i])) same = false;
    count++;
    if (same) { if (frames.length < 3000) frames.push(Float32Array.from(b.pos)); }
    else if (mols.length < 3000) mols.push(b.mol(null, l[at + 1]!.trim()));
    at += n + 2;
  }
  if (!first) throw bad('There are no atoms in this file.');
  const m = first.mol(null, title.length < 200 ? title : '', cell);
  if (frames.length > 1) m.frames = frames;
  return { mols: [m, ...mols], facts: count > 1 ? [[same ? 'Steps' : 'Structures', String(count)]] : [], notes: [] };
}

// ---- CIF: names and values, with tables that start with loop_
export interface Cif { one: Map<string, string>; loops: { cols: string[]; rows: string[] }[]; open: boolean }
export function readCif(text: string): Cif {
  const one = new Map<string, string>();
  const loops: Cif['loops'] = [];
  let open = false, at = 0, blocks = 0;
  let quoted = false;
  const next = (): string | null => {
    for (;;) {
      while (at < text.length && text.charCodeAt(at) <= 32) at++;
      if (text[at] !== '#') break;
      at = text.indexOf('\n', at);
      if (at < 0) at = text.length;
    }
    if (at >= text.length) return null;
    const c = text[at]!;
    quoted = true;
    if (c === ';' && (at === 0 || text[at - 1] === '\n')) {
      const e = text.indexOf('\n;', at);
      if (e < 0) { open = true; at = text.length; return null; }
      const s = text.slice(at + 1, e);
      at = e + 2;
      return s.trim();
    }
    if (c === "'" || c === '"') {
      let e = at;
      do e = text.indexOf(c, e + 1); while (e > 0 && e + 1 < text.length && text.charCodeAt(e + 1) > 32);
      const nl = text.indexOf('\n', at);
      if (e > 0 && (nl < 0 || e < nl)) { const s = text.slice(at + 1, e); at = e + 1; return s; }
    }
    quoted = false;
    const s = at;
    while (at < text.length && text.charCodeAt(at) > 32) at++;
    return text.slice(s, at);
  };
  let t = next();
  while (t !== null) {
    const low = quoted ? '' : t.toLowerCase();
    if (low.startsWith('data_')) { if (blocks++ && (one.has('_cell_length_a') || loops.some((l) => /^_atom_site[._]/.test(l.cols[0]!)))) break; t = next(); }
    else if (low === 'loop_') {
      const cols: string[] = [], rows: string[] = [];
      while ((t = next()) !== null && !quoted && t.startsWith('_')) cols.push(t.toLowerCase());
      while (t !== null && (quoted || !/^(_|loop_|data_|save_)/i.test(t))) { rows.push(t); t = next(); }
      if (cols.length) { if (rows.length % cols.length) open = true; loops.push({ cols, rows }); }
    } else if (!quoted && t.startsWith('_')) { const v = next(); if (v === null) break; one.set(low, v); t = next(); }
    else t = next();
  }
  return { one, loops, open };
}

export function parseCif(text: string): MolFile {
  const c = readCif(text);
  if (!c.one.size && !c.loops.length) throw bad('This is not a readable CIF file.');
  const atoms = c.loops.find((l) => /^_atom_site[._]/.test(l.cols[0]!) && l.cols.some((x) => /cartn_x|fract_x/.test(x)));
  if (!atoms) throw bad(c.open ? 'The file ends too early. The table of atoms is missing.' : 'There is no table of atoms in this CIF file.');
  if (c.open && c.loops.at(-1) === atoms) throw short('atoms');
  const get = (k: string) => { const v = c.one.get(k); return v === undefined || v === '?' || v === '.' ? '' : v; };
  const n = (s: string) => parseFloat(s.replace(/\(.*$/, ''));
  const dot = atoms.cols[0]!.startsWith('_atom_site.') ? '.' : '_';
  const cell = cellOf(...(['length_a', 'length_b', 'length_c', 'angle_alpha', 'angle_beta', 'angle_gamma'].map((k) => n(get(`_cell${dot}${k}`))) as [number, number, number, number, number, number]));
  const w = atoms.cols.length, rows = atoms.rows.length / w;
  const col = (...names: string[]) => { for (const q of names) { const i = atoms.cols.indexOf(`_atom_site${dot}${q}`); if (i >= 0) return i; } return -1; };
  const v = (r: number, i: number) => (i < 0 ? '' : atoms.rows[r * w + i]!);
  const facts: [string, string][] = [];
  const add = (k: string, s: string) => { if (s) facts.push([k, s]); };

  if (col('cartn_x') >= 0 && dot === '.') {
    // Large molecules
    const [x, y, z, el, name, res, chain, seq, alt, model, ins] = [col('cartn_x'), col('cartn_y'), col('cartn_z'), col('type_symbol'), col('auth_atom_id', 'label_atom_id'), col('auth_comp_id', 'label_comp_id'), col('auth_asym_id', 'label_asym_id'), col('auth_seq_id', 'label_seq_id'), col('label_alt_id'), col('pdbx_pdb_model_num'), col('pdbx_pdb_ins_code')];
    let first: Build | null = null, now = new Build(), cur = '', differ = 0, models = 0;
    const frames: Float32Array[] = [];
    const keep = new Map<string, string>();
    const finish = () => { if (!now.z.length) return; models++; if (!first) first = now; else if (now.z.length === first.z.length) { if (frames.length < 2000) frames.push(Float32Array.from(now.pos)); } else differ++; now = new Build(); keep.clear(); };
    for (let r = 0; r < rows; r++) {
      const m = v(r, model);
      if (m !== cur) { finish(); cur = m; }
      const ic = v(r, ins);
      const q = v(r, seq) + (ic && ic !== '?' && ic !== '.' ? ic : '');
      const a = v(r, alt);
      if (a && a !== '.' && a !== '?') { const k = v(r, chain) + q; const s = keep.get(k); if (s === undefined) keep.set(k, a); else if (s !== a) continue; }
      now.add(element(v(r, el)) || guess(v(r, name), true), +v(r, x), +v(r, y), +v(r, z), v(r, name), v(r, chain), q, v(r, res));
    }
    finish();
    if (!first) throw bad('There are no atoms in this file.');
    const mol = (first as Build).mol(null, get('_struct.title'), cell);
    if (frames.length) mol.frames = [mol.pos, ...frames];
    const ranges: Range[] = [];
    const table = (prefix: string, ss: 'H' | 'E', test?: (row: (k: string) => string) => boolean) => {
      const l = c.loops.find((q) => q.cols[0]!.startsWith(prefix));
      const one = !l && [...c.one.keys()].some((k) => k.startsWith(prefix));
      const count = l ? l.rows.length / l.cols.length : one ? 1 : 0;
      for (let r = 0; r < count; r++) {
        const g = (k: string) => (l ? l.rows[r * l.cols.length + l.cols.indexOf(prefix + k)] ?? '' : get(prefix + k));
        if (test && !test(g)) continue;
        const i = (k: string) => { const s = g(k); return s && s !== '?' && s !== '.' ? s : ''; };
        ranges.push({ chain: g('beg_auth_asym_id'), a: g('beg_auth_seq_id') + i('pdbx_beg_pdb_ins_code'), b: g('end_auth_seq_id') + i('pdbx_end_pdb_ins_code'), ss });
      }
    };
    table('_struct_conf.', 'H', (g) => /^HELX/i.test(g('conf_type_id')));
    table('_struct_sheet_range.', 'E');
    applyRanges(mol, ranges);
    add('Title', get('_struct.title'));
    add('PDB entry', get('_entry.id'));
    add('Method', sentenceCase(get('_exptl.method') || (c.loops.find((l) => l.cols[0]!.startsWith('_exptl.'))?.rows ?? []).find((s) => /DIFFRACTION|MICROSCOPY|NMR/i.test(s)) || ''));
    const res0 = n(get('_refine.ls_d_res_high') || get('_em_3d_reconstruction.resolution'));
    if (res0 > 0) add('Resolution', `${res0} Å`);
    if (models > 1) add('Models', String(models));
    return { mols: [mol], facts, notes: differ ? [`${differ} of the ${models} models have a different number of atoms and are not shown.`] : [] };
  }

  // Crystals of small molecules
  const [fx, fy, fz, el, name, dis] = [col('fract_x'), col('fract_y'), col('fract_z'), col('type_symbol'), col('label'), col('disorder_group')];
  if (fx >= 0 && !cell) throw bad('The crystal cell in this file is missing or impossible, so the atoms cannot be placed.');
  const u: { z: number; f: [number, number, number]; name: string }[] = [];
  const [cx, cy, cz] = [col('cartn_x'), col('cartn_y'), col('cartn_z')];
  for (let r = 0; r < rows; r++) {
    const g = v(r, dis);
    if (g && !/^[.?1]|^-1/.test(g)) continue;
    const f: [number, number, number] = fx >= 0 ? [n(v(r, fx)), n(v(r, fy)), n(v(r, fz))] : [n(v(r, cx)), n(v(r, cy)), n(v(r, cz))];
    if (!f.every(Number.isFinite)) continue;
    u.push({ z: element(v(r, el).replace(/[\d+-]+$/, '')) || guess(v(r, name)), f, name: v(r, name) || v(r, el) });
  }
  if (!u.length) throw bad('There are no atoms with positions in this file.');
  const xyz = (f: number[]): [number, number, number] => (fx < 0 || !cell ? [f[0]!, f[1]!, f[2]!] : [f[0]! * cell[0]! + f[1]! * cell[3]! + f[2]! * cell[6]!, f[1]! * cell[4]! + f[2]! * cell[7]!, f[2]! * cell[8]!]);
  const make = (list: { z: number; f: number[]; name: string }[]) => { const b = new Build(); for (const a of list) b.add(a.z, ...xyz(a.f), a.name); return b.mol(null, '', cell); };
  const unit = make(u);
  const ops = (c.loops.map((l) => { const i = l.cols.findIndex((k) => /^_(symmetry_equiv_pos_as_xyz|space_group_symop[._]operation_xyz)$/.test(k)); return i < 0 ? null : l.rows.filter((_, r) => r % l.cols.length === i); }).find(Boolean) ?? []).slice(0, 400).map(symop).filter((o) => o !== null);
  if (!ops.length) ops.push([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0]);
  add('Name', get('_chemical_name_common') || get('_chemical_name_systematic') || get('_chemical_name_mineral'));
  add('Formula in file', get('_chemical_formula_sum'));
  add('Space group', get('_symmetry_space_group_name_h-m') || get('_space_group_name_h-m_alt'));
  if (cell) add('Cell', `${['a', 'b', 'c'].map((k) => n(get(`_cell_length_${k}`))).join(' × ')} Å, ${['alpha', 'beta', 'gamma'].map((k) => `${n(get(`_cell_angle_${k}`))}°`).join(' ')}`);
  if (!cell || fx < 0) return { mols: [unit], facts, notes: [] };

  // Every atom in the cell once, then either whole molecules or, for salts and metals, a filled box.
  type Spot = { z: number; name: string; f: [number, number, number]; first: boolean };
  const spots: Spot[] = [];
  const seen = new Set<string>();
  const near = (x: number) => Math.round(x * 400) % 400;
  ops.forEach((o, k) => {
    for (const q of u) {
      const f = [0, 4, 8].map((r) => { const t = o[r]! * q.f[0] + o[r + 1]! * q.f[1] + o[r + 2]! * q.f[2] + o[r + 3]!; const w = t - Math.floor(t + 1e-4); return Math.abs(w) < 1e-3 ? 0 : w; }) as [number, number, number];
      let taken = false;
      const c = f.map(near);
      for (let i = -1; i <= 1 && !taken; i++) for (let j = -1; j <= 1 && !taken; j++) for (let l = -1; l <= 1; l++) if (seen.has([c[0]! + i, c[1]! + j, c[2]! + l].map((v) => (v + 400) % 400).join())) { taken = true; break; }
      if (taken || spots.length > 60_000) continue;
      seen.add(c.join());
      spots.push({ z: q.z, name: q.name, f, first: k === 0 });
    }
  });
  const pieces = molecules(spots, xyz);
  if (pieces) return { mols: [unit], facts, crystal: { unit: make(pieces.filter((p) => p.some((q) => q.first)).flat()), packed: make(pieces.flat()), whole: true }, notes: [] };
  const box: Spot[] = [];
  for (const q of spots) {
    // Atoms on a face, edge or corner appear on every matching one.
    const [a, b, d] = q.f.map((v) => (v < 0.002 ? [v, v + 1] : [v])) as [number[], number[], number[]];
    for (const x of a) for (const y of b) for (const z of d) box.push({ ...q, f: [x, y, z] });
  }
  return { mols: [unit], facts, crystal: { unit, packed: make(box), whole: false }, notes: [] };
}

/** Puts atoms that are bonded across the edge of the cell back together. Null when the bonds never end, as in salt. */
function molecules<T extends { z: number; f: [number, number, number] }>(spots: T[], xyz: (f: number[]) => [number, number, number]): T[][] | null {
  const n = spots.length;
  if (n > 4000 || !spots.some((s) => s.z === 6)) return null;
  const put = new Array<[number, number, number] | undefined>(n);
  const out: T[][] = [];
  for (let s = 0; s < n; s++) {
    if (put[s]) continue;
    put[s] = spots[s]!.f;
    const group = [s];
    for (let g = 0; g < group.length; g++) {
      const i = group[g]!, a = put[i]!;
      for (let j = 0; j < n; j++) {
        if (j === i || (spots[i]!.z === 1 && spots[j]!.z === 1)) continue;
        const d = spots[j]!.f.map((v, k) => v - a[k]! - Math.round(v - a[k]!));
        const l = Math.hypot(...xyz(d));
        const h = spots[i]!.z === 1 || spots[j]!.z === 1;
        if (l < 0.4 || l > covalent(spots[i]!.z) + covalent(spots[j]!.z) + (h ? 0.3 : 0.42)) continue;
        const f = a.map((v, k) => v + d[k]!) as [number, number, number];
        const old = put[j];
        if (!old) { put[j] = f; group.push(j); } else if (old.some((v, k) => Math.abs(v - f[k]!) > 0.5)) return null;
      }
    }
    const mid = [0, 1, 2].map((k) => Math.floor(group.reduce((t, i) => t + put[i]![k]!, 0) / group.length + 1e-6));
    out.push(group.map((i) => ({ ...spots[i]!, f: put[i]!.map((v, k) => v - mid[k]!) as [number, number, number] })));
  }
  return out;
}

/** Turns "1/2-x, y, z+1/4" into numbers without running it as code. */
export function symop(s: string): number[] | null {
  const parts = s.replace(/['"\s]/g, '').toLowerCase().split(',');
  if (parts.length !== 3) return null;
  const out: number[] = [];
  for (const p of parts) {
    const row = [0, 0, 0, 0];
    const re = /([+-]?)(?:(\d+)\/(\d+)|(\d*\.?\d+))?\*?([xyz])?/g;
    let used = 0, m: RegExpExecArray | null;
    while (re.lastIndex < p.length && (m = re.exec(p)) && m[0]) {
      used += m[0].length;
      const k = (m[1] === '-' ? -1 : 1) * (m[2] ? +m[2] / (+m[3]! || 1) : m[4] ? +m[4] : 1);
      row[m[5] ? 'xyz'.indexOf(m[5]) : 3]! += k;
    }
    if (used !== p.length || !p) return null;
    out.push(...row);
  }
  return out;
}

/** Carbon first, then hydrogen, then the alphabet. */
export function formula(z: Uint8Array): { text: string; mass: number } {
  const n = new Map<number, number>();
  let mass = 0;
  for (const q of z) { n.set(q, (n.get(q) ?? 0) + 1); mass += MASS[q - 1] ?? 0; }
  const rank = (q: number) => (n.has(6) ? (q === 6 ? '0' : q === 1 ? '1' : symbol(q)) : symbol(q));
  const sub = (v: number) => (v === 1 ? '' : String(v).replace(/\d/g, (d) => String.fromCharCode(0x2080 + +d)));
  return { text: [...n].sort((a, b) => (rank(a[0]) < rank(b[0]) ? -1 : 1)).map(([q, c]) => symbol(q) + sub(c)).join(''), mass };
}
