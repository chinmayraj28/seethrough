import { latin, Reader, utf8 } from './data-bin';
import { Made, Raw } from './data-values';

export interface Op { at: number; name: string; arg: string }
/** `hidden` is set when the file works the name out as it loads, so it cannot be read here. */
export interface Import { name: string; at: number; called: boolean; risky: boolean; hidden?: boolean }
export interface Pickle { roots: unknown[]; imports: Import[]; ops: Op[]; protocol: number; count: number }

class Global { constructor(readonly name: string) {} }
class Mark {}
const MARK = new Mark();

const NAMES: Record<number, string> = {
  0x28: 'MARK', 0x2e: 'STOP', 0x30: 'POP', 0x31: 'POP_MARK', 0x32: 'DUP', 0x46: 'FLOAT', 0x49: 'INT', 0x4a: 'BININT', 0x4b: 'BININT1', 0x4c: 'LONG', 0x4d: 'BININT2', 0x4e: 'NONE', 0x50: 'PERSID', 0x51: 'BINPERSID', 0x52: 'REDUCE', 0x53: 'STRING', 0x54: 'BINSTRING', 0x55: 'SHORT_BINSTRING', 0x56: 'UNICODE', 0x58: 'BINUNICODE', 0x61: 'APPEND', 0x62: 'BUILD', 0x63: 'GLOBAL', 0x64: 'DICT', 0x7d: 'EMPTY_DICT', 0x65: 'APPENDS', 0x67: 'GET', 0x68: 'BINGET', 0x69: 'INST', 0x6a: 'LONG_BINGET', 0x6c: 'LIST', 0x5d: 'EMPTY_LIST', 0x6f: 'OBJ', 0x70: 'PUT', 0x71: 'BINPUT', 0x72: 'LONG_BINPUT', 0x73: 'SETITEM', 0x74: 'TUPLE', 0x29: 'EMPTY_TUPLE', 0x75: 'SETITEMS', 0x47: 'BINFLOAT',
  0x80: 'PROTO', 0x81: 'NEWOBJ', 0x82: 'EXT1', 0x83: 'EXT2', 0x84: 'EXT4', 0x85: 'TUPLE1', 0x86: 'TUPLE2', 0x87: 'TUPLE3', 0x88: 'NEWTRUE', 0x89: 'NEWFALSE', 0x8a: 'LONG1', 0x8b: 'LONG4', 0x42: 'BINBYTES', 0x43: 'SHORT_BINBYTES', 0x8c: 'SHORT_BINUNICODE', 0x8d: 'BINUNICODE8', 0x8e: 'BINBYTES8', 0x8f: 'EMPTY_SET', 0x90: 'ADDITEMS', 0x91: 'FROZENSET', 0x92: 'NEWOBJ_EX', 0x93: 'STACK_GLOBAL', 0x94: 'MEMOIZE', 0x95: 'FRAME', 0x96: 'BYTEARRAY8', 0x97: 'NEXT_BUFFER', 0x98: 'READONLY_BUFFER',
};
const MAX = 5_000_000;
const KEEP = 200_000;

const long = (b: Uint8Array): number | bigint | Raw => {
  if (!b.length) return 0;
  if (b.length > 512) return new Raw(`whole number of ${b.length} bytes`);
  let n = 0n;
  for (let i = b.length - 1; i >= 0; i--) n = (n << 8n) | BigInt(b[i]!);
  n = BigInt.asIntN(b.length * 8, n);
  return n >= -9007199254740991n && n <= 9007199254740991n ? Number(n) : n;
};

/**
 * Follows a pickle's instructions on paper. Where Python would import or call
 * something, this writes down its name. Nothing from the file is ever run.
 */
