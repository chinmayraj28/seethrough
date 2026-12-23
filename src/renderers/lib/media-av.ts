import { ascii, startsWith } from '../../core/bytes';
import { be16, be32, latin, le16, le32, utf8 } from './media-read';

export interface Track { type: 'Video' | 'Audio' | 'Subtitles' | 'Other'; codec: string; id: string; detail: string; language: string; name: string; fps?: number; rate?: number; channels?: number; bits?: number; width?: number; height?: number }
export interface Film {
  container: string;
  tracks: Track[];
  seconds: number;
  created?: Date;
  tags: [string, string][];
  where?: [number, number];
  cover?: { type: string; data: Uint8Array };
  locked?: boolean;
  /** Account name or email left in by a shop. */
  buyer?: string;
  chapters?: number;
  attachments?: { name: string; type: string; at: number; size: number }[];
  /** The index is missing, so nothing can play. */
  cut?: boolean;
  /** The index is there, but some of the sound and picture it lists is past the end of the file. */
  short?: boolean;
}

const CODEC: Record<string, string> = {
  avc1: 'H.264', avc3: 'H.264', hvc1: 'H.265 (HEVC)', hev1: 'H.265 (HEVC)', dvh1: 'Dolby Vision', dvhe: 'Dolby Vision', av01: 'AV1', vp09: 'VP9', vp08: 'VP8', mp4v: 'MPEG-4 Part 2', s263: 'H.263', h263: 'H.263', jpeg: 'Motion JPEG', mjpa: 'Motion JPEG', 'png ': 'PNG frames', 'rle ': 'QuickTime Animation', SVQ3: 'Sorenson 3', cvid: 'Cinepak',
  apcn: 'ProRes 422', apch: 'ProRes 422 HQ', apcs: 'ProRes 422 LT', apco: 'ProRes 422 Proxy', ap4h: 'ProRes 4444', ap4x: 'ProRes 4444 XQ', aprn: 'ProRes RAW', AVdn: 'DNxHD', vvc1: 'H.266 (VVC)',
  mp4a: 'AAC', alac: 'Apple Lossless', 'ac-3': 'Dolby Digital', 'ec-3': 'Dolby Digital Plus', Opus: 'Opus', fLaC: 'FLAC', samr: 'AMR', sawb: 'AMR wideband', sowt: 'PCM', twos: 'PCM', lpcm: 'PCM', in24: 'PCM', fl32: 'PCM', ipcm: 'PCM', 'raw ': 'PCM', '.mp3': 'MP3', ulaw: 'µ-law', alaw: 'A-law', 'ima4': 'IMA ADPCM', dtsc: 'DTS', dtsh: 'DTS-HD', 'ac-4': 'Dolby AC-4',
  tx3g: 'Timed text', text: 'Text', wvtt: 'WebVTT', stpp: 'TTML', c608: 'Closed captions', c708: 'Closed captions', mp4s: 'Picture subtitles', tmcd: 'Timecode', mebx: 'Timed metadata', gpmd: 'GoPro sensor data', rtp: 'Streaming hints', encv: 'Encrypted video', enca: 'Encrypted audio', camm: 'Camera motion data',
};
const lang = (v: number) => { const s = String.fromCharCode(((v >> 10) & 31) + 96, ((v >> 5) & 31) + 96, (v & 31) + 96); return /^[a-z]{3}$/.test(s) && s !== 'und' ? s : ''; };
const era = (n: number) => { const d = new Date((n - 2082844800) * 1000); return n > 2082844800 && +d < Date.now() + 864e5 * 366 ? d : undefined; };
const u64 = (b: Uint8Array, p: number) => be32(b, p) * 2 ** 32 + be32(b, p + 4);
export const iso6709 = (s: string): [number, number] | undefined => { const m = /^([+-]\d{2}(?:\.\d+)?)([+-]\d{3}(?:\.\d+)?)/.exec(s.trim()); return m ? [+m[1]!, +m[2]!] : undefined; };

/** Child boxes of an MP4 box, with sizes checked against their parent. */
export function boxes(b: Uint8Array, from = 0, to = b.length): { id: string; at: number; end: number }[] {
  const out: { id: string; at: number; end: number }[] = [];
  for (let p = from; p + 8 <= to && out.length < 20_000;) {
    let n = be32(b, p), head = 8;
    if (n === 1) { n = u64(b, p + 8); head = 16; }
    if (n === 0) n = to - p;
    if (n < head || p + n > to) break;
    out.push({ id: ascii(b, p + 4, p + 8), at: p + head, end: p + n });
    p += n;
  }
  return out;
}

