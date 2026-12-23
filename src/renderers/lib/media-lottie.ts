import { Plain } from './media-plain';

export interface Asset { id?: string; p?: string; u?: string; e?: number; layers?: LottieLayer[] }
export interface LottieLayer { ty?: number; refId?: string }
export interface Lottie { v?: string; nm?: string; w?: number; h?: number; ip?: number; op?: number; fr?: number; layers?: LottieLayer[]; assets?: Asset[]; fonts?: { list?: Record<string, unknown>[] } }

const DATA = /^data:image\/(png|jpe?g|gif|webp|svg\+xml|bmp|avif);/i;

/**
 * Makes an animation safe to hand to the player: expressions are removed, files on
 * other sites are blanked, and compositions that multiply without end are refused.
 */
export function defuse(a: Lottie): { expressions: number; remote: string[]; missing: number; fonts: string[]; layers: number } {
  if (!a || typeof a !== 'object' || !Array.isArray(a.layers)) throw new Plain('This file does not hold a Lottie animation.');
  const fine = (v: unknown, lo: number, hi: number): v is number => typeof v === 'number' && Number.isFinite(v) && v > lo && v <= hi;
  if (!fine(a.w, 0, 30000) || !fine(a.h, 0, 30000) || !fine(a.fr, 0, 1000) || typeof a.op !== 'number' || typeof a.ip !== 'number' || !fine(a.op - a.ip, 0, 1e6)) throw new Plain('The size or length of this animation makes no sense. The file is damaged.');
  if (!Array.isArray(a.assets)) a.assets = [];
  a.v = typeof a.v === 'string' && /^\d+\.\d+\.\d+/.test(a.v) ? a.v : '5.5.0';
  const remote = new Set<string>();
  let expressions = 0, missing = 0;
  const site = (s: unknown) => { const m = /^\s*(?:https?:)?\/\/([^/\s]+)/i.exec(String(s ?? '')); if (m) remote.add(m[1]!.toLowerCase()); return !!m; };
  for (const x of a.assets) {
    if (!x || typeof x !== 'object' || x.p === undefined) continue;
    if (typeof x.p === 'string' && DATA.test(x.p)) { x.u = ''; x.e = 1; continue; }
    if (!site(x.u) && !site(x.p) && !String(x.p).startsWith('data:')) missing++;
    x.p = 'data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw=='; x.u = ''; x.e = 1;
  }
  const fonts: string[] = [];
  if (a.fonts && typeof a.fonts === 'object') {
    const list = Array.isArray(a.fonts.list) ? a.fonts.list : [];
    for (const f of list) { site(f.fPath); f.fPath = ''; f.origin = 0; f.fOrigin = ''; if (typeof f.fFamily === 'string') { f.fFamily = f.fFamily.replace(/[^\w\s-]/g, ''); fonts.push(f.fFamily as string); } }
    a.fonts.list = list;
  }
  // Walk without recursion, so a deeply nested file cannot overflow the stack.
  const todo: unknown[] = [a.layers, ...a.assets.map((x) => x?.layers)];
  for (let n = 0; todo.length; n++) {
    if (n > 5_000_000) throw new Plain('This animation is too large to play here.');
    const o = todo.pop();
    if (!o || typeof o !== 'object') continue;
    const r = o as Record<string, unknown>;
    if (typeof r.x === 'string' && !Array.isArray(o)) { expressions++; delete r.x; }
    for (const v of Array.isArray(o) ? o : Object.values(r)) if (v && typeof v === 'object') todo.push(v);
  }
  const comps = new Map(a.assets.filter((x) => Array.isArray(x?.layers)).map((x) => [x.id, x.layers!]));
  const known = new Map<string | undefined, number>(), open = new Set<string | undefined>();
  const count = (list: LottieLayer[]): number => {
    let n = 0;
    for (const l of list) {
      n++;
      if (!l || !l.refId || !comps.has(l.refId)) continue;
      if (open.has(l.refId)) throw new Plain('A composition in this animation contains itself, so it can never finish.');
      if (!known.has(l.refId)) { open.add(l.refId); known.set(l.refId, count(comps.get(l.refId)!)); open.delete(l.refId); }
      n += known.get(l.refId)!;
    }
    if (n > 20_000) throw new Plain('This animation has more layers than can be played here.');
    return n;
  };
  return { expressions, remote: [...remote], missing, fonts: [...new Set(fonts)], layers: count(a.layers) };
}
