import { cstrAt, hexs, latin, Reader, when } from './data-bin';
import type { Prog } from './data-exe';
import { Made, Raw } from './data-values';

// Headers of programs that run in a virtual machine: WebAssembly, Java, Python, Android and Lua.

const blank = (kind: string): Prog & { tree?: unknown } => ({ label: kind, kind, facts: [], parts: [], sections: [], libs: [], loose: [], exports: [], notes: [], text: [] });
const WT: Record<number, string> = { 0x7f: 'i32', 0x7e: 'i64', 0x7d: 'f32', 0x7c: 'f64', 0x7b: 'v128', 0x70: 'funcref', 0x6f: 'externref' };
const WS = ['custom', 'type', 'import', 'function', 'table', 'memory', 'global', 'export', 'start', 'element', 'code', 'data', 'data count', 'tag'];

export function wasm(b: Uint8Array): Prog {
  const r = new Reader(b).seek(4), p = blank('WebAssembly module'), v = r.u32();
  if (v !== 1) {
    if (v >>> 16 === 1) { p.kind = 'WebAssembly component'; p.facts.push(['Kind', p.kind]); p.notes.push(['info', 'This is a WebAssembly component, a newer container format. Only its sections are listed.']); } else throw new Error('This WebAssembly module has an unknown version.');
  }
  const leb = () => { let n = 0, k = 1; for (let i = 0; i < 10; i++) { const x = r.u8(); n += (x & 127) * k; k *= 128; if (x < 128) return n; } throw new Error('This WebAssembly module is damaged.'); };
  const name = () => r.utf8(leb());
  const lim = () => { const f = leb(), a = leb(); return f & 1 ? `${a} to ${leb()}` : `${a} or more`; };
  const types: string[] = [], funcs: number[] = [], imports = new Map<string, string[]>();
  let nfuncs = 0, mem = '', start = '', code = 0, made = '', named = false;
  const kindOf = (t: number): string => {
    switch (t) {
      case 0: { const i = leb(); nfuncs++; funcs.push(i); return `function ${types[i] ?? ''}`; }
      case 1: r.u8(); return `table, ${lim()} items`;
      case 2: { const l = lim(); mem = l; return `memory, ${l} pages of 64 KB`; }
      case 3: { const x = WT[r.u8()] ?? '?'; return `global ${x}${r.u8() ? ', can change' : ''}`; }
      case 4: r.u8(); return `tag ${types[leb()] ?? ''}`;
    }
    throw new Error('odd');
  };
  while (r.left > 0) {
    const at = r.p, id = r.u8(), size = leb(), from = r.p;
    if (from + size > b.length) { p.notes.push(['warn', 'The module is cut short.']); break; }
    let nm = WS[id] ?? `section ${id}`;
    if (v === 1) try {
      if (id === 0) {
        const s = name();
        nm = `custom "${s}"`;
        if (s === 'name') named = true;
        if (s === 'producers') { const l: string[] = []; for (let i = leb(); i > 0; i--) { name(); for (let k = leb(); k > 0; k--) l.push(`${name()} ${name()}`.trim()); } made = l.join(', '); }
      } else if (id === 1) {
        for (let i = leb(); i > 0; i--) {
          if (r.u8() !== 0x60) throw 0;
          const l = () => Array.from({ length: leb() }, () => WT[r.u8()] ?? '?').join(', ');
          const a = l(), z = l();
          types.push(`(${a}) gives ${z || 'nothing'}`);
        }
      } else if (id === 2) for (let i = leb(); i > 0; i--) { const m = name(), n = name(), k = kindOf(r.u8()); imports.set(m, [...(imports.get(m) ?? []), `${n}: ${k}`]); }
      else if (id === 3) for (let i = leb(); i > 0; i--) funcs.push(leb());
      else if (id === 5) { if (leb()) mem = lim(); } else if (id === 7) for (let i = leb(); i > 0; i--) { const n = name(), k = r.u8(), x = leb(); p.exports.push([n, k === 0 ? `function ${types[funcs[x] ?? -1] ?? x}` : (['', 'table', 'memory', 'global', 'tag'][k] ?? '?')]); }
      else if (id === 8) start = `function ${leb()}`;
      else if (id === 10) code = leb();
    } catch { p.notes.push(['info', `Section "${nm}" uses newer features and is not fully listed.`]); }
    p.sections.push({ name: nm, at, size, addr: 0, mem: size, flags: '', entropy: -1, runs: false });
    r.seek(from + size);
  }
  p.libs = [...imports].map(([n, names]) => ({ name: n || '(no name)', names }));
  if (v === 1) p.facts.push(['Kind', p.kind], ['Functions', String(code)], ['Imported functions', String(nfuncs)], ['Memory', mem ? `${mem} pages of 64 KB` : ''], ['Made with', made]);
  p.parts.push({ title: 'Module', rows: [['Runs at load', start || 'Nothing'], ['Function names kept', named ? 'Yes' : 'No'], ['System access asked for', [...imports.keys()].some((k) => /^wasi/.test(k)) ? 'Yes, through WASI' : '']] });
  return p;
}