const ITEM: Record<string, string> = {
  '\xa9nam': 'Title', '\xa9ART': 'Artist', aART: 'Album artist', '\xa9alb': 'Album', '\xa9gen': 'Genre', '\xa9day': 'Year', '\xa9wrt': 'Composer', '\xa9too': 'Encoded with', '\xa9cmt': 'Comment', cprt: 'Copyright', desc: 'Description', ldes: 'Long description', '\xa9lyr': 'Lyrics', '\xa9grp': 'Grouping', tvsh: 'Show', purd: 'Bought on', '\xa9nrt': 'Narrator',
  '\xa9mak': 'Camera maker', '\xa9mod': 'Camera', '\xa9swr': 'Made with', '\xa9inf': 'Information', '\xa9cpy': 'Copyright', '\xa9aut': 'Author', '\xa9des': 'Description',
  'com.apple.quicktime.make': 'Camera maker', 'com.apple.quicktime.model': 'Camera', 'com.apple.quicktime.software': 'Made with', 'com.apple.quicktime.creationdate': 'Recorded', 'com.apple.quicktime.title': 'Title', 'com.apple.quicktime.author': 'Author', 'com.apple.quicktime.comment': 'Comment', 'com.apple.quicktime.description': 'Description', 'com.android.version': 'Android version', 'com.android.manufacturer': 'Camera maker', 'com.android.model': 'Camera',
};

function metadata(b: Uint8Array, at: number, end: number, f: Film) {
  // QuickTime leaves out the four version bytes that MP4 has.
  const kids = boxes(b, be32(b, at + 4) === 0x68646c72 ? at : at + 4, end);
  const keys: string[] = [''];
  const k = kids.find((x) => x.id === 'keys');
  if (k) for (const x of boxes(b, k.at + 8, k.end)) keys.push(utf8(b.subarray(x.at, x.end)));
  const list = kids.find((x) => x.id === 'ilst');
  if (!list) return;
  for (const it of boxes(b, list.at, list.end)) {
    const sub = boxes(b, it.at, it.end), d = sub.find((x) => x.id === 'data');
    if (!d || d.at + 8 > d.end) continue;
    const type = be32(b, d.at) & 0xffffff, v = b.subarray(d.at + 8, d.end);
    let key = it.id;
    if (k) key = keys[be32(b, it.at - 4)] ?? key;
    if (key === '----') { const n = sub.find((x) => x.id === 'name'); key = n ? latin(b.subarray(n.at + 4, n.end)) : ''; if (/^(iTunSMPB|iTunNORM|Encoding Params|iTunes_CDDB)/.test(key)) continue; }
    if (key === 'covr') { if (!f.cover && v.length > 64) f.cover = { type: v[0] === 0x89 ? 'image/png' : 'image/jpeg', data: v.slice() }; continue; }
    if (key === 'trkn' || key === 'disk') { const n = be16(v, 2), of = be16(v, 4); if (n) f.tags.push([key === 'trkn' ? 'Track' : 'Disc', of ? `${n} of ${of}` : String(n)]); continue; }
    if (key === 'tmpo') { if (be16(v, 0)) f.tags.push(['Beats per minute', String(be16(v, 0))]); continue; }
    if (key === 'gnre') { const g = GENRES[be16(v, 0) - 1]; if (g) f.tags.push(['Genre', g]); continue; }
    if (type !== 1 && type !== 0) continue;
    const s = utf8(v).replace(/\0+$/, '').trim();
    if (!s) continue;
    if (key === 'apID' || key === 'ownr') f.buyer = s;
    else if (key.endsWith('location.ISO6709')) f.where = iso6709(s);
    else if (ITEM[key]) f.tags.push([ITEM[key], s.slice(0, 4000)]);
    else if (it.id === '----' && key && !/^[A-Z0-9_ ]*(MusicBrainz|Acoust)/i.test(key)) f.tags.push([key.slice(0, 60), s.slice(0, 600)]);
  }
}

/** Reads the index of an MP4, MOV, M4A or 3GP file. */
export async function readMp4(file: Blob): Promise<Film> {
  const f: Film = { container: 'MP4', tracks: [], seconds: 0, tags: [] };
  const get = async (a: number, n: number) => new Uint8Array(await file.slice(a, a + n).arrayBuffer());
  let moov: Uint8Array | null = null;
  for (let p = 0, i = 0; p + 8 <= file.size && i < 5000; i++) {
    const hd = await get(p, 16);
    let n = be32(hd, 0), head = 8;
    const id = ascii(hd, 4, 8);
    if (n === 1) { n = u64(hd, 8); head = 16; }
    if (n === 0) n = file.size - p;
    if (n < head || !/^[\x20-\x7e\xa9]{4}$/.test(id)) break;
    if (id === 'ftyp') { const brand = ascii(await get(p + 8, 4), 0, 4); f.container = brand === 'qt  ' ? 'QuickTime movie' : /^3g/.test(brand) ? '3GP' : /^M4[AB]/.test(brand) ? 'MPEG-4 audio' : 'MP4'; }
    if (id === 'moov') { if (n > 256 * 1024 * 1024 || p + n > file.size) break; moov = await get(p + head, n - head); if (f.short) break; }
    if (p + n > file.size) f.short = true;
    p += n;
  }
  if (!moov) { f.cut = true; return f; }
  const b = moov;
  for (const x of boxes(b)) {
    if (x.id === 'mvhd') { const v = b[x.at]; const scale = be32(b, x.at + (v ? 20 : 12)); f.created = era(v ? u64(b, x.at + 4) : be32(b, x.at + 4)); const d = v ? u64(b, x.at + 24) : be32(b, x.at + 16); if (scale && d < 2 ** 52 && d !== 0xffffffff) f.seconds = d / scale; }
    if (x.id === 'trak' && f.tracks.length < 200) f.tracks.push(trak(b, x.at, x.end));
    if (x.id === 'meta') metadata(b, x.at, x.end, f);
    if (x.id === 'pssh') f.locked = true;
    if (x.id === 'udta') for (const u of boxes(b, x.at, x.end)) {
      if (u.id === 'meta') metadata(b, u.at, u.end, f);
      else if (u.id === 'chpl') f.chapters = b[u.at + 8];
      else if (u.id.charCodeAt(0) === 0xa9) { const s = utf8(b.subarray(u.at + 4, Math.min(u.end, u.at + 4 + be16(b, u.at)))).replace(/\0/g, '').trim(); if (u.id === '\xa9xyz') f.where ??= iso6709(s); else if (ITEM[u.id] && s) f.tags.push([ITEM[u.id]!, s]); }
      else if (u.id === 'loci') { const z = b.indexOf(0, u.at + 6), p = z + 2; if (z > 0 && p + 8 <= u.end) { const fix = (q: number) => (be32(b, q) | 0) / 65536; const lon = fix(p), lat = fix(p + 4); if (lat || lon) f.where ??= [lat, lon]; } }
    }
  }
  if (f.tracks.some((t) => t.id === 'encv' || t.id === 'enca')) f.locked = true;
  return f;
}

