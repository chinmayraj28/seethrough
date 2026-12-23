import { ascii, startsWith } from '../../core/bytes';
import { asf, chunks, GENRES, infoTags, readMkv, readMp4, WAVE } from './media-av';
import { be16, be32, latin, le16, le32, utf8 } from './media-read';

export interface Sound {
  kind: string;
  codec: string;
  rate?: number;
  channels?: number;
  bits?: number;
  kbps?: number;
  seconds?: number;
  tags: [string, string][];
  cover?: { type: string; data: Uint8Array };
  buyer?: string;
  locked?: boolean;
  chapters?: number;
  /** A copy every browser can play, made from sound that was never compressed. */
  wav?: Blob;
  cut?: boolean;
}

const V2: Record<string, string> = { TT2: 'TIT2', TP1: 'TPE1', TP2: 'TPE2', TP3: 'TPE3', TAL: 'TALB', TRK: 'TRCK', TPA: 'TPOS', TYE: 'TYER', TCO: 'TCON', TCM: 'TCOM', TBP: 'TBPM', TKE: 'TKEY', TPB: 'TPUB', TCR: 'TCOP', TEN: 'TENC', TSS: 'TSSE', TLA: 'TLAN', COM: 'COMM', ULT: 'USLT', PIC: 'APIC', TXX: 'TXXX', TT1: 'TIT1', TT3: 'TIT3', TXT: 'TEXT' };
const NAMES: Record<string, string> = { TIT2: 'Title', TPE1: 'Artist', TPE2: 'Album artist', TPE3: 'Conductor', TALB: 'Album', TRCK: 'Track', TPOS: 'Disc', TYER: 'Year', TDRC: 'Year', TDRL: 'Released', TCON: 'Genre', TCOM: 'Composer', TBPM: 'Beats per minute', TKEY: 'Key', TPUB: 'Publisher', TCOP: 'Copyright', TENC: 'Encoded by', TSSE: 'Encoded with', TLAN: 'Language', COMM: 'Comment', USLT: 'Lyrics', TIT1: 'Grouping', TIT3: 'Subtitle', TEXT: 'Words by', TSRC: 'Recording code', TOWN: 'Owner', WOAF: 'Web page', WOAR: "Artist's page", WPUB: "Publisher's page" };

function words(b: Uint8Array, enc: number): string {
  const d = enc === 1 ? new TextDecoder(b[0] === 0xfe && b[1] === 0xff ? 'utf-16be' : 'utf-16le') : new TextDecoder(enc === 2 ? 'utf-16be' : enc === 3 ? 'utf-8' : 'windows-1252');
  return d.decode(b).replace(/\0+$/, '').replace(/\0/g, ', ').trim();
}
/** Where a terminated string ends, given its encoding. Returns [end of text, start of what follows]. */
function stop(b: Uint8Array, p: number, enc: number): [number, number] {
  if (enc === 0 || enc === 3) { const z = b.indexOf(0, p); return z < 0 ? [b.length, b.length] : [z, z + 1]; }
  for (let i = p; i + 1 < b.length; i += 2) if (!b[i] && !b[i + 1]) return [i, i + 2];
  return [b.length, b.length];
}
/** Free-form names arrive in any case. */
const named = (b: Uint8Array, enc: number) => { const s = words(b, enc).replace(/_/g, ' '); return s && s === s.toUpperCase() && s.length > 4 ? s[0] + s.slice(1).toLowerCase() : s.charAt(0).toUpperCase() + s.slice(1); };
const genre = (s: string) => s.replace(/^\((\d+)\)\s*(.*)$/, (_, n, rest) => rest || GENRES[+n] || n).replace(/^\d+$/, (n) => GENRES[+n] ?? n);