export function readPickle(b: Uint8Array): Pickle {
  const r = new Reader(b);
  const ops: Op[] = [], roots: unknown[] = [], imports = new Map<string, Import>();
  let protocol = 0, count = 0;
  let stack: unknown[] = [];
  let memo = new Map<number, unknown>();
  const bad = () => new Error(`This pickle is damaged near byte ${r.p}.`);
  const pop = (): unknown => { if (!stack.length) throw bad(); return stack.pop(); };
  const toMark = (): unknown[] => { const i = stack.lastIndexOf(MARK); if (i < 0) throw bad(); const x = stack.splice(i); x.shift(); return x; };
  const line = () => { const e = b.indexOf(10, r.p); if (e < 0 || e - r.p > 1 << 20) throw bad(); const s = utf8(b.subarray(r.p, e)); r.p = e + 1; return s.replace(/\r$/, ''); };
  const len8 = () => { const n = r.n64(); if (n > r.left) throw bad(); return n; };
  const global = (mod: string, name: string, at: number) => {
    const full = `${mod}.${name}`;
    if (!imports.has(full)) imports.set(full, { name: full, at, called: false, risky: dangerous(mod, name) });
    return new Global(full);
  };
  /** A name that cannot be known without running the file. It is treated as the worst case. */
  const secret = (name: string, at: number) => {
    if (!imports.has(name)) imports.set(name, { name, at, called: false, risky: true, hidden: true });
    return new Global(name);
  };
  const show = (v: unknown): unknown => (v instanceof Global ? new Made(v.name) : v);
  const call = (f: unknown, args: unknown, more: [string, unknown][] = []) => {
    if (f instanceof Global) { const i = imports.get(f.name); if (i) i.called = true; }
    const name = f instanceof Global ? f.name : f instanceof Made ? `result of ${f.name}` : 'unknown';
    const list = Array.isArray(args) ? args : [args];
    return new Made(`${name}(${list.length ? '…' : ''})`, [...list.map((a, i): [string, unknown] => [`argument ${i + 1}`, show(a)]), ...more]);
  };
  const add = (to: unknown, list: unknown[]) => {
    if (Array.isArray(to)) for (const x of list) to.push(show(x));
    else if (to instanceof Made) for (const x of list) { if (to.parts.length > KEEP) break; to.parts.push([`item ${to.parts.filter((p) => p[0].startsWith('item')).length + 1}`, show(x)]); }
    else throw bad();
  };
  const set = (to: unknown, list: unknown[]) => {
    if (list.length % 2) throw bad();
    for (let i = 0; i < list.length; i += 2) {
      if (to instanceof Map) to.set(show(list[i]), show(list[i + 1]));
      else if (to instanceof Made) to.parts.push([typeof list[i] === 'string' ? (list[i] as string) : `key ${to.parts.length}`, show(list[i + 1])]);
      else throw bad();
    }
  };

  while (r.left > 0) {
    const at = r.p, op = r.u8(), name = NAMES[op];
    if (!name) { if (roots.length && !stack.length) break; throw new Error(count ? `This pickle is damaged near byte ${at}.` : 'This is not a Python pickle.'); }
    if (++count > MAX) throw new Error('This pickle has more than five million steps, so reading stopped.');
    let arg = '';
    const push = (v: unknown, text?: string) => { stack.push(v); arg = text ?? (typeof v === 'string' ? JSON.stringify(v.slice(0, 200)) : v instanceof Uint8Array ? `${v.length} bytes` : v instanceof Global ? v.name : v instanceof Raw ? v.text : typeof v === 'object' ? '' : String(v)); };
    const recall = (k: number) => { if (!memo.has(k)) throw bad(); stack.push(memo.get(k)); arg = String(k); };
    const store = (k: number) => { if (!stack.length) throw bad(); memo.set(k, stack.at(-1)); arg = String(k); };
    switch (name) {
      case 'PROTO': protocol = r.u8(); arg = String(protocol); break;
      case 'FRAME': arg = String(r.u64()); break;
      case 'MARK': stack.push(MARK); break;
      case 'STOP': roots.push(show(pop())); stack = []; memo = new Map(); break;
      case 'POP': pop(); break;
      case 'POP_MARK': toMark(); break;
      case 'DUP': if (!stack.length) throw bad(); stack.push(stack.at(-1)); break;
      case 'NONE': push(null); break;
      case 'NEWTRUE': push(true); break;
      case 'NEWFALSE': push(false); break;
      case 'INT': { const s = line(); push(s === '01' ? true : s === '00' ? false : Number.isSafeInteger(+s) ? +s : new Raw(s)); break; }
      case 'LONG': { const s = line().replace(/L$/, ''); push(Number.isSafeInteger(+s) ? +s : new Raw(s.slice(0, 2000))); break; }
      case 'BININT': push(r.i32()); break;
      case 'BININT1': push(r.u8()); break;
      case 'BININT2': push(r.u16()); break;
      case 'LONG1': push(long(r.bytes(r.u8()))); break;
      case 'LONG4': push(long(r.bytes(r.u32()))); break;
      case 'FLOAT': push(Number(line())); break;
      case 'BINFLOAT': r.le = false; push(r.f64()); r.le = true; break;
      case 'STRING': push(line().replace(/^(['"])([\s\S]*)\1$/, '$2')); break;
      case 'UNICODE': push(line().replace(/\\u([\da-f]{4})/gi, (_, x: string) => String.fromCharCode(parseInt(x, 16)))); break;
      case 'BINSTRING': case 'SHORT_BINSTRING': { const x = r.bytes(op === 0x55 ? r.u8() : r.u32()); push(x.every((v) => (v >= 32 && v < 127) || v === 9 || v === 10 || v === 13) ? latin(x) : x); break; }
      case 'BINUNICODE': push(r.utf8(r.u32())); break;
      case 'SHORT_BINUNICODE': push(r.utf8(r.u8())); break;
      case 'BINUNICODE8': push(r.utf8(len8())); break;
      case 'BINBYTES': push(r.bytes(r.u32())); break;
      case 'SHORT_BINBYTES': push(r.bytes(r.u8())); break;
      case 'BINBYTES8': case 'BYTEARRAY8': push(r.bytes(len8())); break;
      case 'NEXT_BUFFER': push(new Raw('data kept outside this file', 'dim')); break;
      case 'READONLY_BUFFER': break;
      case 'EMPTY_LIST': push([]); break;
      case 'EMPTY_TUPLE': push([]); break;
      case 'EMPTY_DICT': push(new Map()); break;
      case 'EMPTY_SET': push(new Made('set')); break;
      case 'LIST': case 'TUPLE': push(toMark().map(show)); break;
      case 'TUPLE1': case 'TUPLE2': case 'TUPLE3': { const n = op - 0x84; if (stack.length < n) throw bad(); push(stack.splice(-n).map((x) => (x instanceof Global ? x : show(x)))); break; }
      case 'DICT': { const x = toMark(), m = new Map(); set(m, x); push(m); break; }
      case 'FROZENSET': { const m = new Made('frozenset'); add(m, toMark()); push(m); break; }
      case 'APPEND': { const x = pop(); add(stack.at(-1), [x]); break; }
      case 'APPENDS': case 'ADDITEMS': { const x = toMark(); add(stack.at(-1), x); break; }
      case 'SETITEM': { const v = pop(), k = pop(); set(stack.at(-1), [k, v]); break; }
      case 'SETITEMS': { const x = toMark(); set(stack.at(-1), x); break; }
      case 'GET': recall(+line()); break;
      case 'BINGET': recall(r.u8()); break;
      case 'LONG_BINGET': recall(r.u32()); break;
      case 'PUT': store(+line()); break;
      case 'BINPUT': store(r.u8()); break;
      case 'LONG_BINPUT': store(r.u32()); break;
      case 'MEMOIZE': store(memo.size); break;
      case 'GLOBAL': { const m = line(); push(global(m, line(), at)); break; }
      case 'STACK_GLOBAL': { const n = pop(), m = pop(); push(typeof m === 'string' && typeof n === 'string' ? global(m, n, at) : secret('a name worked out while loading', at)); break; }
      case 'INST': { const m = line(), g = global(m, line(), at); push(call(g, toMark())); arg = g.name; break; }
      case 'OBJ': { const x = toMark(); push(call(x[0], x.slice(1))); break; }
      case 'REDUCE': case 'NEWOBJ': { const a = pop(), f = pop(); push(call(f, a)); break; }
      case 'NEWOBJ_EX': { const k = pop(), a = pop(), f = pop(); push(call(f, a, [['named arguments', show(k)]])); break; }
      case 'BUILD': { const s = pop(), o = stack.at(-1); if (o instanceof Made) o.parts.push(['state', show(s)]); break; }
      case 'PERSID': push(new Made('stored elsewhere', [['id', line()]])); break;
      case 'BINPERSID': push(new Made('stored elsewhere', [['id', show(pop())]])); break;
      case 'EXT1': push(secret(`registered extension ${r.u8()}`, at)); break;
      case 'EXT2': push(secret(`registered extension ${r.u16()}`, at)); break;
      case 'EXT4': push(secret(`registered extension ${r.i32()}`, at)); break;
    }
    if (ops.length < KEEP) ops.push({ at, name, arg });
  }
  if (!roots.length) throw new Error('This pickle stops before its end. It is incomplete or damaged.');
  return { roots, imports: [...imports.values()], ops, protocol, count };
}

const RISKY = /^(os|posix|nt|subprocess|sys|shutil|socket|pty|ctypes|runpy|importlib|webbrowser|commands|multiprocessing|asyncio|code|codeop|bdb|pdb|timeit|cProfile|profile|trace|pip|requests|urllib|urllib2|http|ftplib|smtplib|telnetlib|platform|signal|tempfile|pathlib|builtins|__builtin__|__main__|marshal|types|pydoc|idlelib|torch\.hub|numpy\.testing\._private\.utils|operator|functools)(\.|$)/;
const FINE = /^(builtins|__builtin__)\.(set|frozenset|list|dict|tuple|int|float|bool|str|bytes|bytearray|complex|object|range|slice|print|Exception|\w+Error)$|^(functools\.partial|types\.SimpleNamespace|pathlib\.(Pure)?(Posix|Windows)?Path|operator\.itemgetter|platform\.\w+)$/;

const CALLS = /^(eval|exec|execfile|compile|system|popen|__import__|load_module|loads?|open|getattr|setattr)$/;

/**
 * Whether loading this name could run commands, reach the network or load more
 * code. A dotted name walks from one object to the next ("os.system" inside any
 * module that imported os), so every step of it is judged and not only the first.
 */
export function dangerous(mod: string, name: string): boolean {
  const full = `${mod}.${name}`;
  if (FINE.test(full)) return false;
  const steps = name.split('.');
  if (CALLS.test(steps.at(-1)!)) return true;
  if (steps.length > 1 && steps.some((x, i) => /^__\w+__$/.test(x) || RISKY.test(steps.slice(i).join('.')))) return true;
  // A plain class from the program that wrote the file.
  if (mod === '__main__') return /^__\w+__$/.test(name) || RISKY.test(name);
  return RISKY.test(full);
}