function trak(b: Uint8Array, at: number, end: number): Track {
  const t: Track = { type: 'Other', codec: '', id: '', detail: '', language: '', name: '' };
  const turn = { deg: 0 };
  let seconds = 0;
  for (const x of boxes(b, at, end)) {
    if (x.id === 'tkhd') { const m = x.at + (b[x.at] ? 52 : 40); const a = be32(b, m) | 0, c = be32(b, m + 4) | 0; turn.deg = (Math.round((Math.atan2(c, a) * 180) / Math.PI) + 360) % 360; }
    if (x.id !== 'mdia') continue;
    for (const m of boxes(b, x.at, x.end)) {
      if (m.id === 'mdhd') { const v = b[m.at]; const scale = be32(b, m.at + (v ? 20 : 12)); seconds = scale ? (v ? u64(b, m.at + 24) : be32(b, m.at + 16)) / scale : 0; t.language = lang(be16(b, m.at + (v ? 32 : 20))); }
      if (m.id === 'hdlr') { const k = ascii(b, m.at + 8, m.at + 12); t.type = k === 'vide' ? 'Video' : k === 'soun' ? 'Audio' : ['text', 'sbtl', 'subt', 'clcp'].includes(k) ? 'Subtitles' : 'Other'; }
      if (m.id !== 'minf') continue;
      const stbl = boxes(b, m.at, m.end).find((q) => q.id === 'stbl');
      if (!stbl) continue;
      for (const s of boxes(b, stbl.at, stbl.end)) {
        if (s.id === 'stsz' && t.type === 'Video' && seconds > 0) { const n = be32(b, s.at + 8); if (n > 1) t.fps = n / seconds; }
        if (s.id !== 'stsd') continue;
        const e = boxes(b, s.at + 8, s.end)[0];
        if (!e) continue;
        t.id = e.id;
        t.codec = CODEC[e.id] ?? (/^dv/.test(e.id) ? 'DV' : e.id.trim());
        if (t.type === 'Video') {
          t.width = be16(b, e.at + 24); t.height = be16(b, e.at + 26);
          const c = boxes(b, e.at + 78, e.end), avc = c.find((q) => q.id === 'avcC'), hvc = c.find((q) => q.id === 'hvcC'), col = c.find((q) => q.id === 'colr');
          const extra = [];
          if (avc) extra.push({ 66: 'Baseline', 77: 'Main', 88: 'Extended', 100: 'High', 110: 'High 10', 122: 'High 4:2:2', 244: 'High 4:4:4' }[b[avc.at + 1]!] ?? '');
          if (hvc && (b[hvc.at + 1]! & 31) === 2) extra.push('10-bit');
          if (col && /^ncl/.test(ascii(b, col.at, col.at + 4)) && [16, 18].includes(be16(b, col.at + 6))) extra.push('HDR');
          if (turn.deg) extra.push(`turned ${turn.deg}°`);
          t.detail = extra.filter(Boolean).join(', ');
        } else if (t.type === 'Audio') {
          const ver = be16(b, e.at + 8);
          t.channels = be16(b, e.at + 16); t.bits = be16(b, e.at + 18); t.rate = be32(b, e.at + 24) >>> 16;
          const kids = boxes(b, e.at + (ver === 1 ? 44 : ver === 2 ? 64 : 28), e.end);
          if (ver === 2) { t.rate = new DataView(b.buffer, b.byteOffset + e.at + 32, 8).getFloat64(0); t.channels = be32(b, e.at + 40); }
          const own = kids.find((q) => q.id === 'esds') ?? kids.filter((q) => q.id === 'wave').flatMap((q) => boxes(b, q.at, q.end)).find((q) => q.id === 'esds');
          if (own) for (let q = own.at + 4; q < own.end - 6; q++) if (b[q] === 4) { let z = q + 1; while (b[z]! & 0x80) z++; const oti = b[z + 1]; if (oti === 0x6b || oti === 0x69) t.codec = 'MP3'; else if (oti === 0xa5) t.codec = 'Dolby Digital'; else if (oti === 0xa9) t.codec = 'DTS'; break; }
          const al = kids.find((q) => q.id === 'alac');
          if (al) { t.bits = b[al.at + 9]; t.channels = b[al.at + 13]; t.rate = be32(b, al.at + 24); }
        }
      }
    }
  }
  return t;
}