/** ID3 version 2, all three revisions. Returns how many bytes it took up. */
export function id3v2(b: Uint8Array, at: number, s: Sound): number {
  if (!startsWith(b, 'ID3', at)) return 0;
  const ver = b[at + 3]!, flags = b[at + 5]!, safe = (p: number) => ((b[p]! & 127) << 21) | ((b[p + 1]! & 127) << 14) | ((b[p + 2]! & 127) << 7) | (b[p + 3]! & 127);
  const size = safe(at + 6), total = 10 + size + (flags & 16 ? 10 : 0);
  let d = b.subarray(at + 10, Math.min(b.length, at + 10 + size));
  const undo = (x: Uint8Array) => { const o = new Uint8Array(x.length); let n = 0; for (let i = 0; i < x.length; i++) { o[n++] = x[i]!; if (x[i] === 0xff && x[i + 1] === 0) i++; } return o.subarray(0, n); };
  if (flags & 0x80 && ver < 4) d = undo(d);
  let p = 0;
  if (flags & 0x40 && ver >= 3) p = ver === 3 ? be32(d, 0) + 4 : ((d[0]! & 127) << 21) | ((d[1]! & 127) << 14) | ((d[2]! & 127) << 7) | (d[3]! & 127);
  const h = ver === 2 ? 6 : 10;
  let chapters = 0;
  for (let n = 0; p + h < d.length && d[p] && n < 5000; n++) {
    let id = ascii(d, p, p + (ver === 2 ? 3 : 4));
    if (!/^[A-Z0-9 ]+$/.test(id)) break;
    let len = ver === 2 ? (d[p + 3]! << 16) | be16(d, p + 4) : be32(d, p + 4);
    // Version 4 stores seven bits per byte, but some programs forget.
    if (ver === 4) { const s7 = ((d[p + 4]! & 127) << 21) | ((d[p + 5]! & 127) << 14) | ((d[p + 6]! & 127) << 7) | (d[p + 7]! & 127); const next = p + 10 + s7; if (s7 === len || next >= d.length || !d[next] || /^[A-Z0-9]{4}$/.test(ascii(d, next, next + 4))) len = s7; }
    const ff = ver === 2 ? 0 : d[p + 9]!;
    let f = d.subarray(p + h, p + h + len);
    p += h + len;
    if (ver === 4 && ff & 2) f = undo(f);
    if (ver === 4 && ff & 1) f = f.subarray(4);
    if ((ver === 4 && ff & 12) || (ver === 3 && ff & 0xc0) || !f.length) continue;
    id = V2[id] ?? id;
    const enc = f[0]!;
    if (id === 'APIC') {
      let q = 1, type = '';
      if (ver === 2) { type = ascii(f, 1, 4); q = 4; } else { const z = f.indexOf(0, 1); type = ascii(f, 1, z); q = z + 1; }
      const kind = f[q], [, start] = stop(f, q + 1, enc);
      if (start < f.length && (!s.cover || kind === 3)) s.cover = { type: /png/i.test(type) ? 'image/png' : 'image/jpeg', data: f.slice(start) };
    } else if (id === 'COMM' || id === 'USLT') {
      const [e, start] = stop(f, 4, enc), about = words(f.subarray(4, e), enc), v = words(f.subarray(start), enc);
      if (v && !/^iTun/.test(about)) s.tags.push([NAMES[id]!, v.slice(0, 8000)]);
    } else if (id === 'TXXX') { const [e, start] = stop(f, 1, enc), k = named(f.subarray(1, e), enc), v = words(f.subarray(start), enc); if (k && v && s.tags.length < 80 && !/^(MusicBrainz|Acoustid|iTun)/i.test(k)) s.tags.push([k.slice(0, 60), v.slice(0, 600)]); }
    else if (id === 'CHAP') chapters++;
    else if (id[0] === 'W' && NAMES[id]) s.tags.push([NAMES[id], latin(f).replace(/\0+$/, '')]);
    else if (NAMES[id]) { const v = words(f.subarray(1), enc); if (v) s.tags.push([NAMES[id], id === 'TCON' ? genre(v) : v.slice(0, 600)]); }
  }
  if (chapters) s.chapters = chapters;
  return total;
}

function id3v1(b: Uint8Array, s: Sound) {
  const p = b.length - 128;
  if (p < 0 || !startsWith(b, 'TAG', p)) return;
  const get = (a: number, n: number) => latin(b.subarray(p + a, p + a + n)).replace(/\0[\s\S]*$/, '').trim();
  const add = (k: string, v: string) => { if (v && !s.tags.some((t) => t[0] === k)) s.tags.push([k, v]); };
  add('Title', get(3, 30)); add('Artist', get(33, 30)); add('Album', get(63, 30)); add('Year', get(93, 4)); add('Comment', get(97, 30));
  if (!b[p + 125] && b[p + 126]) add('Track', String(b[p + 126]));
  add('Genre', GENRES[b[p + 127]!] ?? '');
}

