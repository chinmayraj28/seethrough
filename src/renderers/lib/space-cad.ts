// Runs the OpenCascade reader in a worker made from its own bytes, so that a slow
// or broken file never freezes the page and can always be stopped.

export interface CadMesh { name: string; color: [number, number, number] | null; position: Float32Array; normal: Float32Array | null; index: Uint32Array; faces: Uint32Array; faceColors: { first: number; last: number; color: [number, number, number] }[] }
export interface CadNode { name: string; meshes: number[]; children: CadNode[] }
export interface CadResult { root: CadNode; meshes: CadMesh[] }

const WORK = `
;onmessage = async (e) => {
  const { wasm, data, kind, params } = e.data;
  try {
    const occt = await occtimportjs({ wasmBinary: wasm, print() {}, printErr() {} });
    const read = { step: occt.ReadStepFile, iges: occt.ReadIgesFile, brep: occt.ReadBrepFile }[kind];
    const r = read(data, params);
    if (!r || !r.success) return postMessage({ ok: false });
    const move = [];
    const keep = (a) => { move.push(a.buffer); return a; };
    const meshes = r.meshes.map((m) => {
      const faces = m.brep_faces || [];
      const f = new Uint32Array(faces.length * 2);
      const colours = [];
      faces.forEach((x, i) => { f[i * 2] = x.first; f[i * 2 + 1] = x.last; if (x.color) colours.push({ first: x.first, last: x.last, color: Array.from(x.color) }); });
      return {
        name: String(m.name || ''), color: m.color ? Array.from(m.color) : null,
        position: keep(Float32Array.from(m.attributes.position.array)),
        normal: m.attributes.normal ? keep(Float32Array.from(m.attributes.normal.array)) : null,
        index: keep(Uint32Array.from(m.index.array)), faces: keep(f), faceColors: colours,
      };
    });
    postMessage({ ok: true, root: r.root, meshes }, move);
  } catch (x) { postMessage({ ok: false }); }
};`;

/**
 * The library glues JavaScript to wasm by writing functions as text and compiling them,
 * which the page's security policy forbids. These two do the same with ordinary functions.
 */
const PLAIN: [from: string, to: string][] = [
  ['let[args,invokerFnBody]=createJsInvoker(argTypes,isClassMethodFunc,returns,isAsync);args.push(invokerFnBody);var invokerFn=newFunc(Function,args)(...closureArgs);', `
var invokerFn = function () {
  var stack = needsDestructorStack ? [] : null;
  var wired = [cppTargetFunc];
  if (isClassMethodFunc) wired.push(argTypes[1].toWireType(stack, this));
  for (var i = 2; i < argCount; ++i) wired.push(argTypes[i].toWireType(stack, arguments[i - 2]));
  var rv = cppInvokerFunc(...wired);
  if (stack) runDestructors(stack);
  else for (var i = isClassMethodFunc ? 1 : 2; i < argCount; ++i) { var end = argTypes[i].destructorFunction; if (end !== null) end(wired[isClassMethodFunc ? i : i - 1]); }
  if (returns) return argTypes[0].fromWireType(rv);
};`],
  ['var invokerFunction=newFunc(Function,params)(...args);', `
var invokerFunction = function (obj, func, destructorsRef, at) {
  var list = kind === 0 ? [obj] : [];
  for (var i = 0; i < argCount; ++i) { list.push(types[i].readValueFromPointer(at)); at += types[i].argPackAdvance; }
  var rv = kind === 1 ? new func(...list) : func.call(...list);
  if (!retType.isVoid) return emval_returnValue(retType, destructorsRef, rv);
};`],
];
export function withoutEval(js: string): string {
  for (const [from, to] of PLAIN) {
    if (!js.includes(from)) throw new Error('The CAD reader could not start, because its library has changed.');
    js = js.replace(from, () => to);
  }
  return js;
}

export async function readCad(data: Uint8Array, kind: 'step' | 'iges' | 'brep', signal: AbortSignal): Promise<CadResult | null> {
  const [js, wasm] = await Promise.all([import('occt-import-js/dist/occt-import-js.js?bytes'), import('occt-import-js/dist/occt-import-js.wasm?bytes')]);
  if (signal.aborted) return null;
  const url = URL.createObjectURL(new Blob([withoutEval(new TextDecoder().decode(js.default)), WORK], { type: 'text/javascript' }));
  const worker = new Worker(url);
  let timer = 0;
  try {
    return await new Promise<CadResult | null>((yes, no) => {
      signal.addEventListener('abort', () => yes(null));
      timer = window.setTimeout(() => no(new Error('Working out this shape took more than five minutes, so it was stopped.')), 300_000);
      worker.onerror = (e) => { e.preventDefault(); no(new Error('The CAD reader could not run in this browser.')); };
      worker.onmessage = (e: MessageEvent<{ ok: boolean } & CadResult>) => {
        if (e.data.ok) yes(e.data);
        else no(new Error('The shapes in this file are damaged or incomplete, so they cannot be drawn.'));
      };
      const fine = data.length < 6_000_000;
      worker.postMessage({ wasm: wasm.default, data, kind, params: { linearUnit: 'millimeter', linearDeflectionType: 'bounding_box_ratio', linearDeflection: fine ? 0.0006 : 0.001, angularDeflection: fine ? 0.25 : 0.5 } });
    });
  } finally {
    clearTimeout(timer);
    worker.terminate();
    URL.revokeObjectURL(url);
  }
}