const MKV: Record<string, string> = {
  'V_MPEG4/ISO/AVC': 'H.264', 'V_MPEGH/ISO/HEVC': 'H.265 (HEVC)', V_VP8: 'VP8', V_VP9: 'VP9', V_AV1: 'AV1', V_MPEG2: 'MPEG-2', V_MPEG1: 'MPEG-1', 'V_MPEG4/ISO/ASP': 'MPEG-4 Part 2', V_THEORA: 'Theora', V_PRORES: 'ProRes', V_FFV1: 'FFV1', V_MJPEG: 'Motion JPEG', 'V_MS/VFW/FOURCC': 'Windows codec',
  A_OPUS: 'Opus', A_VORBIS: 'Vorbis', A_FLAC: 'FLAC', 'A_MPEG/L3': 'MP3', 'A_MPEG/L2': 'MP2', A_AC3: 'Dolby Digital', A_EAC3: 'Dolby Digital Plus', A_TRUEHD: 'Dolby TrueHD', A_DTS: 'DTS', 'A_DTS/MA': 'DTS-HD', A_AAC: 'AAC', A_ALAC: 'Apple Lossless', 'A_PCM/INT/LIT': 'PCM', 'A_PCM/INT/BIG': 'PCM', 'A_PCM/FLOAT/IEEE': 'PCM',
  'S_TEXT/UTF8': 'SRT', 'S_TEXT/ASS': 'ASS', 'S_TEXT/SSA': 'SSA', 'S_TEXT/WEBVTT': 'WebVTT', S_HDMV_PGS: 'PGS pictures', 'S_HDMV/PGS': 'PGS pictures', S_VOBSUB: 'VobSub pictures',
};