const VORBIS: Record<string, string> = { TITLE: 'Title', ARTIST: 'Artist', ALBUM: 'Album', ALBUMARTIST: 'Album artist', DATE: 'Year', YEAR: 'Year', GENRE: 'Genre', TRACKNUMBER: 'Track', DISCNUMBER: 'Disc', COMPOSER: 'Composer', COMMENT: 'Comment', DESCRIPTION: 'Description', COPYRIGHT: 'Copyright', LICENSE: 'Licence', ORGANIZATION: 'Publisher', PERFORMER: 'Performer', LYRICS: 'Lyrics', ENCODER: 'Encoded with', ISRC: 'Recording code', BPM: 'Beats per minute' };
export function comments(b: Uint8Array, s: Sound) {
  let p = 4 + le32(b, 0);
  const n = le32(b, p);
  p += 4;
  for (let i = 0; i < Math.min(n, 2000) && p + 4 <= b.length; i++) {
    const len = le32(b, p), x = b.subarray(p + 4, p + 4 + len), eq = x.indexOf(61);
    p += 4 + len;
    if (eq < 1 || p > b.length) continue;
    const k = ascii(x, 0, eq).toUpperCase(), v = x.subarray(eq + 1);
    if (k === 'METADATA_BLOCK_PICTURE') { try { picture(Uint8Array.from(atob(ascii(v)), (c) => c.charCodeAt(0)), s); } catch { /* not base64 */ } } else if (VORBIS[k]) s.tags.push([VORBIS[k], utf8(v).slice(0, 8000)]);
  }
}
function picture(b: Uint8Array, s: Sound) {
  const kind = be32(b, 0), tl = be32(b, 4), dl = be32(b, 8 + tl), p = 12 + tl + dl + 16, n = be32(b, p);
  if (p + 4 + n <= b.length && n > 32 && (!s.cover || kind === 3)) s.cover = { type: ascii(b, 8, 8 + tl) || 'image/jpeg', data: b.slice(p + 4, p + 4 + n) };
}

function flac(b: Uint8Array, at: number, s: Sound) {
  s.kind = 'FLAC'; s.codec = 'FLAC, lossless';
  for (let p = at + 4, i = 0; p + 4 <= b.length && i < 200; i++) {
    const t = b[p]! & 127, n = (b[p + 1]! << 16) | be16(b, p + 2), d = b.subarray(p + 4, p + 4 + n);
    if (t === 0) { const x = be32(d, 10); s.rate = x >>> 12; s.channels = ((x >>> 9) & 7) + 1; s.bits = ((x >>> 4) & 31) + 1; const total = (x & 15) * 2 ** 32 + be32(d, 14); if (s.rate) s.seconds = total / s.rate; }
    if (t === 4) comments(d, s);
    if (t === 6) picture(d, s);
    if (b[p]! & 128) break;
    p += 4 + n;
  }
}

/** Joins the pages of an Ogg stream until its header packets are complete. */
function ogg(b: Uint8Array, s: Sound) {
  s.kind = 'Ogg';
  const packets: Uint8Array[] = [];
  let part: Uint8Array[] = [], size = 0;
  for (let p = 0, serial = -1; p + 27 < b.length && packets.length < 3 && size < 32e6;) {
    if (!startsWith(b, 'OggS', p)) break;
    const n = b[p + 26]!, own = le32(b, p + 14);
    let q = p + 27 + n;
    if (serial < 0) serial = own;
    for (let i = 0; i < n; i++) { const l = b[p + 27 + i]!; if (own === serial) { part.push(b.subarray(q, q + l)); size += l; if (l < 255) { const o = new Uint8Array(part.reduce((a, x) => a + x.length, 0)); let k = 0; for (const x of part) { o.set(x, k); k += x.length; } packets.push(o); part = []; } } q += l; }
    p = q;
  }
  const [a, c] = packets;
  let clockRate = 0, skip = 0;
  if (a && startsWith(a, 'OpusHead')) { s.codec = 'Opus'; s.channels = a[9]; s.rate = le32(a, 12) || 48000; clockRate = 48000; skip = le16(a, 10); if (c && startsWith(c, 'OpusTags')) comments(c.subarray(8), s); }
  else if (a && startsWith(a, 'vorbis', 1)) { s.codec = 'Vorbis'; s.channels = a[11]; s.rate = clockRate = le32(a, 12); s.kbps = Math.round(le32(a, 20) / 1000) || undefined; if (c && c[0] === 3) comments(c.subarray(7), s); }
  else if (a && startsWith(a, 'FLAC', 1)) { s.codec = 'FLAC, lossless'; flac(a, 9, s); s.kind = 'Ogg'; if (c) comments(c.subarray(4), s); }
  else if (a && startsWith(a, 'Speex   ')) { s.codec = 'Speex'; s.rate = le32(a, 36); s.channels = le32(a, 48); }
  for (let p = b.length - 27; clockRate && p > Math.max(0, b.length - 70_000); p--) if (b[p] === 0x4f && startsWith(b, 'OggS', p)) { const g = le32(b, p + 10) * 2 ** 32 + le32(b, p + 6); if (g < 2 ** 52) s.seconds = Math.max(0, g - skip) / clockRate; break; }
}

