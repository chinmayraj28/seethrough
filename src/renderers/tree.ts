import type { Ctx, Renderer } from '../frame/contract';
import { MB, size, startsWith } from '../core/bytes';
import { hexs, num } from './lib/data-bin';
import { parseJson, parseLines } from './lib/data-json';
import { bencode, bplist, cbor, msgpack, nbt } from './lib/data-packed';
import { tree } from './lib/data-tree';
import { Lazy, Typed } from './lib/data-values';
import { parsePlist, xmlModel, xmlRoot } from './lib/data-xml';
import { inflate } from './lib/unpack';

const count = (v: unknown): [string, string][] => {
  const x = v instanceof Typed ? v.value : v;
  if (Array.isArray(x)) return [['Items', num(x.length)]];
  if (x instanceof Lazy) return [['Records', num(x.length)]];
  if (x instanceof Map) return [['Top-level keys', num(x.size)]];
  return x && typeof x === 'object' ? [['Top-level keys', num(Object.keys(x).length)]] : [];
};

const render: Renderer = async (ctx) => {
  const { id } = ctx.format;
  const show = (root: unknown, more: Partial<Parameters<typeof tree>[0]> = {}) => {
    ctx.facts(count(root));
    ctx.root.append(tree({ root, signal: ctx.signal, openChild: ctx.openChild, ...more }));
  };

  if (id === 'json' || id === 'ipynb') {
    const { value, loose } = parseJson(await ctx.text(256 * MB));
    if (loose.length) ctx.facts([['Not strict JSON', `It has ${loose.join(', ')}`]]);
    return show(value);
  }
  if (id === 'jsonl') return show(parseLines(await ctx.text(256 * MB)), { depth: 1 });
  if (id === 'yaml') return show(await yaml(ctx));
  if (id === 'toml') {
    const { parse } = await import('smol-toml');
    try { return show(parse(await ctx.text(32 * MB), { integersAsBigInt: true, maxDepth: 500 })); } catch (e) { throw new Error((e as Error).message.split('\n')[0]!.replace(/^Invalid TOML document: /, 'This is not valid TOML: ')); }
  }
  if (id === 'plist') {
    const head = new Uint8Array(await ctx.file.slice(0, 8).arrayBuffer());
    const binary = startsWith(head, 'bplist');
    const v = binary ? bplist(await ctx.bytes(256 * MB)) : parsePlist(await ctx.text(64 * MB));
    ctx.facts([['Form', binary ? 'Binary' : 'XML']]);
    if (v instanceof Map && v.has('$archiver')) ctx.facts([['Made by', String(v.get('$archiver'))]]);
    return show(v, { rootPath: '$' });
  }
  if (id === 'msgpack') {
    const b = await ctx.bytes(256 * MB);
    const order: [string, (b: Uint8Array) => unknown][] = [['MessagePack', msgpack], ['CBOR', cbor]];
    if (ctx.ext === 'cbor' || startsWith(b, [0xd9, 0xd9, 0xf7])) order.reverse();
    let first: unknown;
    for (const [name, f] of order) {
      try { const v = f(b); ctx.facts([['Encoding', name]]); return show(v); } catch (e) { first ??= e; }
    }
    throw first;
  }
  if (id === 'torrent') return torrent(ctx, show);
  if (id === 'nbt') {
    let b = await ctx.bytes(256 * MB);
    if (startsWith(b, [0x1f, 0x8b])) { b = await inflate(b, 'gzip', 512 * MB); ctx.facts([['Compression', `Gzip, ${size(b.length)} unpacked`]]); }
    else if (b[0] === 0x78 && ((b[0] << 8) | b[1]!) % 31 === 0) { b = await inflate(b, 'deflate', 512 * MB); ctx.facts([['Compression', `Zlib, ${size(b.length)} unpacked`]]); }
    const v = nbt(b);
    ctx.facts([['Edition', v.edition], ...(v.name ? [['Name', v.name] as [string, string]] : [])]);
    return show(v.value, { rootLabel: v.name || null });
  }
  // XML and everything built on it
  const root = xmlRoot(await ctx.text(64 * MB));
  ctx.facts([['Root element', root.nodeName], ['Elements', num(root.getElementsByTagName('*').length + 1)], ...(root.namespaceURI ? [['Namespace', root.namespaceURI] as [string, string]] : [])]);
  ctx.root.append(tree({ root, model: xmlModel, rootLabel: root.nodeName, rootPath: `/${root.nodeName}`, signal: ctx.signal }));
};