/** Reads the header of a Matroska or WebM file. Clusters of video are stepped over, not read. */
export async function readMkv(file: Blob): Promise<Film> {
  const f: Film = { container: 'Matroska', tracks: [], seconds: 0, tags: [] };
  const get = async (a: number, n: number) => new Uint8Array(await file.slice(a, a + n).arrayBuffer());
  const vint = (b: Uint8Array, p: number, keep: boolean): [number, number] => { const x = b[p] ?? 0; let n = 1; while (n <= 8 && !(x & (0x80 >> (n - 1)))) n++; if (n > 8 || p + n > b.length) return [-1, 0]; let v = keep ? x : x & (0xff >> n), ones = (x & (0xff >> n)) === 0xff >> n; for (let i = 1; i < n; i++) { const y = b[p + i]!; v = v * 256 + y; if (y !== 255) ones = false; } return [!keep && ones ? Infinity : v, n]; };
  type El = { id: number; at: number; end: number };
  const kids = (b: Uint8Array, a: number, z: number): El[] => { const o: El[] = []; for (let p = a; p < z && o.length < 20_000;) { const [id, n] = vint(b, p, true); if (!n) break; const [len, m] = vint(b, p + n, false); if (!m) break; const at = p + n + m, end = Math.min(z, at + len); o.push({ id, at, end }); p = at + len; } return o; };
  const uint = (b: Uint8Array, e: El) => { let v = 0; for (let i = e.at; i < Math.min(e.end, e.at + 8); i++) v = v * 256 + b[i]!; return v; };
  const flt = (b: Uint8Array, e: El) => { const v = new DataView(b.buffer, b.byteOffset); return e.end - e.at === 4 ? v.getFloat32(e.at) : e.end - e.at === 8 ? v.getFloat64(e.at) : 0; };
  const text = (b: Uint8Array, e: El) => utf8(b.subarray(e.at, e.end)).replace(/\0+$/, '').trim();

  const first = await get(0, 4096);
  const top = kids(first, 0, first.length);
  const ebml = top[0], seg = top.find((x) => x.id === 0x18538067);
  if (ebml) for (const e of kids(first, ebml.at, ebml.end)) if (e.id === 0x4282 && text(first, e) === 'webm') f.container = 'WebM';
  if (!seg) { f.cut = true; return f; }
  let scale = 1e6;
  const seen = new Set<number>(), jumps: number[] = [];
  const take = async (p: number): Promise<number> => { // returns the start of the next element, or -1 to stop
    if (seen.has(p) || p + 2 > file.size) return -1;
    seen.add(p);
    const hd = await get(p, 16), [id, n] = vint(hd, 0, true), [len, m] = vint(hd, n, false);
    if (!n || !m) return -1;
    const at = p + n + m;
    if (id === 0x1f43b675) return -1; // the first cluster: the index says where the rest is
    if ([0x114d9b74, 0x1549a966, 0x1654ae6b, 0x1254c367, 0x1043a770].includes(id) && len < 64 * 1024 * 1024) {
      const b = await get(at, len), els = kids(b, 0, b.length);
      if (id === 0x114d9b74) for (const s of els) { const q = kids(b, s.at, s.end).find((x) => x.id === 0x53ac); if (q) jumps.push(seg.at + uint(b, q)); }
      if (id === 0x1549a966) for (const e of els) {
        if (e.id === 0x2ad7b1) scale = uint(b, e) || 1e6;
        if (e.id === 0x4489) f.seconds = flt(b, e);
        if (e.id === 0x4461) { const v = Number(new DataView(b.buffer, e.at, 8).getBigInt64(0)); const d = new Date(Date.UTC(2001, 0, 1) + v / 1e6); if (!Number.isNaN(+d)) f.created = d; }
        if (e.id === 0x7ba9) f.tags.push(['Title', text(b, e)]);
        if (e.id === 0x5741) f.tags.push(['Made with', text(b, e)]);
      }
      if (id === 0x1654ae6b) for (const e of els) if (e.id === 0xae && f.tracks.length < 200) f.tracks.push(entry(b, e));
      if (id === 0x1254c367) for (const g of els) for (const s of kids(b, g.at, g.end)) if (s.id === 0x67c8) {
        let k = '', v = '';
        for (const x of kids(b, s.at, s.end)) { if (x.id === 0x45a3) k = text(b, x); if (x.id === 0x4487) v = text(b, x); }
        if (/LOCATION/i.test(k) && iso6709(v)) f.where = iso6709(v);
        else if (v && f.tags.length < 60 && !/^(BPS|DURATION|NUMBER_OF|_STATISTICS|SOURCE_ID)/.test(k)) f.tags.push([k.charAt(0) + k.slice(1).toLowerCase().replace(/_/g, ' '), v.slice(0, 600)]);
      }
      if (id === 0x1043a770) f.chapters = els.reduce((s, e) => s + kids(b, e.at, e.end).filter((x) => x.id === 0xb6).length, 0);
    }
    if (id === 0x1941a469) { // attachments can hold large fonts, so only their headers are read
      f.attachments = [];
      for (let q = at; q < Math.min(at + len, file.size) && f.attachments.length < 200;) {
        const b = await get(q, 4096), [aid, an] = vint(b, 0, true), [al, am] = vint(b, an, false);
        if (!an || !am) break;
        if (aid !== 0x61a7) { q += an + am + al; continue; } // checksums and padding
        const a = { name: 'Unnamed', type: '', at: 0, size: 0 };
        for (let z = an + am; z < Math.min(b.length, an + am + al);) { const [i, x] = vint(b, z, true), [l, y] = vint(b, z + x, false); if (!x || !y) break; const e = { id: i, at: z + x + y, end: Math.min(b.length, z + x + y + l) }; if (i === 0x466e) a.name = text(b, e); if (i === 0x4660) a.type = text(b, e); if (i === 0x465c) { a.at = q + e.at; a.size = Math.min(l, file.size - a.at); } z = e.at + l; }
        f.attachments.push(a);
        q += an + am + al;
      }
    }
    return Number.isFinite(len) ? at + len : -1;
  };
  const entry = (b: Uint8Array, e: El): Track => {
    const t: Track = { type: 'Other', codec: '', id: '', detail: '', language: '', name: '' };
    for (const x of kids(b, e.at, e.end)) {
      if (x.id === 0x83) t.type = ({ 1: 'Video', 2: 'Audio', 17: 'Subtitles' } as const)[uint(b, x)] ?? 'Other';
      if (x.id === 0x86) { t.id = text(b, x); t.codec = MKV[t.id] ?? (t.id.startsWith('A_AAC') ? 'AAC' : t.id); }
      if (x.id === 0x22b59c || x.id === 0x22b59d) { const s = text(b, x); if (s !== 'und') t.language = s; }
      if (x.id === 0x536e) t.name = text(b, x);
      if (x.id === 0x23e383) { const n = uint(b, x); if (n) t.fps = 1e9 / n; }
      if (x.id === 0xe0) for (const v of kids(b, x.at, x.end)) { if (v.id === 0xb0) t.width = uint(b, v); if (v.id === 0xba) t.height = uint(b, v); }
      if (x.id === 0xe1) for (const v of kids(b, x.at, x.end)) { if (v.id === 0xb5) t.rate = flt(b, v); if (v.id === 0x9f) t.channels = uint(b, v); if (v.id === 0x6264) t.bits = uint(b, v); }
    }
    if (t.type !== 'Video') t.fps = undefined;
    return t;
  };
  for (let p = seg.at, i = 0; p >= 0 && p < file.size && i < 500; i++) p = await take(p);
  for (const p of jumps.slice(0, 40)) await take(p);
  f.seconds = (f.seconds * scale) / 1e9;
  if (!f.tracks.length) f.cut = true;
  return f;
}