const RATES = [44100, 48000, 32000];
const KBPS = [[0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320], [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160], [0, 32, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 384], [0, 32, 64, 96, 128, 160, 192, 224, 256, 288, 320, 352, 384, 416, 448], [0, 32, 48, 56, 64, 80, 96, 112, 128, 144, 160, 176, 192, 224, 256]];

function mpeg(b: Uint8Array, from: number, size: number, s: Sound): boolean {
  for (let p = from; p + 4 < Math.min(b.length, from + 200_000); p++) {
    if (b[p] !== 0xff || (b[p + 1]! & 0xe0) !== 0xe0) continue;
    const x = b[p + 1]!, ver = (x >> 3) & 3, layer = 4 - ((x >> 1) & 3), y = b[p + 2]!, ri = (y >> 2) & 3, bi = y >> 4;
    if (ver === 1 || layer === 4 || ri === 3 || bi === 15 || !bi) continue;
    const rate = RATES[ri]! / (ver === 3 ? 1 : ver === 2 ? 2 : 4), table = ver === 3 ? [KBPS[3]!, KBPS[2]!, KBPS[0]!][layer - 1]! : layer === 1 ? KBPS[4]! : KBPS[1]!, kbps = table[bi]!;
    const per = layer === 1 ? 384 : layer === 3 && ver !== 3 ? 576 : 1152, len = layer === 1 ? (Math.floor((12000 * kbps) / rate) + ((y >> 1) & 1)) * 4 : Math.floor((per * 125 * kbps) / rate) + ((y >> 1) & 1);
    if (p + len + 1 < b.length && (b[p + len] !== 0xff || (b[p + len + 1]! & 0xe0) !== 0xe0)) continue; // one false match is easy, two in a row is not
    s.kind = s.codec = `MP${layer}`; s.rate = rate; s.channels = b[p + 3]! >> 6 === 3 ? 1 : 2; s.kbps = kbps;
    const side = p + 4 + (ver === 3 ? (s.channels === 1 ? 17 : 32) : s.channels === 1 ? 9 : 17);
    const info = startsWith(b, 'Xing', side) || startsWith(b, 'Info', side), frames = info && be32(b, side + 4) & 1 ? be32(b, side + 8) : 0;
    if (frames) { s.seconds = (frames * per) / rate; if (startsWith(b, 'Xing', side)) { s.kbps = Math.round(((size - from) * 8) / s.seconds / 1000); s.codec += ', variable rate'; } } else s.seconds = ((size - from) * 8) / (kbps * 1000);
    const lame = info ? ascii(b, side + 120, side + 129).replace(/[^\x20-\x7e]/g, '').trim() : '';
    if (/^(LAME|Lavc|Lavf|Gogo)/.test(lame)) s.tags.push(['Encoder', lame]);
    return true;
  }
  return false;
}

/** Wraps raw samples in a WAV header, turning big-endian ones round. */
export function toWav(pcm: Uint8Array, o: { rate: number; channels: number; bits: number; float?: boolean; big?: boolean; signed8?: boolean }): Blob {
  const head = new Uint8Array(44), v = new DataView(head.buffer), w = o.bits >> 3, block = w * o.channels, body = pcm.slice(0, Math.floor(pcm.length / block) * block);
  if (o.big && w > 1) for (let i = 0; i + w <= body.length; i += w) for (let a = i, z = i + w - 1; a < z; a++, z--) { const t = body[a]!; body[a] = body[z]!; body[z] = t; }
  if (o.signed8 && w === 1) for (let i = 0; i < body.length; i++) body[i] = body[i]! ^ 128;
  const put = (p: number, t: string) => { for (let i = 0; i < 4; i++) head[p + i] = t.charCodeAt(i); };
  put(0, 'RIFF'); v.setUint32(4, 36 + body.length, true); put(8, 'WAVE'); put(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, o.float ? 3 : 1, true); v.setUint16(22, o.channels, true);
  v.setUint32(24, o.rate, true); v.setUint32(28, o.rate * block, true); v.setUint16(32, block, true); v.setUint16(34, o.bits, true); put(36, 'data'); v.setUint32(40, body.length, true);
  return new Blob([head, body], { type: 'audio/wav' });
}