export function javaClass(b: Uint8Array): Prog {
  const r = new Reader(b, false).seek(4), p = blank('Java class'), minor = r.u16(), major = r.u16(), n = r.u16();
  const tag: number[] = [0], a: (number | string)[] = [''], c: number[] = [0];
  for (let i = 1; i < n; i++) {
    const t = r.u8();
    tag[i] = t; a[i] = 0; c[i] = 0;
    switch (t) {
      case 1: a[i] = r.utf8(r.u16()); break;
      case 3: a[i] = String(r.i32()); break; case 4: a[i] = String(r.f32()); break;
      case 5: a[i] = String(r.i64()); i++; break; case 6: a[i] = String(r.f64()); i++; break;
      case 7: case 8: case 16: case 19: case 20: a[i] = r.u16(); break;
      case 9: case 10: case 11: case 12: case 17: case 18: a[i] = r.u16(); c[i] = r.u16(); break;
      case 15: r.u8(); a[i] = r.u16(); break;
      default: throw new Error('This Java class is damaged.');
    }
  }
  const s = (i: number) => String(a[i] ?? ''), cls = (i: number) => s(Number(a[i] ?? 0)).replace(/\//g, '.');
  const type = (d: string): string => { let k = 0; while (d[k] === '[') k++; const x = d[k]; const t = x === 'L' ? d.slice(k + 1, -1).replace(/\//g, '.').replace(/^java\.lang\./, '') : ({ B: 'byte', C: 'char', D: 'double', F: 'float', I: 'int', J: 'long', S: 'short', Z: 'boolean', V: 'void' } as Record<string, string>)[x!] ?? d; return t + '[]'.repeat(k); };
  const sig = (d: string) => { const m = /^\((.*)\)(.*)$/.exec(d); return m ? [`(${(m[1]!.match(/\[*(?:L[^;]+;|.)/g) ?? []).map(type).join(', ')})`, type(m[2]!)] : ['', type(d)]; };
  const acc = (f: number, m = false) => [[1, 'public'], [2, 'private'], [4, 'protected'], [8, 'static'], [16, 'final'], [m ? 32 : 0, 'synchronized'], [m ? 256 : 0, 'native'], [1024, 'abstract']].filter(([k]) => f & (k as number)).map(([, w]) => w).join(' ');
  const flags = r.u16(), self = cls(r.u16()), sup = cls(r.u16()), faces = Array.from({ length: r.u16() }, () => cls(r.u16()));
  let source = '';
  const attrs = () => { for (let i = r.u16(); i > 0; i--) { const k = s(r.u16()), len = r.u32(), at = r.p; if (k === 'SourceFile') source = s(r.u16()); r.seek(at + len); } };
  const members = (m: boolean) => Array.from({ length: r.u16() }, () => { const f = r.u16(), nm = s(r.u16()), [args, ret] = sig(s(r.u16())); attrs(); return `${acc(f, m)} ${nm === '<init>' || nm === '<clinit>' ? '' : ret} ${nm === '<init>' ? self.split('.').at(-1) : nm === '<clinit>' ? 'class setup' : nm}${args}`.trim().replace(/ +/g, ' '); });
  const fields = members(false), methods = members(true);
  attrs();
  const uses = new Map<string, string[]>();
  for (let i = 1; i < n; i++) if (tag[i] === 10 || tag[i] === 11 || tag[i] === 9) { const k = cls(Number(a[i])), nt = c[i]!, nm = s(Number(a[nt])), [args] = sig(s(c[nt]!)); if (k !== self) uses.set(k, [...(uses.get(k) ?? []), `${nm}${args}`]); }
  p.libs = [...uses].sort((x, y) => x[0].localeCompare(y[0])).map(([name, names]) => ({ name, names }));
  p.label = self;
  p.exports = [];
  const java = major >= 49 ? `Java ${major - 44}` : `Java 1.${major - 44}`;
  p.facts.push(['Class', self], ['Needs', `${java} or later`], ['Source file', source], ['Fields', String(fields.length)], ['Methods', String(methods.length)]);
  p.parts.push({ title: 'Class', rows: [['Name', self], ['Kind', [acc(flags & ~0x20), flags & 0x200 ? 'interface' : flags & 0x4000 ? 'enum' : flags & 0x8000 ? 'module' : 'class'].join(' ').trim()], ['Extends', sup], ['Implements', faces.join(', ')], ['Format version', `${major}.${minor}`]] });
  if (fields.length) p.text!.push({ title: 'Fields', body: fields.join('\n') });
  if (methods.length) p.text!.push({ title: 'Methods', body: methods.join('\n') });
  if ([...uses.keys()].some((k) => k === 'java.lang.Runtime' || k === 'java.lang.ProcessBuilder')) p.notes.push(['warn', 'This class can start other programs on the computer.']);
  return p;
}

const PY: [number, string][] = [[3390, '3.6 or older'], [3400, '3.7'], [3420, '3.8'], [3430, '3.9'], [3450, '3.10'], [3500, '3.11'], [3550, '3.12'], [3600, '3.13'], [3650, '3.14'], [3700, '3.15']];

/** Python's marshal format, read into an outline. Bytecode is only counted. */
export function pyc(b: Uint8Array): Prog & { tree?: unknown } {
  const r = new Reader(b), p = blank('Python bytecode'), magic = r.u16();
  r.u16();
  let ver = magic >= 3000 && magic < 4000 ? (PY.find(([m]) => magic < m)?.[1] ?? 'newer than 3.15') : magic >= 62000 ? '2.x' : '';
  if (!ver) ver = 'unknown';
  const minor = ver.startsWith('3.') ? parseInt(ver.slice(2), 10) : 0;
  let made = '', from = '';
  if (minor >= 7) {
    const f = r.u32();
    if (f & 1) { made = `Hash ${hexs(r.bytes(8))}`; } else { made = when(r.u32() * 1000); from = `${r.u32().toLocaleString('en')} bytes`; }
  } else { made = when(r.u32() * 1000); if (minor >= 3) from = `${r.u32().toLocaleString('en')} bytes`; }
  p.facts.push(['Python version', ver], ['Source changed', made], ['Source size', from]);
  const refs: unknown[] = [];
  let count = 0;
  const list = (n: number, d: number) => { if (n > r.left) throw 0; return Array.from({ length: n }, () => read(d + 1)); };
  const read = (d: number): unknown => {
    if (d > 200 || ++count > 2_000_000) throw 0;
    const t = r.u8(), ref = t & 128 ? refs.push(null) - 1 : -1, k = String.fromCharCode(t & 127);
    const keep = <T,>(v: T) => { if (ref >= 0) refs[ref] = v; return v; };
    switch (k) {
      case 'N': return null; case 'T': return true; case 'F': return false; case '.': return new Raw('...', 'lit'); case 'S': return new Raw('StopIteration', 'lit'); case '0': return undefined;
      case 'i': return keep(r.i32()); case 'I': return keep(r.i64()); case 'g': return keep(r.f64()); case 'y': return keep(new Raw(`${r.f64()}+${r.f64()}j`)); case 'f': return keep(+r.ascii(r.u8()));
      case 'l': { const n = r.i32(); let v = 0n; for (let i = 0; i < Math.abs(n); i++) v |= BigInt(r.u16()) << BigInt(15 * i); return keep(n < 0 ? -v : v); }
      case 's': return keep(r.bytes(r.u32())); case 'u': case 't': case 'a': case 'A': return keep(r.utf8(r.u32())); case 'z': case 'Z': return keep(r.ascii(r.u8()));
      case ')': { const o: unknown[] = keep([]); o.push(...list(r.u8(), d)); return o; }
      case '(': case '[': { const o: unknown[] = keep([]); o.push(...list(r.u32(), d)); return o; }
      case '<': case '>': { const m = keep(new Made(k === '<' ? 'set' : 'frozenset')); list(r.u32(), d).forEach((x, i) => m.parts.push([`item ${i + 1}`, x])); return m; }
      case '{': { const m = keep(new Map<unknown, unknown>()); for (;;) { const x = read(d + 1); if (x === undefined) return m; m.set(x, read(d + 1)); } }
      case ':': { const m = keep(new Made('slice')); m.parts.push(['start', read(d + 1)], ['stop', read(d + 1)], ['step', read(d + 1)]); return m; }
      case 'r': return refs[r.u32()];
      case 'c': {
        const m = keep(new Made('code'));
        if (minor < 8) throw 0;
        const args = r.u32();
        r.u32();
        const kw = r.u32();
        if (minor < 11) r.u32();
        r.u32(); r.u32();
        const code = read(d + 1) as Uint8Array, consts = read(d + 1), nm = read(d + 1), vars = read(d + 1);
        let locals = vars, name, file, line;
        if (minor < 11) { read(d + 1); read(d + 1); file = read(d + 1); name = read(d + 1); line = r.u32(); read(d + 1); } else { read(d + 1); file = read(d + 1); name = read(d + 1); read(d + 1); line = r.u32(); read(d + 1); read(d + 1); locals = vars; }
        m.name = d ? `function ${String(name)}` : `module ${String(file)}`;
        m.parts.push(['source file', file], ['first line', line], ['arguments', args + kw], ['names used', nm], ['local names', locals], ['constants', consts], ['bytecode', code]);
        return m;
      }
    }
    throw 0;
  };
  try { p.tree = read(0); } catch { p.notes.push(['info', 'The contents could not be fully decoded, so only the header and text are shown.']); }
  return p;
}

export function dex(b: Uint8Array): Prog {
  const r = new Reader(b).seek(4), p = blank('Android bytecode'), ver = r.ascii(3);
  if (r.seek(40).u32() !== 0x12345678) throw new Error('This Android bytecode is damaged.');
  const n = (o: number): [number, number] => [r.seek(o).u32(), r.u32()];
  const [sn, so] = n(56), [tn, to] = n(64), [mn, mo] = n(88), [cn, co] = n(96);
  const str = (i: number) => { if (i >= sn) return ''; let q = r.seek(so + i * 4).u32(); while (b[q]! & 128) q++; return cstrAt(b, q + 1, 4000); };
  const type = (i: number) => (i < tn ? str(r.seek(to + i * 4).u32()).replace(/^L(.*);$/, '$1').replace(/\//g, '.') : '');
  const own = new Set<number>();
  for (let i = 0; i < Math.min(cn, 100_000); i++) { const c = r.seek(co + i * 32).u32(); r.u32(); const s = r.u32(); own.add(c); p.exports.push([type(c), s === 0xffffffff ? '' : `extends ${type(s)}`]); }
  const uses = new Map<number, string[]>();
  for (let i = 0; i < Math.min(mn, 200_000); i++) { const c = r.seek(mo + i * 8).u16(); r.u16(); const nm = r.u32(); if (!own.has(c)) { const l = uses.get(c) ?? []; l.push(str(nm)); uses.set(c, l); } }
  p.libs = [...uses].map(([c, names]) => ({ name: type(c), names: [...new Set(names)] })).sort((x, y) => x.name.localeCompare(y.name));
  p.facts.push(['Format version', ver], ['Classes', cn.toLocaleString('en')], ['Methods', mn.toLocaleString('en')], ['Text items', sn.toLocaleString('en')]);
  if (uses.size && p.libs.some((l) => l.name === 'dalvik.system.DexClassLoader')) p.notes.push(['warn', 'This code can load more code while it runs.']);
  p.parts.push({ title: 'Header', rows: [['SHA-1 of contents', hexs(b.subarray(12, 32))], ['Stated size', `${r.seek(32).u32().toLocaleString('en')} bytes`]] });
  if (r.seek(32).u32() > b.length) p.notes.push(['warn', 'The file is cut short.']);
  return p;
}

export function luac(b: Uint8Array): Prog {
  const p = blank('Lua bytecode'), v = b[4] ?? 0;
  if (latin(b.subarray(1, 3)) === 'LJ') { p.facts.push(['Kind', 'LuaJIT bytecode'], ['Format version', String(b[3])]); return p; }
  p.facts.push(['Lua version', `${v >> 4}.${v & 15}`]);
  const r = new Reader(b);
  let src = '';
  try {
    if (v === 0x51) { r.seek(12); src = r.utf8(r.u32()); } else if (v === 0x52) { /* does not name its source here */ } else if (v === 0x53) { r.seek(34); src = r.utf8(Math.max(0, r.u8() - 1)); } else if (v === 0x54) { r.seek(32); src = r.utf8(Math.max(0, (r.u8() & 127) - 1)); }
  } catch { p.notes.push(['warn', 'The file is cut short.']); }
  src = src.replace(/\0.*$/s, '');
  p.parts.push({ title: 'Header', rows: [['Source', /^[@=]/.test(src) ? src.slice(1) : ''], ['Byte order', v === 0x51 || v === 0x52 ? (b[6] ? 'little-endian' : 'big-endian') : '']] });
  return p;
}