export const WAVE: Record<number, string> = { 1: 'PCM', 2: 'ADPCM', 3: 'PCM', 6: 'A-law', 7: 'µ-law', 0x11: 'IMA ADPCM', 0x31: 'GSM', 0x50: 'MP2', 0x55: 'MP3', 0xff: 'AAC', 0x160: 'WMA 1', 0x161: 'WMA', 0x162: 'WMA Pro', 0x163: 'WMA Lossless', 0x2000: 'Dolby Digital', 0x2001: 'DTS' };
const FOUR: Record<string, string> = { XVID: 'Xvid', DIVX: 'DivX', DX50: 'DivX 5', FMP4: 'MPEG-4 Part 2', H264: 'H.264', X264: 'H.264', MJPG: 'Motion JPEG', WMV1: 'WMV 7', WMV2: 'WMV 8', WMV3: 'WMV 9', WVC1: 'VC-1', MP43: 'MS MPEG-4', IV50: 'Indeo 5', CVID: 'Cinepak', DVSD: 'DV', HEVC: 'H.265 (HEVC)' };
const INFO: Record<string, string> = { INAM: 'Title', IART: 'Artist', IPRD: 'Album', ICRD: 'Year', IGNR: 'Genre', ICMT: 'Comment', ISFT: 'Made with', ICOP: 'Copyright', IENG: 'Engineer', ITRK: 'Track', ISBJ: 'Subject', IKEY: 'Keywords', ITCH: 'Digitised by', ISRC: 'Source' };

/** Chunks of a RIFF file (or FORM, big-endian). */
export function chunks(b: Uint8Array, from: number, to: number, le = true): { id: string; at: number; size: number }[] {
  const out: { id: string; at: number; size: number }[] = [];
  for (let p = from; p + 8 <= to && out.length < 10_000;) { const size = le ? le32(b, p + 4) : be32(b, p + 4); out.push({ id: ascii(b, p, p + 4), at: p + 8, size }); p += 8 + size + (size & 1); }
  return out;
}
export function infoTags(b: Uint8Array, at: number, end: number): [string, string][] {
  return chunks(b, at, end).flatMap((c): [string, string][] => { const s = latin(b.subarray(c.at, Math.min(end, c.at + c.size))).replace(/\0[\s\S]*$/, '').trim(); return INFO[c.id] && s ? [[INFO[c.id]!, s.slice(0, 600)]] : []; });
}

function avi(b: Uint8Array): Film {
  const f: Film = { container: 'AVI', tracks: [], seconds: 0, tags: [] };
  for (const c of chunks(b, 12, b.length)) {
    if (c.id !== 'LIST') continue;
    const kind = ascii(b, c.at, c.at + 4), end = Math.min(b.length, c.at + c.size);
    if (kind === 'INFO') f.tags.push(...infoTags(b, c.at + 4, end));
    if (kind !== 'hdrl') continue;
    for (const x of chunks(b, c.at + 4, end)) {
      if (x.id === 'avih') f.seconds = (le32(b, x.at) * le32(b, x.at + 16)) / 1e6;
      if (x.id !== 'LIST' || ascii(b, x.at, x.at + 4) !== 'strl') continue;
      const t: Track = { type: 'Other', codec: '', id: '', detail: '', language: '', name: '' };
      for (const s of chunks(b, x.at + 4, Math.min(end, x.at + x.size))) {
        if (s.id === 'strh') { const k = ascii(b, s.at, s.at + 4); t.type = k === 'vids' ? 'Video' : k === 'auds' ? 'Audio' : k === 'txts' ? 'Subtitles' : 'Other'; if (k === 'vids') t.fps = le32(b, s.at + 24) / (le32(b, s.at + 20) || 1); }
        if (s.id === 'strn') t.name = latin(b.subarray(s.at, s.at + s.size)).replace(/\0[\s\S]*$/, '');
        if (s.id === 'strf' && t.type === 'Video') { t.width = le32(b, s.at + 4); t.height = Math.abs(le32(b, s.at + 8) | 0); t.id = ascii(b, s.at + 16, s.at + 20); t.codec = le32(b, s.at + 16) === 0 ? 'Uncompressed' : FOUR[t.id.toUpperCase()] ?? t.id; }
        if (s.id === 'strf' && t.type === 'Audio') { const n = le16(b, s.at); t.codec = WAVE[n] ?? `number ${n}`; t.channels = le16(b, s.at + 2); t.rate = le32(b, s.at + 4); t.bits = le16(b, s.at + 14); }
      }
      f.tracks.push(t);
    }
  }
  return f;
}