function wav(b: Uint8Array, size: number, s: Sound) {
  s.kind = 'WAV';
  let data = 0;
  for (const c of chunks(b, 12, b.length)) {
    if (c.id === 'fmt ') { let n = le16(b, c.at); if (n === 0xfffe) n = le16(b, c.at + 24); s.channels = le16(b, c.at + 2); s.rate = le32(b, c.at + 4); s.kbps = Math.round((le32(b, c.at + 8) * 8) / 1000); s.bits = le16(b, c.at + 14) || undefined; s.codec = (WAVE[n] ?? `Format number ${n}`) + (n === 3 ? ', decimal' : ''); }
    if (c.id === 'data') { data = Math.min(c.size, size - c.at); if (c.size !== 0xffffffff && c.at + c.size > size + 1) s.cut = true; }
    if (c.id === 'LIST' && startsWith(b, 'INFO', c.at)) s.tags.push(...infoTags(b, c.at + 4, Math.min(b.length, c.at + c.size)));
    if (/^id3 $/i.test(c.id)) id3v2(b, c.at, s);
    if (c.id === 'bext') { const g = (a: number, n: number) => latin(b.subarray(c.at + a, c.at + a + n)).replace(/\0[\s\S]*$/, '').trim(); s.tags.push(['Description', g(0, 256)], ['Recorded by', g(256, 32)], ['Recorded', `${g(320, 10)} ${g(330, 8)}`.trim()]); }
  }
  if (s.kbps) s.seconds = data / (s.kbps * 125);
}

function aiff(b: Uint8Array, s: Sound) {
  const packed = startsWith(b, 'AIFC', 8);
  s.kind = 'AIFF'; s.codec = 'PCM';
  let how = 'NONE', at = 0, n = 0;
  for (const c of chunks(b, 12, b.length, false)) {
    if (c.id === 'COMM') {
      s.channels = be16(b, c.at); s.bits = be16(b, c.at + 6);
      const e = (be16(b, c.at + 8) & 0x7fff) - 16383; // the rate is an 80-bit number
      s.rate = Math.round(be32(b, c.at + 10) * 2 ** (e - 31));
      if (s.rate) s.seconds = be32(b, c.at + 2) / s.rate;
      if (packed) how = ascii(b, c.at + 18, c.at + 22);
    }
    if (c.id === 'SSND') { at = c.at + 8 + be32(b, c.at); n = c.size - 8; if (c.at + c.size > b.length) s.cut = true; }
    const text = () => latin(b.subarray(c.at, c.at + c.size)).replace(/\0+$/, '').trim();
    if (c.id === 'NAME') s.tags.push(['Title', text()]); if (c.id === 'AUTH') s.tags.push(['Artist', text()]); if (c.id === 'ANNO') s.tags.push(['Comment', text()]); if (c.id === '(c) ') s.tags.push(['Copyright', text()]);
    if (/^id3 $/i.test(c.id)) id3v2(b, c.at, s);
  }
  const plain = ['NONE', 'twos', 'sowt', 'in24', 'in32', 'fl32', 'FL32', 'fl64', 'FL64'].includes(how), float = /^fl/i.test(how);
  if (!plain) { s.codec = ({ ulaw: 'µ-law', ULAW: 'µ-law', alaw: 'A-law', ALAW: 'A-law', ima4: 'IMA ADPCM' } as Record<string, string>)[how] ?? how; return; }
  const bits = float ? (/64/.test(how) ? 64 : 32) : Math.ceil((s.bits ?? 16) / 8) * 8;
  if (at && s.rate && s.channels && s.channels <= 32 && bits <= 64 && b.length < 512e6) s.wav = toWav(b.subarray(at, Math.min(b.length, at + n)), { rate: s.rate, channels: s.channels, bits, float, big: how !== 'sowt', signed8: how !== 'raw ' });
}