async function yaml(ctx: Ctx): Promise<unknown> {
  const text = await ctx.text(16 * MB);
  const { parseAllDocuments } = await import('yaml');
  const bomb = 'Its references would expand to an enormous size, which looks deliberate, so reading stopped. The Source tab still works.';
  try {
    const docs = parseAllDocuments(text, { intAsBigInt: true, logLevel: 'error', uniqueKeys: false, prettyErrors: true, merge: true });
    const list = Array.isArray(docs) ? docs : [];
    const bad = list.find((d) => d.errors.length)?.errors[0];
    if (bad && /call stack/i.test(bad.message)) throw new RangeError();
    if (bad) throw new Error(`This is not valid YAML. ${bad.message.split('\n')[0]!.replace(/:$/, '')}.`);
    const out = list.map((d) => d.toJS({ mapAsMap: true, maxAliasCount: 200 }) as unknown);
    if (list.length > 1) ctx.facts([['Documents', list.length]]);
    const tags = [...new Set(list.flatMap((d) => d.warnings.map((w) => /Unresolved tag: (\S+)/.exec(w.message)?.[1] ?? '')).filter(Boolean))];
    if (tags.length) ctx.facts([['Custom tags', tags.slice(0, 12).join(', ')]]);
    return out.length === 1 ? out[0] : out;
  } catch (e) {
    if (e instanceof RangeError) throw new Error('The data is nested too deeply to show as a tree. The Source tab still works.');
    if (e instanceof ReferenceError && /alias/i.test(e.message)) { ctx.finding('warn', 'This file repeats itself through references in a way that would fill memory if a program expanded it.'); throw new Error(bomb); }
    throw e;
  }
}

async function torrent(ctx: Ctx, show: (v: unknown) => void) {
  const { value, info } = bencode(await ctx.bytes(64 * MB));
  if (!(value instanceof Map)) throw new Error('This is not a torrent. It should begin with a dictionary.');
  const i = value.get('info');
  const text = (v: unknown) => (typeof v === 'string' ? v : '');
  if (i instanceof Map && info) {
    const files = i.get('files');
    const path = (f: unknown) => (f instanceof Map && Array.isArray(f.get('path')) ? (f.get('path') as unknown[]).map(text).join('/') : '');
    const len = (f: unknown) => (f instanceof Map ? Number(f.get('length') ?? 0) : 0);
    const list = Array.isArray(files) ? files : null;
    const total = list ? list.reduce((n: number, f) => n + len(f), 0) : Number(i.get('length') ?? 0);
    const hash = async (alg: string) => (crypto.subtle ? hexs(new Uint8Array(await crypto.subtle.digest(alg, info.slice()))) : '');
    const trackers = [...new Set([text(value.get('announce')), ...((value.get('announce-list') as unknown[] | undefined) ?? []).flat(2).map(text)])].filter(Boolean);
    const seeds = value.get('url-list');
    const names = list?.filter((f) => !(f instanceof Map && String(f.get('attr') ?? '').includes('p'))).map((f) => `${path(f)} (${size(len(f))})`);
    ctx.facts([
      ['Name', text(i.get('name'))], ['Download size', size(total)],
      ['Files', names ? `${num(names.length)}\n${names.slice(0, 12).join('\n')}${names.length > 12 ? '\nand more' : ''}` : i.has('file tree') ? 'See the file tree' : '1'],
      ['Piece size', size(Number(i.get('piece length') ?? 0))],
      ['Trackers', trackers.slice(0, 12).join('\n')],
      ['Web seeds', Array.isArray(seeds) ? seeds.map(text).slice(0, 8).join('\n') : text(seeds)],
      ['Info-hash', i.get('meta version') === 2 && !i.has('pieces') ? '' : await hash('SHA-1')],
      ['Info-hash v2', i.get('meta version') === 2 ? await hash('SHA-256') : ''],
      ['Created', typeof value.get('creation date') === 'number' ? new Date((value.get('creation date') as number) * 1000).toISOString().slice(0, 10) : ''],
      ['Made with', text(value.get('created by'))], ['Comment', text(value.get('comment'))],
      ['Private', i.get('private') === 1 ? 'Yes, only the listed trackers may be used' : ''],
    ]);
    const risky = list?.map(path).concat(text(i.get('name'))).filter((p) => /\.(exe|scr|msi|bat|cmd|vbs|js|lnk|ps1)$/i.test(p)) ?? [];
    if (risky.length) ctx.finding('warn', `The download includes a program: ${risky[0]}.`);
  } else ctx.finding('warn', 'This torrent has no info section, so nothing can be downloaded with it.');
  show(value);
}

export default render;
