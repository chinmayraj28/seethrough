import { ascii, startsWith } from '../../core/bytes';
import { Plain } from './media-plain';
import { be16, be32, latin } from './media-read';

export interface Axis { tag: string; name: string; min: number; def: number; max: number }
export interface Face {
  kind: string;
  /** A complete font the browser can load. For a collection this is one member, rebuilt. */
  data: Uint8Array;
  names: Map<number, string>;
  glyphs: number;
  /** Code points the font has a character for, in order. */
  chars: Uint32Array;
  axes: Axis[];
  instances: { name: string; at: number[] }[];
  features: { tag: string; name: string }[];
  embed: string;
  weight: number;
  italic: boolean;
  unitsPerEm: number;
  outlines: string;
  colour: string;
  created?: Date;
  monospace: boolean;
}

type Tables = Map<string, Uint8Array>;
const MAX = 256 * 1024 * 1024;

const TAGS2 = 'cmap head hhea hmtx maxp name OS/2 post cvt  fpgm glyf loca prep CFF  VORG EBDT EBLC gasp hdmx kern LTSH PCLT VDMX vhea vmtx BASE GDEF GPOS GSUB EBSC JSTF MATH CBDT CBLC COLR CPAL SVG  sbix acnt avar bdat bloc bsln cvar fdsc feat fmtx fvar gvar hsty just lcar mort morx opbd prop trak Zapf Silf Glat Gloc Feat Sill'.match(/.{4} ?/g)!.map((s) => s.slice(0, 4));

function sfnt(b: Uint8Array, at: number): Tables {
  const n = be16(b, at + 4), out: Tables = new Map();
  if (!n || n > 512 || at + 12 + n * 16 > b.length) throw new Plain('This font is cut off or damaged.');
  for (let i = 0; i < n; i++) {
    const p = at + 12 + i * 16, off = be32(b, p + 8), len = be32(b, p + 12);
    if (off + len <= b.length) out.set(ascii(b, p, p + 4), b.subarray(off, off + len));
  }
  return out;
}

/** Writes one member of a collection out as a font of its own. */
export function rebuild(flavour: number, t: Tables): Uint8Array {
  const tags = [...t.keys()].sort(), n = tags.length, head = 12 + n * 16;
  const out = new Uint8Array(tags.reduce((s, k) => s + ((t.get(k)!.length + 3) & ~3), head)), v = new DataView(out.buffer);
  const pow = Math.floor(Math.log2(n)), range = 16 * 2 ** pow;
  v.setUint32(0, flavour); v.setUint16(4, n); v.setUint16(6, range); v.setUint16(8, pow); v.setUint16(10, n * 16 - range);
  let at = head;
  tags.forEach((k, i) => {
    const d = t.get(k)!, p = 12 + i * 16;
    for (let c = 0; c < 4; c++) out[p + c] = k.charCodeAt(c);
    out.set(d, at);
    let sum = 0;
    for (let q = at; q < at + d.length; q += 4) sum = (sum + v.getUint32(q)) >>> 0;
    v.setUint32(p + 4, sum); v.setUint32(p + 8, at); v.setUint32(p + 12, d.length);
    at += (d.length + 3) & ~3;
  });
  return out;
}

async function woff1(b: Uint8Array): Promise<Tables> {
  const { unzlibSync } = await import('fflate');
  const n = be16(b, 12), out: Tables = new Map();
  if (44 + n * 20 > b.length || n > 512) throw new Plain('This font is cut off or damaged.');
  for (let i = 0; i < n; i++) {
    const p = 44 + i * 20, tag = ascii(b, p, p + 4), off = be32(b, p + 4), packed = be32(b, p + 8), full = be32(b, p + 12), d = b.subarray(off, off + packed);
    if (off + packed > b.length) throw new Plain('This font is cut off or damaged.');
    if (/^(glyf|loca|CFF |gvar)$/.test(tag)) { out.set(tag, new Uint8Array(0)); continue; } // outlines are left to the browser
    if (full <= MAX) out.set(tag, packed === full ? d : unzlibSync(d, { out: new Uint8Array(full) }));
  }
  return out;
}