function caf(b: Uint8Array, s: Sound) {
  s.kind = 'Core Audio';
  let id = '', flags = 0, frames = 1;
  for (let p = 8, i = 0; p + 12 <= b.length && i < 200; i++) {
    const t = ascii(b, p, p + 4), hi = be32(b, p + 4), n = hi === 0xffffffff ? b.length - p - 12 : hi * 2 ** 32 + be32(b, p + 8), d = p + 12;
    if (t === 'desc') { s.rate = new DataView(b.buffer, b.byteOffset + d, 8).getFloat64(0); id = ascii(b, d + 8, d + 12); flags = be32(b, d + 12); frames = be32(b, d + 20); s.channels = be32(b, d + 24); s.bits = be32(b, d + 28) || undefined; s.codec = ({ lpcm: 'PCM', 'aac ': 'AAC', alac: 'Apple Lossless', ima4: 'IMA ADPCM', opus: 'Opus', '.mp3': 'MP3', ulaw: 'µ-law', alaw: 'A-law' } as Record<string, string>)[id] ?? id; }
    if (t === 'info') { const parts = utf8(b.subarray(d + 4, d + n)).split('\0'); for (let k = 0; k + 1 < parts.length && k < 100; k += 2) if (parts[k]) s.tags.push([parts[k]![0]!.toUpperCase() + parts[k]!.slice(1), parts[k + 1]!]); }
    if (t === 'pakt' && s.rate) s.seconds = (be32(b, d + 8) * 2 ** 32 + be32(b, d + 12)) / s.rate;
    if (t === 'data' && id === 'lpcm' && s.rate && s.channels && s.bits) { const pcm = b.subarray(d + 4, d + n); s.seconds = pcm.length / ((s.bits / 8) * s.channels * s.rate) / (frames || 1); if ([8, 16, 24, 32, 64].includes(s.bits)) s.wav = toWav(pcm, { rate: s.rate, channels: s.channels, bits: s.bits, float: !!(flags & 1), big: !(flags & 2), signed8: true }); }
    p = d + n;
  }
}

/** Reads what a sound file says about itself. `b` is the file, or its start and end when it is very large. */
export async function readSound(file: Blob, b: Uint8Array, ext: string): Promise<Sound> {
  const s: Sound = { kind: '', codec: '', tags: [] };
  try {
    let at = id3v2(b, 0, s);
    while (at && startsWith(b, 'ID3', at) && at < b.length) { const n = id3v2(b, at, s); if (!n) break; at += n; }
    if (startsWith(b, 'fLaC', at)) flac(b, at, s);
    else if (startsWith(b, 'OggS')) ogg(b, s);
    else if (startsWith(b, 'RIFF') || startsWith(b, 'RF64')) wav(b, file.size, s);
    else if (startsWith(b, 'FORM')) aiff(b, s);
    else if (startsWith(b, 'caff')) caf(b, s);
    else if (startsWith(b, '#!AMR')) { s.kind = 'AMR'; s.codec = startsWith(b, '#!AMR-WB') ? 'AMR wideband' : 'AMR'; s.rate = startsWith(b, '#!AMR-WB') ? 16000 : 8000; s.channels = 1; }
    else if (startsWith(b, 'ftyp', 4) || be32(b, 0) === 0x1a45dfa3 || startsWith(b, [0x30, 0x26, 0xb2, 0x75])) {
      const f = startsWith(b, 'ftyp', 4) ? await readMp4(file) : b[0] === 0x1a ? await readMkv(file) : asf(b), t = f.tracks.find((x) => x.type === 'Audio');
      Object.assign(s, { kind: f.container, codec: t?.codec ?? '', rate: t?.rate, channels: t?.channels, bits: /Lossless|PCM|FLAC/.test(t?.codec ?? '') ? t?.bits : undefined, seconds: f.seconds, cover: f.cover, buyer: f.buyer, locked: f.locked, chapters: f.chapters, cut: f.cut });
      s.tags.push(...f.tags);
      if (f.seconds) s.kbps = Math.round((file.size * 8) / f.seconds / 1000);
    } else if (b[at] === 0xff && (b[at + 1]! & 0xf6) === 0xf0 && (ext === 'aac' || !mpeg(b, at, file.size, { ...s, tags: [] }))) { s.kind = 'AAC stream'; s.codec = 'AAC'; s.rate = [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000][(b[at + 2]! >> 2) & 15]; s.channels = ((b[at + 2]! & 1) << 2) | (b[at + 3]! >> 6); }
    else mpeg(b, at, file.size, s);
    if (/^MP|^$/.test(s.kind)) id3v1(b, s);
  } catch { /* tags are a bonus; the sound may still play */ }
  s.tags = s.tags.filter(([k, v], i, a) => v && a.findIndex((x) => x[0].toLowerCase() === k.toLowerCase() && x[1] === v) === i);
  return s;
}

export const tag = (s: Sound, ...names: string[]) => { for (const n of names) { const t = s.tags.find((x) => x[0] === n); if (t) return t[1]; } return ''; };
