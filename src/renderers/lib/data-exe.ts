import { cstrAt, entropy, hexs, latin, Reader, utf16, utf8, when, zstr } from './data-bin';
import { asn1 } from './data-asn1';
import { signedData } from './data-x509';

// Reads program files without running or loading anything in them.

export interface Section { name: string; at: number; size: number; addr: number | bigint; mem: number; flags: string; entropy: number; runs: boolean }
export interface Lib { name: string; names: string[]; how?: string }
export interface Prog {
  label: string; kind: string;
  facts: [string, string][];
  parts: { title: string; rows: [string, string][] }[];
  sections: Section[]; libs: Lib[]; loose: string[];
  exports: [name: string, at: string][];
  notes: ['info' | 'warn' | 'danger', string][];
  text?: { title: string; body: string }[];
}
const blank = (label: string, kind: string): Prog => ({ label, kind, facts: [], parts: [], sections: [], libs: [], loose: [], exports: [], notes: [], text: [] });
export const hx = (n: number | bigint) => `0x${n.toString(16)}`;
const CAP = 100_000;

/** A named packer, or code that looks compressed, means the real program is hidden until it runs. */
function packed(p: Prog) {
  const by = p.sections.find((s) => /^(\.?UPX[0-9!]?|\.aspack|\.adata|\.MPRESS\d?|\.petite|\.themida|\.vmp\d?|\.nsp\d|\.enigma\d?|FSG!|\.packed|PEC2|\.y0da|PELock.*|__UPX.*)$/i.test(s.name));
  if (by) { p.notes.push(['warn', `This program is packed: the section "${by.name}" shows its real code is hidden until it runs.`]); return; }
  const hot = p.sections.find((s) => s.runs && s.size > 4096 && s.entropy > 7.3);
  if (hot) p.notes.push(['warn', `The code in section "${hot.name}" looks compressed or encrypted, so this program may be packed.`]);
}
const slice = (b: Uint8Array, at: number, n: number) => b.subarray(Math.min(at, b.length), Math.min(at + n, b.length));

// ---- Windows

const PE_CPU: Record<number, string> = { 0x14c: 'x86, 32-bit', 0x8664: 'x86-64', 0xaa64: 'ARM64', 0x1c0: 'ARM', 0x1c4: 'ARM, 32-bit (Thumb-2)', 0x200: 'Itanium', 0xebc: 'EFI byte code', 0x5032: 'RISC-V 32', 0x5064: 'RISC-V 64', 0xa641: 'ARM64EC' };
const PE_SUB: Record<number, string> = { 1: 'Driver or system part', 2: 'Windows program with a window', 3: 'Console program', 5: 'OS/2', 7: 'POSIX', 9: 'Windows CE', 10: 'EFI program', 11: 'EFI boot driver', 12: 'EFI runtime driver', 14: 'Xbox', 16: 'Boot program' };