const guid = (b: Uint8Array, p: number) => { let s = ''; for (let i = 0; i < 16; i++) s += (b[p + i] ?? 0).toString(16).padStart(2, '0'); return s; };
/** Windows Media: .wmv and .wma. */
export function asf(b: Uint8Array): Film {
  const f: Film = { container: 'Windows Media', tracks: [], seconds: 0, tags: [] };
  const wide = (p: number, n: number) => new TextDecoder('utf-16le').decode(b.subarray(p, p + n)).replace(/\0+$/, '').trim();
  const end = Math.min(b.length, le32(b, 16));
  const tag = (k: string, v: string) => { if (v && f.tags.length < 60) f.tags.push([k, v.slice(0, 600)]); };
  for (let p = 30, i = 0; p + 24 <= end && i < 500; i++) {
    const id = guid(b, p), n = le32(b, p + 16), d = p + 24;
    if (n < 24) break;
    if (id === 'a1dcab8c47a9cf118ee400c00c205365') {
      const big = (q: number) => le32(b, q + 4) * 2 ** 32 + le32(b, q);
      f.seconds = Math.max(0, big(d + 40) / 1e7 - big(d + 56) / 1000);
      const t = big(d + 24) / 1e4 - 11644473600000;
      if (t > 0 && t < Date.now()) f.created = new Date(t);
    }
    if (id === '9107dcb7b7a9cf118ee600c00c205365') {
      const k = guid(b, d), q = d + 54, t: Track = { type: 'Other', codec: '', id: '', detail: '', language: '', name: '' };
      if (k === '409e69f84d5bcf11a8fd00805f5c442b') { t.type = 'Audio'; t.codec = WAVE[le16(b, q)] ?? `number ${le16(b, q)}`; t.channels = le16(b, q + 2); t.rate = le32(b, q + 4); t.bits = le16(b, q + 14); }
      if (k === 'c0ef19bc4d5bcf11a8fd00805f5c442b') { t.type = 'Video'; t.width = le32(b, q); t.height = le32(b, q + 4); t.id = ascii(b, q + 27, q + 31); t.codec = FOUR[t.id.toUpperCase()] ?? t.id; }
      f.tracks.push(t);
    }
    if (id === '3326b2758e66cf11a6d900aa0062ce6c') { let q = d + 10; for (const [j, k] of ['Title', 'Artist', 'Copyright', 'Description', 'Rating'].entries()) { const l = le16(b, d + j * 2); tag(k, wide(q, l)); q += l; } }
    if (id === '40a4d0d207e3d21197f000a0c95ea850') {
      let q = d + 2;
      for (let j = 0, m = le16(b, d); j < m && q < p + n; j++) {
        const nl = le16(b, q), k = wide(q + 2, nl), ty = le16(b, q + 2 + nl), vl = le16(b, q + 4 + nl), v = q + 6 + nl;
        const name = { 'WM/AlbumTitle': 'Album', 'WM/Year': 'Year', 'WM/Genre': 'Genre', 'WM/TrackNumber': 'Track', 'WM/AlbumArtist': 'Album artist', 'WM/Composer': 'Composer', 'WM/Publisher': 'Publisher', 'WM/EncodingSettings': 'Encoded with', 'WM/ToolName': 'Made with' }[k];
        if (name) tag(name, ty === 0 ? wide(v, vl) : ty === 3 ? String(le32(b, v)) : '');
        if (k === 'WM/Picture' && !f.cover) { const at = b.indexOf(0xff, v); const png = b.indexOf(0x89, v); const s = startsWith(b, [0xff, 0xd8, 0xff], at) ? at : png; if (s > 0 && s < v + vl) f.cover = { type: s === at ? 'image/jpeg' : 'image/png', data: b.slice(s, v + vl) }; }
        q = v + vl;
      }
    }
    if (id === '2211b3fb23bd48b4d9' || id.startsWith('2211b3fb')) f.locked = true;
    p += n;
  }
  return f;
}

const TS: Record<number, [Track['type'], string]> = { 1: ['Video', 'MPEG-1'], 2: ['Video', 'MPEG-2'], 3: ['Audio', 'MP2'], 4: ['Audio', 'MP2'], 0x0f: ['Audio', 'AAC'], 0x11: ['Audio', 'AAC'], 0x10: ['Video', 'MPEG-4 Part 2'], 0x1b: ['Video', 'H.264'], 0x24: ['Video', 'H.265 (HEVC)'], 0x33: ['Video', 'H.266 (VVC)'], 0x80: ['Audio', 'PCM'], 0x81: ['Audio', 'Dolby Digital'], 0x82: ['Audio', 'DTS'], 0x83: ['Audio', 'Dolby TrueHD'], 0x86: ['Audio', 'DTS-HD'], 0x87: ['Audio', 'Dolby Digital Plus'], 0x90: ['Subtitles', 'PGS pictures'] };
function transport(b: Uint8Array): Film {
  const f: Film = { container: 'MPEG transport stream', tracks: [], seconds: 0, tags: [] };
  const step = b[188] === 0x47 ? 188 : 192;
  let map = -1;
  for (let p = step === 188 ? 0 : 4; p + 188 <= b.length && b[p] === 0x47; p += step) {
    const pid = be16(b, p + 1) & 0x1fff, start = b[p + 1]! & 0x40;
    if (!start || (pid !== 0 && pid !== map)) continue;
    let q = p + 4 + (b[p + 3]! & 0x20 ? b[p + 4]! + 1 : 0);
    q += b[q]! + 1;
    const end = Math.min(p + 188, q + 3 + (be16(b, q + 1) & 0xfff) - 4);
    if (pid === 0) { for (let r = q + 8; r + 4 <= end; r += 4) if (be16(b, r)) { map = be16(b, r + 2) & 0x1fff; break; } continue; }
    for (let r = q + 12 + (be16(b, q + 10) & 0xfff); r + 5 <= end;) {
      const n = be16(b, r + 3) & 0xfff, k = TS[b[r]!];
      let language = '';
      for (let d = r + 5; d < r + 5 + n; d += 2 + (b[d + 1] ?? 0)) if (b[d] === 10) language = ascii(b, d + 2, d + 5);
      f.tracks.push({ type: k?.[0] ?? 'Other', codec: k?.[1] ?? 'Private data', id: String(b[r]), detail: '', language, name: '' });
      r += 5 + n;
    }
    break;
  }
  return f;
}