async function woff2(b: Uint8Array): Promise<Tables> {
  const { decompressBrotli } = await import('hyparquet-compressors');
  let p = 48;
  const base = () => { let v = 0; for (let i = 0; i < 5; i++) { const x = b[p++] ?? 0; v = v * 128 + (x & 127); if (!(x & 128)) break; } return v; };
  const n = be16(b, 12), packed = be32(b, 20), rows: { tag: string; len: number; plain: boolean }[] = [];
  if (n > 2048) throw new Plain('This font is cut off or damaged.');
  for (let i = 0; i < n; i++) {
    const f = b[p++]!, k = f & 63, ver = f >> 6;
    let tag = TAGS2[k] ?? '';
    if (k === 63) { tag = ascii(b, p, p + 4); p += 4; }
    const full = base(), bent = tag === 'glyf' || tag === 'loca' ? ver !== 3 : ver !== 0;
    rows.push({ tag, len: bent ? base() : full, plain: !bent });
  }
  if (ascii(b, 4, 8) === 'ttcf') { // the shared table list is enough to read the first member
    p += 4;
    const fonts = b[p]! < 253 ? b[p++]! : 0;
    for (let i = 0; i < fonts; i++) { const m = b[p++]!; p += 4; for (let j = 0; j < m; j++) p += b[p]! < 253 ? 1 : b[p] === 253 ? 3 : 2; }
  }
  const total = rows.reduce((s, r) => s + r.len, 0);
  if (total > MAX || p + packed > b.length + 3) throw new Plain('This font is cut off or damaged.');
  let d: Uint8Array;
  try { d = decompressBrotli(b.slice(p, p + packed), total); } catch { throw new Plain('This font is cut off or damaged.'); }
  const out: Tables = new Map();
  let at = 0;
  for (const r of rows) { if (!out.has(r.tag)) out.set(r.tag, r.plain ? d.subarray(at, at + r.len) : new Uint8Array(0)); at += r.len; }
  return out;
}

function names(t: Uint8Array): Map<number, string> {
  const out = new Map<number, string>(), rank = new Map<number, number>(), n = be16(t, 2), store = be16(t, 4);
  for (let i = 0; i < Math.min(n, 5000); i++) {
    const p = 6 + i * 12, plat = be16(t, p), enc = be16(t, p + 2), lang = be16(t, p + 4), id = be16(t, p + 6), len = be16(t, p + 8), at = store + be16(t, p + 10);
    if (at + len > t.length || !len) continue;
    const score = plat === 3 ? (lang === 0x409 ? 4 : (lang & 0x3ff) === 9 ? 3 : 1) : plat === 0 ? 2 : lang === 0 ? 2 : 0;
    if ((rank.get(id) ?? -1) >= score) continue;
    const raw = t.subarray(at, at + len);
    const s = plat === 1 ? (enc === 0 ? new TextDecoder('macintosh').decode(raw) : latin(raw)) : new TextDecoder('utf-16be').decode(raw);
    if (s.trim()) { out.set(id, s.replace(/\0/g, '').trim().slice(0, 20_000)); rank.set(id, score); }
  }
  return out;
}

export function charmap(t: Uint8Array): Uint32Array {
  let best = -1, at = 0;
  for (let i = 0, n = be16(t, 2); i < Math.min(n, 64); i++) {
    const p = 4 + i * 8, plat = be16(t, p), enc = be16(t, p + 2), off = be32(t, p + 4), f = be16(t, off);
    const score = f === 12 || f === 13 ? 5 : f === 4 && (plat === 0 || (plat === 3 && enc === 1)) ? 4 : f === 4 ? 3 : f === 6 ? 2 : f === 0 ? 1 : -1;
    if (score > best) { best = score; at = off; }
  }
  const out: number[] = [];
  if (best < 0) return new Uint32Array();
  const f = be16(t, at);
  if (f === 12 || f === 13) {
    for (let i = 0, n = Math.min(be32(t, at + 12), 200_000); i < n && out.length < 0x110000; i++) { const p = at + 16 + i * 12, a = be32(t, p), z = Math.min(be32(t, p + 4), 0x10ffff), g = be32(t, p + 8); for (let c = a; c <= z; c++) if (f === 13 ? g : g + c - a) out.push(c); }
  } else if (f === 4) {
    const n = be16(t, at + 6) >> 1, ends = at + 14, starts = ends + n * 2 + 2, deltas = starts + n * 2, offs = deltas + n * 2;
    for (let i = 0; i < n; i++) {
      const a = be16(t, starts + i * 2), z = be16(t, ends + i * 2), d = be16(t, deltas + i * 2), o = be16(t, offs + i * 2);
      for (let c = a; c <= z && c < 0xffff && out.length < 70_000; c++) { let g: number; if (!o) g = (c + d) & 0xffff; else { g = be16(t, offs + i * 2 + o + (c - a) * 2); if (g) g = (g + d) & 0xffff; } if (g) out.push(c); }
    }
  } else if (f === 6) { const a = be16(t, at + 6), n = be16(t, at + 8); for (let i = 0; i < n; i++) if (be16(t, at + 10 + i * 2)) out.push(a + i); }
  else for (let i = 0; i < 256; i++) if (t[at + 6 + i]) out.push(i);
  return Uint32Array.from(new Set(out)).sort();
}