export function pe(b: Uint8Array): Prog {
  const r = new Reader(b), p = blank('Program', 'Windows program');
  const at = r.seek(0x3c).u32();
  if (at + 24 > b.length || latin(b.subarray(at, at + 4)) !== 'PE\0\0') {
    const o = blank('Program', 'DOS program');
    const s2 = latin(slice(b, at, 2));
    o.facts.push(['Kind', s2 === 'NE' ? '16-bit Windows program' : s2 === 'LE' || s2 === 'LX' ? 'OS/2 or VxD program' : 'MS-DOS program']);
    return o;
  }
  r.seek(at + 4);
  const cpu = r.u16(), n = r.u16(), stamp = r.u32(), symAt = r.u32(), symN = r.u32(), optN = r.u16(), flags = r.u16(), opt = r.p;
  const wide = r.u16() === 0x20b;
  const linker = `${r.u8()}.${r.u8()}`;
  const entry = r.seek(opt + 16).u32();
  const base = wide ? r.seek(opt + 24).u64() : BigInt(r.seek(opt + 28).u32());
  const osv = `${r.seek(opt + 40).u16()}.${r.u16()}`;
  const sub = r.seek(opt + 68).u16(), dll = r.u16();
  const dirAt = opt + (wide ? 112 : 96), dirN = Math.min(16, r.seek(dirAt - 4).u32());
  const dir = (i: number): [number, number] => (i < dirN && dirAt + i * 8 + 8 <= opt + optN ? [r.seek(dirAt + i * 8).u32(), r.u32()] : [0, 0]);
  const strTab = symAt ? symAt + symN * 18 : 0;
  r.seek(opt + optN);
  let end = 0;
  for (let i = 0; i < Math.min(n, 200); i++) {
    const raw = zstr(r.bytes(8)), mem = r.u32(), addr = r.u32(), size = r.u32(), pos = r.u32();
    r.skip(12);
    const f = r.u32();
    const name = /^\/\d+$/.test(raw) && strTab ? cstrAt(b, strTab + +raw.slice(1), 200) || raw : raw;
    p.sections.push({ name, at: pos, size, addr, mem, flags: [f & 0x40000000 && 'read', f & 0x80000000 && 'write', f & 0x20000000 && 'run'].filter(Boolean).join(', '), entropy: entropy(slice(b, pos, Math.min(size, 16e6))), runs: !!(f & 0x20000000) });
    if (size) end = Math.max(end, pos + size);
  }
  const off = (rva: number) => { for (const s of p.sections) { const a = Number(s.addr); if (rva >= a && rva < a + Math.max(s.mem, s.size)) return rva - a < s.size ? s.at + rva - a : -1; } return rva < 0x1000 ? rva : -1; };
  const safe = (f: () => void) => { try { f(); } catch { p.notes.push(['warn', 'Part of this program is damaged or was changed after it was built.']); } };

  const thunks = (first: number): string[] => {
    const names: string[] = [];
    let q = off(first);
    if (q < 0) return names;
    for (; names.length < 20000; q += wide ? 8 : 4) {
      const v = wide ? r.seek(q).u64() : BigInt(r.seek(q).u32());
      if (!v) break;
      if (v >> (wide ? 63n : 31n)) names.push(`number ${v & 0xffffn}`);
      else { const o = off(Number(v & 0x7fffffffn)); names.push(o < 0 ? '?' : cstrAt(b, o + 2, 512)); }
    }
    return names;
  };
  safe(() => {
    const [rva] = dir(1);
    for (let q = off(rva), i = 0; rva && q >= 0 && i < 2000; q += 20, i++) {
      const look = r.seek(q).u32(), name = r.seek(q + 12).u32(), addr = r.u32();
      if (!name && !addr) break;
      p.libs.push({ name: cstrAt(b, off(name), 260), names: thunks(look || addr) });
    }
  });
  safe(() => {
    const [rva] = dir(13);
    for (let q = off(rva), i = 0; rva && q >= 0 && i < 500; q += 32, i++) {
      const how = r.seek(q).u32(), name = r.u32(), look = r.seek(q + 16).u32();
      if (!name) break;
      if (how & 1) p.libs.push({ name: cstrAt(b, off(name), 260), names: thunks(look), how: 'loaded when first used' });
    }
  });
  let dllName = '';
  safe(() => {
    const [rva, len] = dir(0);
    if (!rva) return;
    const q = off(rva);
    if (q < 0) return;
    dllName = cstrAt(b, off(r.seek(q + 12).u32()), 260);
    const first = r.u32(), count = Math.min(r.u32(), 65536), nn = Math.min(r.u32(), 65536), fs = off(r.u32()), ns = off(r.u32()), os = off(r.u32());
    const named = new Set<number>();
    for (let i = 0; i < nn; i++) {
      const k = r.seek(os + i * 2).u16(), a = k < count ? r.seek(fs + k * 4).u32() : 0;
      named.add(k);
      p.exports.push([cstrAt(b, off(r.seek(ns + i * 4).u32()), 512), a >= rva && a < rva + len ? `passed to ${cstrAt(b, off(a), 260)}` : hx(a)]);
    }
    for (let k = 0; k < count; k++) if (!named.has(k)) { const a = r.seek(fs + k * 4).u32(); if (a) p.exports.push([`number ${k + first}`, hx(a)]); }
  });

  // Resources: version details and the manifest.
  const ver: [string, string][] = [];
  let manifest = '';
  const kinds = new Map<number | string, number>();
  safe(() => {
    const root = off(dir(2)[0]);
    if (!dir(2)[0] || root < 0) return;
    let seen = 0;
    const walk = (o: number, depth: number, kind: number | string) => {
      if (depth > 3 || ++seen > 20000) return;
      const c = r.seek(root + o + 12).u16() + r.u16();
      for (let i = 0; i < Math.min(c, 5000); i++) {
        const id = r.seek(root + o + 16 + i * 8).u32(), to = r.u32();
        const k = depth ? kind : id >>> 31 ? utf16(slice(b, root + (id & 0x7fffffff) + 2, r.seek(root + (id & 0x7fffffff)).u16() * 2)) : id;
        if (to >>> 31) { walk(to & 0x7fffffff, depth + 1, k); continue; }
        kinds.set(k, (kinds.get(k) ?? 0) + 1);
        const q = off(r.seek(root + to).u32()), size = r.u32();
        if (q < 0) continue;
        if (k === 16) version(slice(b, q, size), ver);
        if (k === 24 && !manifest) manifest = utf8(slice(b, q, Math.min(size, 100_000)));
      }
    };
    walk(0, 0, 0);
  });

  let pdb = '', repro = false;
  safe(() => {
    const [rva, len] = dir(6), q = off(rva);
    if (rva && q >= 0) for (let i = 0; i < Math.min(len / 28, 30); i++) {
      const t = r.seek(q + i * 28 + 12).u32(), o = r.seek(q + i * 28 + 24).u32();
      if (t === 16) repro = true;
      if (t === 2 && latin(slice(b, o, 4)) === 'RSDS') pdb = cstrAt(b, o + 24, 520);
    }
  });
  let net = '';
  safe(() => {
    const [rva] = dir(14), q = off(rva);
    if (!rva || q < 0) return;
    const m = off(r.seek(q + 8).u32());
    net = m >= 0 && latin(slice(b, m, 4)) === 'BSJB' ? zstr(slice(b, m + 16, Math.min(255, r.seek(m + 12).u32()))) : 'yes';
  });
  const [sigAt, sigLen] = dir(4);
  const sign: [string, string][] = [];
  if (sigAt && sigLen) try {
    const len = r.seek(sigAt).u32(), s = signedData(asn1(b, sigAt + 8, Math.min(b.length, sigAt + len))), who = s.signers[0], c = s.certs.find((x) => x.serial === who?.serial);
    sign.push(['Signed by', c?.name ?? 'unknown'], ['Certificate from', who?.issuer ?? ''], ['Certificate valid until', c?.to ? when(+c.to) : ''], ['Signed at', who?.at ? when(+who.at) : ''], ['Program name given', who?.program ?? ''], ['Hash', who?.digest ?? '']);
  } catch { p.notes.push(['warn', 'This program has a signature block that is damaged.']); }
  if (sigAt) end = Math.max(end, sigAt + sigLen);

  const isDll = !!(flags & 0x2000), driver = sub === 1;
  p.kind = driver ? 'Windows driver' : isDll ? 'Windows library' : PE_SUB[sub]?.startsWith('EFI') ? 'EFI program' : 'Windows program';
  p.facts.push(['Kind', p.kind], ['Processor', PE_CPU[cpu] ?? hx(cpu)], ['Signature', sign[0] ? `Present, ${sign[0][1]}. Not checked` : 'None'], ['Built', repro ? 'Hidden by the build tool' : stamp && stamp !== 0xffffffff ? when(stamp * 1000) : ''], ['.NET', net === 'yes' ? 'Yes' : net]);
  const level = /requestedExecutionLevel[^>]*level\s*=\s*["'](\w+)/i.exec(manifest)?.[1];
  if (level === 'requireAdministrator') p.notes.push(['warn', 'This program asks for administrator rights when it starts.']);
  p.parts.push({ title: 'Header', rows: [['Runs as', PE_SUB[sub] ?? String(sub)], ['Needs Windows version', osv], ['Linker version', linker], ['Starts at', hx(entry)], ['Preferred address', hx(base)], ['Own name', dllName], ['Rights asked for', level ?? ''], ['Debug file', pdb]] });
  if (ver.length) p.parts.push({ title: 'Version details, as written by the maker', rows: ver });
  if (sign.length) p.parts.push({ title: 'Signature, not checked here', rows: sign });
  p.parts.push({ title: 'Protection', rows: [['Random load address (ASLR)', dll & 0x40 ? 'Yes' : 'No'], ['Data cannot run (DEP)', dll & 0x100 ? 'Yes' : 'No'], ['Control flow guard', dll & 0x4000 ? 'Yes' : 'No']] });
  const KIND: Record<number, string> = { 1: 'Cursors', 2: 'Bitmaps', 3: 'Icons', 4: 'Menus', 5: 'Dialogs', 6: 'Text tables', 9: 'Shortcuts', 10: 'Raw data', 11: 'Message tables', 14: 'Icon groups', 16: 'Version details', 23: 'HTML', 24: 'Manifests' };
  if (kinds.size) p.parts.push({ title: 'Resources', rows: [...kinds].map(([k, c]) => [typeof k === 'number' ? (KIND[k] ?? `Type ${k}`) : k, String(c)]) });
  if (end && b.length - end > 512) p.parts.push({ title: 'Data after the program', rows: [['Starts at', hx(end)], ['Length', `${(b.length - end).toLocaleString('en')} bytes`], ['Looks like', carried(slice(b, end, 64))]] });
  if (manifest) p.text!.push({ title: 'Manifest', body: manifest });
  packed(p);
  return p;
}
const carried = (h: Uint8Array) => { const s = latin(h); return /^PK/.test(s) ? 'a zip archive' : /^Rar!/.test(s) ? 'a RAR archive' : /^7z\xbc/.test(s) ? 'a 7z archive' : /NullsoftInst/.test(s) ? 'an NSIS installer' : /^MSCF/.test(s) ? 'a cabinet archive' : ''; };

/** VS_VERSIONINFO is a tree of length, value length, type, UTF-16 key and value. */
function version(b: Uint8Array, out: [string, string][]) {
  const r = new Reader(b);
  const LABEL: Record<string, string> = { FileDescription: 'Description', ProductName: 'Product', CompanyName: 'Company', FileVersion: 'File version', ProductVersion: 'Product version', InternalName: 'Internal name', OriginalFilename: 'Original file name', LegalCopyright: 'Copyright', LegalTrademarks: 'Trademarks', Comments: 'Comments', PrivateBuild: 'Private build', SpecialBuild: 'Special build' };
  const walk = (from: number, to: number, deep: number) => {
    let p = from;
    while (p + 6 <= to && out.length < 200 && deep < 6) {
      const len = r.seek(p).u16(), vlen = r.u16(), type = r.u16();
      if (len < 6) return;
      const stop = Math.min(to, p + len);
      let k = r.p;
      while (k + 1 < stop && (b[k] || b[k + 1])) k += 2;
      const key = utf16(b.subarray(r.p, k));
      let v = (k + 2 + 3) & ~3;
      if (deep === 3 && type === 1 && vlen) { const s = utf16(b.subarray(v, Math.min(stop, v + vlen * 2))).trim(); if (s) out.push([LABEL[key] ?? key, s]); }
      else if (key !== 'VarFileInfo') { if (vlen) v = (v + vlen + 3) & ~3; walk(v, stop, deep + 1); }
      p = (stop + 3) & ~3;
    }
  };
  walk(0, b.length, 0);
}

// ---- Linux

const ELF_CPU: Record<number, string> = { 2: 'SPARC', 3: 'x86, 32-bit', 4: 'Motorola 68000', 8: 'MIPS', 20: 'PowerPC', 21: 'PowerPC 64', 22: 'IBM Z', 40: 'ARM', 42: 'SuperH', 43: 'SPARC 64', 50: 'Itanium', 62: 'x86-64', 83: 'AVR', 94: 'Xtensa', 183: 'ARM64', 190: 'CUDA', 224: 'AMD GPU', 243: 'RISC-V', 247: 'eBPF', 258: 'LoongArch' };
const ELF_OS: Record<number, string> = { 0: 'Linux or other Unix', 1: 'HP-UX', 2: 'NetBSD', 3: 'Linux', 6: 'Solaris', 9: 'FreeBSD', 12: 'OpenBSD', 97: 'ARM', 255: 'No operating system' };

export function elf(b: Uint8Array): Prog {
  const r = new Reader(b).seek(4), wide = r.u8() === 2;
  r.le = r.u8() !== 2;
  const osabi = r.seek(7).u8(), type = r.seek(16).u16(), cpu = r.u16();
  r.u32();
  const w = () => (wide ? r.n64() : r.u32());
  const entry = w(), ph = w(), sh = w();
  r.u32(); r.u16();
  const phS = r.u16(), phN = r.u16(), shS = r.u16();
  let shN = r.u16(), shI = r.u16();
  const p = blank('Program', 'Linux program');
  type S = { name: string; n: number; type: number; flags: number; addr: number; at: number; size: number; link: number; each: number };
  const secs: S[] = [];
  let broken = false;
  try {
    if (sh) {
      const one = (i: number): S => { r.seek(sh + i * shS); const n = r.u32(), t = r.u32(), f = w(), a = w(), o = w(), z = w(), l = r.u32(); r.u32(); w(); return { name: '', n, type: t, flags: f, addr: a, at: o, size: z, link: l, each: w() }; };
      const zero = one(0);
      if (!shN) shN = zero.size;
      if (shI === 0xffff) shI = zero.link;
      for (let i = 0; i < Math.min(shN, 5000); i++) secs.push(one(i));
      const st = secs[shI];
      if (st) for (const s of secs) s.name = cstrAt(b, st.at + s.n, 300);
    }
  } catch { broken = true; }
  if (broken) p.notes.push(['warn', 'The list of sections is missing or damaged. The file may be cut short.']);
  for (const s of secs) if (s.type) p.sections.push({ name: s.name, at: s.at, size: s.type === 8 ? 0 : s.size, addr: s.addr, mem: s.size, flags: [s.flags & 2 && 'read', s.flags & 1 && 'write', s.flags & 4 && 'run'].filter(Boolean).join(', '), entropy: s.type === 8 ? 0 : entropy(slice(b, s.at, Math.min(s.size, 16e6))), runs: !!(s.flags & 4) });
  let interp = '', exec = '', relro = false, dyn: [number, number] | null = null;
  const loads: [number, number, number][] = [];
  try {
    for (let i = 0; i < Math.min(phN, 500); i++) {
      r.seek(ph + i * phS);
      const t = r.u32();
      let f = wide ? r.u32() : 0;
      const o = w(), a = w();
      w();
      const z = w();
      w();
      if (!wide) f = r.u32();
      if (t === 1) loads.push([a, o, z]);
      if (t === 2) dyn = [o, z];
      if (t === 3) interp = zstr(slice(b, o, Math.min(z, 500)));
      if (t === 0x6474e551) exec = f & 1 ? 'No' : 'Yes';
      if (t === 0x6474e552) relro = true;
      if (!secs.length && t === 1) p.sections.push({ name: `segment ${i + 1}`, at: o, size: z, addr: a, mem: z, flags: [f & 4 && 'read', f & 2 && 'write', f & 1 && 'run'].filter(Boolean).join(', '), entropy: entropy(slice(b, o, Math.min(z, 16e6))), runs: !!(f & 1) });
    }
  } catch { /* cut short */ }
  const off = (a: number) => { for (const [v, o, z] of loads) if (a >= v && a < v + z) return a - v + o; return -1; };
  const tags = new Map<number, number[]>();
  try { if (dyn) { r.seek(dyn[0]); for (let i = 0; i < dyn[1] / (wide ? 16 : 8) && i < 5000; i++) { const t = w(), v = w(); if (!t) break; tags.set(t, [...(tags.get(t) ?? []), v]); } } } catch { /* cut short */ }
  const strs = off(tags.get(5)?.[0] ?? -1);
  const text = (t: number) => (strs < 0 ? [] : (tags.get(t) ?? []).map((v) => cstrAt(b, strs + v, 500)));
  const need = text(1);
  p.libs = need.map((name) => ({ name, names: [] }));

  // Symbols: undefined ones are imports, the rest are exports.
  const vers = secs.find((s) => s.type === 0x6fffffff), vneed = secs.find((s) => s.type === 0x6ffffffe);
  const from = new Map<number, [string, string]>();
  try {
    if (vneed) {
      const st = secs[vneed.link]!.at;
      for (let q = vneed.at, i = 0; i < 500; i++) {
        r.seek(q); r.u16();
        const c = r.u16(), file = cstrAt(b, st + r.u32()), aux = r.u32(), next = r.u32();
        for (let a = q + aux, k = 0; k < c && k < 500; k++) { r.seek(a + 6); const id = r.u16() & 0x7fff, nm = cstrAt(b, st + r.u32()), nx = r.u32(); from.set(id, [file, nm]); if (!nx) break; a += nx; }
        if (!next) break;
        q += next;
      }
    }
  } catch { /* no version details */ }
  const libs = new Map<string, Lib>(p.libs.map((l) => [l.name, l]));
  const table = (s: S | undefined, dynamic: boolean) => {
    if (!s?.each) return;
    const st = secs[s.link];
    if (!st) return;
    for (let i = 1; i < Math.min(s.size / s.each, CAP); i++) {
      r.seek(s.at + i * s.each);
      const n = r.u32();
      let info, sec, val;
      if (wide) { info = r.u8(); r.u8(); sec = r.u16(); val = r.n64(); } else { val = r.u32(); r.u32(); info = r.u8(); r.u8(); sec = r.u16(); }
      const name = cstrAt(b, st.at + n, 1000);
      if (!name || info >> 4 === 0) continue;
      if (!sec) {
        const v = dynamic && vers ? from.get(r.seek(vers.at + i * 2).u16() & 0x7fff) : undefined;
        const lib = v && libs.get(v[0]);
        if (lib) lib.names.push(`${name}  (${v[1]})`); else p.loose.push(name);
      } else if (p.exports.length < CAP) p.exports.push([name, hx(val)]);
    }
  };
  try { const d = secs.find((s) => s.type === 11), all = secs.find((s) => s.type === 2); table(d ?? all, !!d); } catch { p.notes.push(['warn', 'The list of symbols is cut short.']); }
  const by = (n: string) => secs.find((s) => s.name === n);
  const comment = by('.comment'), id = by('.note.gnu.build-id'), go = by('.note.go.buildid'), link = by('.gnu_debuglink');
  const maker = comment ? [...new Set(latin(slice(b, comment.at, Math.min(comment.size, 2000))).split('\0').filter(Boolean))].join('; ') : '';
  p.kind = cpu === 247 ? 'eBPF program' : type === 1 ? 'Object file, not yet linked' : type === 2 ? 'Program' : type === 3 ? (interp || !text(14).length && loads.length && !need.length && entry ? 'Program' : 'Shared library') : type === 4 ? 'Memory dump of a crashed program' : 'ELF file';
  p.facts.push(['Kind', p.kind], ['Processor', `${ELF_CPU[cpu] ?? `number ${cpu}`}${cpu === 243 || cpu === 8 ? (wide ? ', 64-bit' : ', 32-bit') : ''}${r.le ? '' : ', big-endian'}`], ['System', ELF_OS[osabi] ?? ''], ['Signature', 'None. This format has no standard signature'], ['Built with', maker.slice(0, 200)]);
  const flags = (tags.get(30)?.[0] ?? 0) | (tags.get(24) ? 8 : 0), f1 = tags.get(0x6ffffffb)?.[0] ?? 0;
  p.parts.push({ title: 'Header', rows: [['Starts at', entry ? hx(entry) : ''], ['Loaded by', interp], ['Own name', text(14)[0] ?? ''], ['Looks for libraries in', [...text(29), ...text(15)].join(', ')], ['Build number', id ? hexs(slice(b, id.at + 16, id.size - 16)) : ''], ['Go build', go ? 'Yes' : ''], ['Names of functions', type === 1 ? '' : by('.symtab') ? 'Kept' : 'Removed (stripped)'], ['Debug details', by('.debug_info') ? 'Included' : link ? cstrAt(b, link.at) : '']] });
  if (type === 2 || type === 3) p.parts.push({ title: 'Protection', rows: [['Random load address (PIE)', type === 3 ? 'Yes' : 'No'], ['Stack cannot run', exec || 'Not stated'], ['Import table locked (RELRO)', relro ? (flags & 8 || f1 & 1 ? 'Fully' : 'Partly') : 'No'], ['Stack guard', p.loose.concat(p.libs.flatMap((l) => l.names)).some((x) => x.startsWith('__stack_chk_fail')) ? 'Yes' : 'Not seen']] });
  if (latin(b.subarray(0, 2048)).includes('UPX!')) p.notes.push(['warn', 'This program is packed with UPX, so its real code is hidden until it runs.']); else packed(p);
  return p;
}

// ---- Mac

const MACH_CPU: Record<number, string> = { 7: 'x86, 32-bit', 0x1000007: 'x86-64', 12: 'ARM', 0x100000c: 'ARM64', 0x200000c: 'ARM64 (32-bit pointers)', 18: 'PowerPC', 0x1000012: 'PowerPC 64' };
const MACH_KIND: Record<number, string> = { 1: 'Object file, not yet linked', 2: 'Program', 4: 'Memory dump', 5: 'Preloaded program', 6: 'Shared library', 7: 'Dynamic linker', 8: 'Plug-in bundle', 9: 'Library outline', 10: 'Debug details', 11: 'Kernel extension', 12: 'Kernel' };
const PLAT: Record<number, string> = { 1: 'macOS', 2: 'iOS', 3: 'tvOS', 4: 'watchOS', 5: 'bridgeOS', 6: 'Mac Catalyst', 7: 'iOS Simulator', 8: 'tvOS Simulator', 9: 'watchOS Simulator', 10: 'DriverKit', 11: 'visionOS', 12: 'visionOS Simulator' };
const v3 = (n: number) => `${n >>> 16}.${(n >> 8) & 255}${n & 255 ? `.${n & 255}` : ''}`;

export function macho(file: Uint8Array): Prog[] {
  const r = new Reader(file, false), magic = r.u32();
  if (magic !== 0xcafebabe && magic !== 0xcafebabf) return [mach(file)];
  const n = r.u32(), out: Prog[] = [];
  if (!n || n > 40) throw new Error('This Mac program is damaged.');
  for (let i = 0; i < n; i++) {
    const cpu = r.u32(), sub = r.u32() & 0xffffff;
    const at = magic === 0xcafebabf ? r.n64() : r.u32(), size = magic === 0xcafebabf ? r.n64() : r.u32();
    r.skip(magic === 0xcafebabf ? 8 : 4);
    try { out.push(mach(file.subarray(at, at + size))); } catch { const p = blank(arch(cpu, sub), 'Damaged'); p.notes.push(['warn', `The ${arch(cpu, sub)} part of this program is missing or damaged.`]); out.push(p); }
  }
  return out;
}
const arch = (cpu: number, sub: number) => `${MACH_CPU[cpu] ?? `Processor ${hx(cpu)}`}${cpu === 0x100000c && sub === 2 ? 'e' : ''}`;

function mach(b: Uint8Array): Prog {
  const r = new Reader(b), m = r.u32();
  if (m === 0xcefaedfe || m === 0xcffaedfe) r.le = false; else if (m !== 0xfeedface && m !== 0xfeedfacf) throw new Error('This Mac program is damaged.');
  const wide = m === 0xfeedfacf || m === 0xcffaedfe;
  const cpu = r.u32(), sub = r.u32() & 0xffffff, type = r.u32(), n = r.u32();
  r.u32();
  const flags = r.u32();
  if (wide) r.u32();
  const p = blank(arch(cpu, sub), MACH_KIND[type] ?? 'Mac program');
  const dylibs: Lib[] = [], rpath: string[] = [];
  let uuid = '', plat = '', sdk = '', own = '', src = '', entry = '', sign: [number, number] | null = null, sym: number[] | null = null, locked = false;
  for (let i = 0, q = r.p; i < Math.min(n, 5000); i++) {
    const c = r.seek(q).u32() & 0x7fffffff, len = r.u32();
    if (len < 8) throw new Error('This Mac program is damaged.');
    const name = (o: number) => zstr(slice(b, q + o, len - o));
    if (c === 1 || c === 0x19) {
      const seg = zstr(r.bytes(16)), w = () => (c === 0x19 ? r.n64() : r.u32());
      w(); w(); w(); w(); r.u32();
      const prot = r.u32(), k = r.u32();
      r.u32();
      for (let j = 0; j < Math.min(k, 1000); j++) {
        const s = zstr(r.bytes(16)), g = zstr(r.bytes(16)), addr = c === 0x19 ? r.u64() : r.u32(), size = c === 0x19 ? r.n64() : r.u32(), at = r.u32();
        r.skip(12);
        const f = r.u32();
        r.skip(c === 0x19 ? 12 : 8);
        const zero = (f & 255) === 1 || (f & 255) === 0xc;
        p.sections.push({ name: `${g || seg},${s}`, at, size: zero ? 0 : size, addr, mem: size, flags: [prot & 1 && 'read', prot & 2 && 'write', f & 0x80000400 && 'run'].filter(Boolean).join(', '), entropy: zero ? 0 : entropy(slice(b, at, Math.min(size, 16e6))), runs: !!(f & 0x80000400) });
      }
    } else if ([0xc, 0x18, 0x1f, 0x20, 0x23].includes(c)) {
      const o = r.u32();
      r.u32();
      dylibs.push({ name: name(o), names: [], how: `version ${v3(r.u32())}${c === 0x18 ? ', optional' : c === 0x1f ? ', passed on' : ''}` });
    } else if (c === 0xd) own = name(r.u32());
    else if (c === 0x1c) rpath.push(name(r.u32()));
    else if (c === 0x1b) uuid = hexs(r.bytes(16)).toUpperCase().replace(/^(.{8})(.{4})(.{4})(.{4})/, '$1-$2-$3-$4-');
    else if (c === 0x32) { plat = PLAT[r.u32()] ?? 'unknown system'; plat += ` ${v3(r.u32())} or later`; sdk = v3(r.u32()); }
    else if ([0x24, 0x25, 0x2f, 0x30].includes(c) && !plat) { plat = `${{ 0x24: 'macOS', 0x25: 'iOS', 0x2f: 'tvOS', 0x30: 'watchOS' }[c]} ${v3(r.u32())} or later`; sdk = v3(r.u32()); }
    else if (c === 0x28) entry = hx(r.n64());
    else if (c === 0x2a) { const v = r.u64(); src = [v >> 40n, (v >> 30n) & 1023n, (v >> 20n) & 1023n].join('.'); }
    else if (c === 0x1d) sign = [r.u32(), r.u32()];
    else if (c === 2) sym = [r.u32(), r.u32(), r.u32(), r.u32()];
    else if (c === 0x21 || c === 0x2c) { r.skip(8); if (r.u32()) locked = true; }
    q += len;
  }
  p.libs = dylibs;
  if (sym) try {
    const [at, k, st] = sym as [number, number, number];
    for (let i = 0; i < Math.min(k, 400_000); i++) {
      r.seek(at + i * (wide ? 16 : 12));
      const x = r.u32(), t = r.u8();
      r.u8();
      const d = r.u16(), v = wide ? r.u64() : r.u32();
      if (t & 0xe0 || !(t & 1)) continue;
      const nm = cstrAt(b, st + x, 1000);
      if (!nm) continue;
      if ((t & 14) === 0) { const l = dylibs[(d >> 8) - 1]; if (l && flags & 0x80) l.names.push(nm); else p.loose.push(nm); } else if (p.exports.length < CAP) p.exports.push([nm, hx(v)]);
    }
  } catch { p.notes.push(['warn', `The list of symbols in the ${p.label} part is cut short.`]); }

  const rows: [string, string][] = [];
  let state = 'None', rights = '';
  if (sign) try {
    const s = new Reader(b, false), at = sign[0];
    if (s.seek(at).u32() !== 0xfade0cc0) throw 0;
    s.u32();
    const c = s.u32();
    state = 'Present, but only marked by the build tool (ad hoc)';
    for (let i = 0; i < Math.min(c, 50); i++) {
      s.seek(at + 12 + i * 8);
      const slot = s.u32(), o = at + s.u32(), g = s.seek(o).u32(), z = s.u32();
      if (g === 0xfade0c02 && slot === 0) {
        const ver = s.u32(), fl = s.u32();
        s.u32();
        const idAt = s.u32();
        s.skip(12);
        s.u8();
        const ht = s.u8();
        rows.push(['Identifier', cstrAt(b, o + idAt, 500)], ['Hash', { 1: 'SHA-1', 2: 'SHA-256', 3: 'SHA-256, shortened', 4: 'SHA-384' }[ht] ?? ''], ['Hardened runtime', fl & 0x10000 ? 'Yes' : 'No']);
        if (ver >= 0x20200) { const t = s.seek(o + 48).u32(); if (t) rows.push(['Team', cstrAt(b, o + t, 100)]); }
      } else if (g === 0xfade7171) rights = utf8(slice(b, o + 8, z - 8));
      else if (g === 0xfade0b01 && z > 8) { const d = signedData(asn1(b, o + 8, o + z)), w = d.signers[0], cc = d.certs.find((x) => x.serial === w?.serial) ?? d.certs.at(-1); state = `Present, ${cc?.name ?? 'unknown signer'}. Not checked`; rows.push(['Signed by', cc?.name ?? ''], ['Certificate from', w?.issuer ?? ''], ['Signed at', w?.at ? when(+w.at) : '']); }
    }
  } catch { if (state === 'None') state = 'Present, but it cannot be read'; }
  p.facts.push(['Kind', p.kind], ['Processor', p.label], ['Made for', plat], ['Signature', state]);
  p.parts.push({ title: 'Header', rows: [['Built with SDK', sdk], ['Own name', own], ['Starts at', entry], ['Source version', src === '0.0.0' ? '' : src], ['Looks for libraries in', rpath.join(', ')], ['Build number', uuid]] });
  if (rows.length) p.parts.push({ title: 'Signature, not checked here', rows });
  if (type === 2) p.parts.push({ title: 'Protection', rows: [['Random load address (PIE)', flags & 0x200000 ? 'Yes' : 'No'], ['Stack cannot run', flags & 0x20000 ? 'No' : 'Yes'], ['Code encrypted by the App Store', locked ? 'Yes' : 'No']] });
  if (rights) p.text!.push({ title: 'Permissions it asks for (entitlements)', body: rights });
  packed(p);
  return p;
}