function flv(b: Uint8Array): Film {
  const f: Film = { container: 'Flash video', tracks: [], seconds: 0, tags: [] };
  let v = false, a = false;
  for (let p = be32(b, 5) + 4, i = 0; p + 12 < b.length && i < 200 && !(v && a); i++) {
    const t = b[p]! & 31, n = (b[p + 1]! << 16) | be16(b, p + 2), x = b[p + 11]!;
    if (t === 9 && !v) { v = true; f.tracks.push({ type: 'Video', codec: { 2: 'Sorenson H.263', 3: 'Screen video', 4: 'VP6', 5: 'VP6', 7: 'H.264', 12: 'H.265 (HEVC)' }[x & 15] ?? '', id: '', detail: '', language: '', name: '' }); }
    if (t === 8 && !a) { a = true; f.tracks.push({ type: 'Audio', codec: { 0: 'PCM', 1: 'ADPCM', 2: 'MP3', 3: 'PCM', 6: 'Nellymoser', 10: 'AAC', 11: 'Speex' }[x >> 4] ?? '', id: '', detail: '', language: '', name: '', rate: [5500, 11025, 22050, 44100][(x >> 2) & 3], channels: (x & 1) + 1 }); }
    if (t === 18) { const k = 'duration'; const at = ascii(b, p + 11, p + 11 + Math.min(n, 2000)).indexOf(k); if (at >= 0 && b[p + 11 + at + 8] === 0) f.seconds = new DataView(b.buffer, b.byteOffset + p + 11 + at + 9, 8).getFloat64(0); }
    p += 11 + n + 4;
  }
  return f;
}

/** Works out what is in a film without decoding any of it. Never throws: a broken index is reported as `cut`. */
export async function readFilm(file: Blob): Promise<Film> {
  const none: Film = { container: '', tracks: [], seconds: 0, tags: [], cut: true };
  try {
    const head = new Uint8Array(await file.slice(0, 64).arrayBuffer());
    if (/^(ftyp|moov|mdat|wide|free|skip|pnot)$/.test(ascii(head, 4, 8))) return await readMp4(file);
    if (be32(head, 0) === 0x1a45dfa3) return await readMkv(file);
    const b = new Uint8Array(await file.slice(0, 4 * 1024 * 1024).arrayBuffer());
    if (startsWith(b, 'RIFF')) return avi(b);
    if (startsWith(b, [0x30, 0x26, 0xb2, 0x75])) return asf(b);
    if (startsWith(b, 'FLV')) return flv(b);
    if (startsWith(b, 'OggS')) return { ...none, container: 'Ogg', cut: false };
    if (b[0] === 0x47 || b[4] === 0x47) return transport(b);
    if (be32(b, 0) === 0x1ba || be32(b, 0) === 0x1b3) return { ...none, container: 'MPEG program stream', cut: false, tracks: [{ type: 'Video', codec: b.subarray(0, 65536).some((v, i) => v === 0xb5 && b[i - 1] === 1 && b[i - 2] === 0) ? 'MPEG-2' : 'MPEG-1', id: '', detail: '', language: '', name: '' }] };
  } catch { /* fall through */ }
  return none;
}

export const GENRES = 'Blues,Classic Rock,Country,Dance,Disco,Funk,Grunge,Hip-Hop,Jazz,Metal,New Age,Oldies,Other,Pop,R&B,Rap,Reggae,Rock,Techno,Industrial,Alternative,Ska,Death Metal,Pranks,Soundtrack,Euro-Techno,Ambient,Trip-Hop,Vocal,Jazz+Funk,Fusion,Trance,Classical,Instrumental,Acid,House,Game,Sound Clip,Gospel,Noise,Alternative Rock,Bass,Soul,Punk,Space,Meditative,Instrumental Pop,Instrumental Rock,Ethnic,Gothic,Darkwave,Techno-Industrial,Electronic,Pop-Folk,Eurodance,Dream,Southern Rock,Comedy,Cult,Gangsta,Top 40,Christian Rap,Pop/Funk,Jungle,Native American,Cabaret,New Wave,Psychedelic,Rave,Showtunes,Trailer,Lo-Fi,Tribal,Acid Punk,Acid Jazz,Polka,Retro,Musical,Rock & Roll,Hard Rock,Folk,Folk-Rock,National Folk,Swing,Fast Fusion,Bebop,Latin,Revival,Celtic,Bluegrass,Avantgarde,Gothic Rock,Progressive Rock,Psychedelic Rock,Symphonic Rock,Slow Rock,Big Band,Chorus,Easy Listening,Acoustic,Humour,Speech,Chanson,Opera,Chamber Music,Sonata,Symphony,Booty Bass,Primus,Porn Groove,Satire,Slow Jam,Club,Tango,Samba,Folklore,Ballad,Power Ballad,Rhythmic Soul,Freestyle,Duet,Punk Rock,Drum Solo,A capella,Euro-House,Dance Hall'.split(',');