/** The outline of every face of a solid: edges used by one triangle only within that face. */
export function faceEdges(m: Pick<CadMesh, 'position' | 'index' | 'faces'>): Float32Array {
  const out: number[] = [];
  const n = m.position.length / 3;
  for (let f = 0; f < m.faces.length; f += 2) {
    const seen = new Map<number, [number, number] | null>();
    const last = Math.min(m.faces[f + 1]!, m.index.length / 3 - 1);
    for (let t = m.faces[f]!; t <= last; t++) for (let k = 0; k < 3; k++) {
      const a = m.index[t * 3 + k]!, b = m.index[t * 3 + ((k + 1) % 3)]!;
      const key = a < b ? a * n + b : b * n + a;
      seen.set(key, seen.has(key) ? null : [a, b]);
    }
    for (const e of seen.values()) if (e) for (const i of e) out.push(m.position[i * 3]!, m.position[i * 3 + 1]!, m.position[i * 3 + 2]!);
  }
  return new Float32Array(out);
}

/** STEP writes text outside ASCII as \X2\....\X0\ and \X\hh. */
export function stepText(s: string): string {
  return s.replace(/\\X2\\([0-9A-Fa-f]*)\\X0\\/g, (_, h: string) => (h.match(/.{4}/g) ?? []).map((x) => String.fromCharCode(parseInt(x, 16))).join(''))
    .replace(/\\X\\([0-9A-Fa-f]{2})/g, (_, h: string) => String.fromCharCode(parseInt(h, 16))).replace(/''/g, "'").trim();
}

export function stepFacts(text: string): [string, string][] {
  const head = text.slice(0, 20_000).split(/ENDSEC\s*;/)[0]!;
  const out: [string, string][] = [];
  const add = (k: string, v: string | undefined) => { const t = stepText(v ?? ''); if (t && !/^(unknown|unspecified|none|\$|author|organi[sz]ation)$/i.test(t)) out.push([k, t]); };
  const str = "'((?:[^']|'')*)'";
  const gap = '\\s*(?:/\\*[^*]*\\*/)?\\s*';
  const m = new RegExp(`FILE_NAME\\s*\\(${gap}${str}${gap},${gap}${str}${gap},${gap}\\(([^)]*)\\)${gap},${gap}\\(([^)]*)\\)${gap},${gap}${str}${gap},${gap}${str}`).exec(head);
  if (m) {
    const all = (x: string) => [...x.matchAll(/'((?:[^']|'')*)'/g)].map((q) => q[1]!).filter((q) => q.trim()).join(', ');
    add('Name in file', m[1]);
    add('Created', m[2]!.replace('T', ' '));
    add('Author', all(m[3]!));
    add('Organisation', all(m[4]!));
    add('Made with', m[6] || m[5]);
  }
  add('Schema', new RegExp(`FILE_SCHEMA\\s*\\(\\s*\\(\\s*${str}`).exec(head)?.[1]?.split('{')[0]);
  return out;
}

/** The global section of an IGES file: values with commas between them, text as 5Hhello. */
export function igesFacts(text: string): [string, string][] {
  const g = text.slice(0, 40_000).split(/\r?\n/).filter((l) => l[72] === 'G').map((l) => l.slice(0, 72)).join('');
  const vals: string[] = [];
  let comma = ',', end = ';';
  for (let i = 0; i < g.length && vals.length < 26;) {
    const m = /^\s*(\d{1,4})H/.exec(g.slice(i, i + 12));
    let v: string;
    if (m) { const at = i + m[0].length; v = g.slice(at, at + +m[1]!); i = at + +m[1]!; while (i < g.length && g[i] !== comma && g[i] !== end) i++; }
    else { let j = i; while (j < g.length && g[j] !== comma && g[j] !== end) j++; v = g.slice(i, j); i = j; }
    if (vals.length === 0 && m && v) comma = v;
    if (vals.length === 1 && m && v) end = v;
    vals.push(v.trim());
    if (g[i] === end) break;
    i++;
  }
  const out: [string, string][] = [];
  const add = (k: string, v: string | undefined) => { if (v && !/^(unknown|none)$/i.test(v)) out.push([k, v]); };
  add('Name in file', vals[3]?.split(/[\\/]/).pop());
  add('Made with', vals[4]);
  add('Author', vals[20]);
  add('Organisation', vals[21]);
  const d = /^(\d{2}|\d{4})(\d{2})(\d{2})\.(\d{2})(\d{2})/.exec(vals[17] ?? '');
  if (d) add('Created', `${d[1]!.length === 2 ? (+d[1]! > 70 ? '19' : '20') + d[1] : d[1]}-${d[2]}-${d[3]} ${d[4]}:${d[5]}`);
  return out;
}