const FEATURES: Record<string, string> = {
  aalt: 'All alternates', afrc: 'Alternative fractions', c2sc: 'Small capitals from capitals', calt: 'Contextual alternates', case: 'Case-sensitive forms', ccmp: 'Glyph composition', clig: 'Contextual ligatures', cpsp: 'Capital spacing', cswh: 'Contextual swashes', dlig: 'Discretionary ligatures', dnom: 'Denominators', frac: 'Fractions', hist: 'Historical forms', hlig: 'Historical ligatures', kern: 'Kerning', liga: 'Standard ligatures', lnum: 'Lining figures', locl: 'Local forms', mark: 'Mark positioning', mkmk: 'Mark to mark positioning', nalt: 'Annotation forms', numr: 'Numerators', onum: 'Old-style figures', ordn: 'Ordinals', ornm: 'Ornaments', pcap: 'Petite capitals', pnum: 'Proportional figures', rlig: 'Required ligatures', salt: 'Stylistic alternates', sinf: 'Scientific inferiors', smcp: 'Small capitals', subs: 'Subscript', sups: 'Superscript', swsh: 'Swashes', titl: 'Titling forms', tnum: 'Tabular figures', unic: 'Unicase', vert: 'Vertical forms', zero: 'Slashed zero', init: 'Initial forms', medi: 'Medial forms', fina: 'Final forms', isol: 'Isolated forms', palt: 'Proportional widths', hwid: 'Half widths', fwid: 'Full widths', jp78: 'JIS78 forms', trad: 'Traditional forms', smpl: 'Simplified forms', ruby: 'Ruby forms', vkna: 'Vertical kana', hkna: 'Horizontal kana', curs: 'Cursive positioning', dist: 'Distances', rvrn: 'Required variation alternates',
};

function features(gsub: Uint8Array | undefined, gpos: Uint8Array | undefined, nm: Map<number, string>): Face['features'] {
  const out = new Map<string, string>();
  for (const t of [gsub, gpos]) {
    if (!t || t.length < 10) continue;
    const at = be16(t, 6);
    for (let i = 0, n = be16(t, at); i < Math.min(n, 5000); i++) {
      const p = at + 2 + i * 6, tag = ascii(t, p, p + 4);
      if (!/^[\x20-\x7e]{4}$/.test(tag) || (out.has(tag) && out.get(tag))) continue;
      let name = FEATURES[tag] ?? '';
      const f = at + be16(t, p + 4), par = be16(t, f);
      if (/^ss\d\d$/.test(tag)) name = (par && nm.get(be16(t, f + par + 2))) || `Stylistic set ${+tag.slice(2)}`;
      if (/^cv\d\d$/.test(tag)) name = (par && nm.get(be16(t, f + par + 2))) || `Character variant ${+tag.slice(2)}`;
      out.set(tag, name);
    }
  }
  return [...out].map(([tag, name]) => ({ tag, name })).sort((a, z) => (a.tag < z.tag ? -1 : 1));
}

const AXES: Record<string, string> = { wght: 'Weight', wdth: 'Width', slnt: 'Slant', ital: 'Italic', opsz: 'Optical size', GRAD: 'Grade' };

function face(kind: string, data: Uint8Array, t: Tables): Face {
  const e = new Uint8Array(0), get = (k: string) => t.get(k) ?? e, head = get('head'), os2 = get('OS/2'), nm = names(get('name')), fvar = get('fvar'), post = get('post');
  const fixed = (p: number) => (be32(fvar, p) | 0) / 65536, axes: Axis[] = [], instances: Face['instances'] = [];
  if (fvar.length > 16) {
    const at = be16(fvar, 4), n = Math.min(64, be16(fvar, 8)), size = be16(fvar, 10), m = Math.min(1000, be16(fvar, 12)), isz = be16(fvar, 14);
    for (let i = 0; i < n; i++) { const p = at + i * size, tag = ascii(fvar, p, p + 4); if (/^[\x20-\x7e]{4}$/.test(tag)) axes.push({ tag, min: fixed(p + 4), def: fixed(p + 8), max: fixed(p + 12), name: nm.get(be16(fvar, p + 18)) ?? AXES[tag] ?? tag }); }
    for (let i = 0; i < m; i++) { const p = at + n * size + i * isz; if (p + isz <= fvar.length) instances.push({ name: nm.get(be16(fvar, p)) ?? `Style ${i + 1}`, at: axes.map((_, k) => fixed(p + 4 + k * 4)) }); }
  }
  const fs = be16(os2, 8), glyphs = be16(get('maxp'), 4);
  const embed = os2.length < 10 ? '' : (fs & 2 ? 'Not allowed' : fs & 4 ? 'Only for viewing and printing' : fs & 8 ? 'Allowed in documents that can be edited' : 'Allowed, with no limits') + (fs & 0x100 ? ', without subsetting' : '') + (fs & 0x200 ? ', bitmaps only' : '');
  const secs = be32(head, 20) * 2 ** 32 + be32(head, 24), made = new Date((secs - 2082844800) * 1000);
  if (!glyphs && !t.has('cmap')) throw new Plain('This font is cut off or damaged.');
  return {
    kind, data, names: nm, glyphs, chars: charmap(get('cmap')), axes, instances, embed, unitsPerEm: be16(head, 18), weight: be16(os2, 4) || 400, italic: !!(be16(head, 44) & 2), monospace: post.length > 16 && be32(post, 12) !== 0,
    features: features(t.get('GSUB'), t.get('GPOS'), nm),
    outlines: t.has('CFF2') || t.has('CFF ') ? 'PostScript curves' : t.has('glyf') ? 'TrueType curves' : t.has('CBDT') || t.has('sbix') || t.has('EBDT') ? 'Bitmaps' : '',
    colour: t.has('COLR') ? 'Layered colours' : t.has('SVG ') ? 'SVG drawings' : t.has('sbix') || t.has('CBDT') ? 'Colour bitmaps' : '',
    created: secs > 2082844800 && +made < Date.now() + 864e5 ? made : undefined,
  };
}

export async function readFonts(b: Uint8Array): Promise<Face[]> {
  const damaged = 'This font is cut off or damaged.';
  try {
    if (startsWith(b, 'wOFF')) return [face('WOFF', b, await woff1(b))];
    if (startsWith(b, 'wOF2')) return [face('WOFF2', b, await woff2(b))];
    if (startsWith(b, 'ttcf')) {
      const n = Math.min(256, be32(b, 8)), out: Face[] = [];
      for (let i = 0; i < n; i++) { const at = be32(b, 12 + i * 4); const t = sfnt(b, at); out.push(face('Font collection', rebuild(be32(b, at), t), t)); }
      if (out.length) return out;
      throw new Plain(damaged);
    }
    const v = be32(b, 0);
    if (v !== 0x10000 && v !== 0x4f54544f && v !== 0x74727565 && v !== 0x74797031) throw new Plain('This is not a readable font file.');
    return [face(v === 0x4f54544f ? 'OpenType' : 'TrueType', b, sfnt(b, 0))];
  } catch (e) { throw e instanceof Plain ? e : new Plain(damaged); }
}

/** Looks up character names, including the ones Unicode works out by rule. */
export function namer(table: string): (c: number) => string {
  const m = new Map<number, string>();
  let at = 0;
  for (const s of table.split('\n')) if (s[0] === '@') at = parseInt(s.slice(1), 16); else m.set(at++, s);
  const L = 'G GG N D DD R M B BB S SS  J JJ C K T P H'.split(' '), V = 'A AE YA YAE EO E YEO YE O WA WAE OE YO U WEO WE WI YU EU YI I'.split(' '), T = ' G GG GS N NJ NH D L LG LM LB LS LT LP LH M B BS S SS NG J C K T P H'.split(' ');
  return (c) => {
    if (c >= 0xac00 && c <= 0xd7a3) { const s = c - 0xac00; return `HANGUL SYLLABLE ${L[Math.floor(s / 588)]}${V[Math.floor((s % 588) / 28)]}${T[s % 28]}`; }
    if ((c >= 0x3400 && c <= 0x4dbf) || (c >= 0x4e00 && c <= 0x9fff) || (c >= 0x20000 && c <= 0x323af)) return `CJK UNIFIED IDEOGRAPH-${c.toString(16).toUpperCase()}`;
    if ((c >= 0xe000 && c <= 0xf8ff) || c >= 0xf0000) return 'PRIVATE USE';
    return m.get(c) ?? '';
  };
}
