import { ascii, indexOf, startsWith } from './bytes';
import { byExt, format, type Format } from './formats';

export interface Detected {
  format: Format;
  ext: string;
  /** What the bytes are, in words, when they contradict the file name. */
  mismatch?: string;
}

export function extOf(name: string): string {
  const base = name.slice(name.lastIndexOf('/') + 1).toLowerCase();
  if (/^(dockerfile|makefile)(\.|$)/.test(base)) return base.startsWith('d') ? 'dockerfile' : 'makefile';
  if (base.endsWith('.nii.gz')) return 'nii';
  const dot = base.lastIndexOf('.');
  return dot >= 0 && dot < base.length - 1 ? base.slice(dot + 1) : '';
}

/** [format, plain name, test] in order. First match wins. */
const MAGIC: [string, string, (b: Uint8Array) => boolean][] = [
  ['pdf', 'a PDF', (b) => startsWith(b, '%PDF-')],
  ['image', 'a PNG image', (b) => startsWith(b, [0x89, 0x50, 0x4e, 0x47])],
  ['image', 'a JPEG image', (b) => startsWith(b, [0xff, 0xd8, 0xff])],
  ['image', 'a GIF image', (b) => startsWith(b, 'GIF8')],
  ['image', 'a WebP image', (b) => startsWith(b, 'RIFF') && startsWith(b, 'WEBP', 8)],
  ['audio', 'a WAV recording', (b) => startsWith(b, 'RIFF') && startsWith(b, 'WAVE', 8)],
  ['video', 'an AVI video', (b) => startsWith(b, 'RIFF') && startsWith(b, 'AVI ', 8)],
  ['image', 'an AVIF image', (b) => startsWith(b, 'ftypavi', 4)],
  ['heic', 'an iPhone photo', (b) => startsWith(b, 'ftyp', 4) && /^(heic|heix|hevc|heim|heis|mif1|msf1)/.test(ascii(b, 8, 12))],
  ['raw', 'a camera raw photo', (b) => startsWith(b, 'ftypcrx', 4)],
  ['audio', 'an M4A recording', (b) => startsWith(b, 'ftypM4A', 4)],
  ['video', 'an MP4 video', (b) => startsWith(b, 'ftyp', 4)],
  ['video', 'a Matroska or WebM video', (b) => startsWith(b, [0x1a, 0x45, 0xdf, 0xa3])],
  ['psd', 'a Photoshop document', (b) => startsWith(b, '8BPS')],
  ['raw', 'a camera raw photo', (b) => startsWith(b, 'FUJIFILMCCD-RAW') || startsWith(b, 'IIRO') || startsWith(b, 'IIU\0') || (startsWith(b, 'II*\0') && startsWith(b, 'CR', 8))],
  ['tiff', 'a TIFF image', (b) => startsWith(b, 'II*\0') || startsWith(b, 'MM\0*')],
  ['audio', 'an MP3 recording', (b) => startsWith(b, 'ID3')],
  ['audio', 'a FLAC recording', (b) => startsWith(b, 'fLaC')],
  ['audio', 'an AIFF recording', (b) => startsWith(b, 'FORM') && startsWith(b, 'AIF', 8)],
  ['video', 'an Ogg video', (b) => startsWith(b, 'OggS') && indexOf(b, 'theora', 0, 256) >= 0],
  ['audio', 'an Ogg recording', (b) => startsWith(b, 'OggS')],
  ['midi', 'a MIDI file', (b) => startsWith(b, 'MThd')],
  ['pixmap', 'a QOI image', (b) => startsWith(b, 'qoif')],
  ['pixmap', 'a DDS texture', (b) => startsWith(b, 'DDS ')],
  ['pixmap', 'a Radiance image', (b) => startsWith(b, '#?RADIANCE') || startsWith(b, '#?RGBE')],
  ['pixmap', 'a Netpbm image', (b) => b[0] === 0x50 && b[1]! >= 0x31 && b[1]! <= 0x37 && /^P[1-7][\s#]/.test(ascii(b, 0, 3))],
  ['dicom', 'a medical scan', (b) => startsWith(b, 'DICM', 128)],
  ['sqlite', 'a SQLite database', (b) => startsWith(b, 'SQLite format 3\0')],
  ['parquet', 'a Parquet table', (b) => startsWith(b, 'PAR1')],
  ['npy', 'a NumPy array', (b) => startsWith(b, [0x93, 0x4e, 0x55, 0x4d, 0x50, 0x59])],
  ['safetensors', 'model weights', (b) => startsWith(b, 'GGUF') || (startsWith(b, '{"', 8) && b[6] === 0 && b[7] === 0)],
  ['font', 'a font', (b) => startsWith(b, 'wOFF') || startsWith(b, 'wOF2') || startsWith(b, 'OTTO') || startsWith(b, 'ttcf') || (startsWith(b, [0, 1, 0, 0]) && b[4] === 0 && b[5]! > 3 && b[5]! < 64) || startsWith(b, 'true')],
  ['model', 'a 3D model', (b) => startsWith(b, 'glTF') || startsWith(b, 'Kaydara FBX Binary') || startsWith(b, 'ply\n') || startsWith(b, 'ply\r') || startsWith(b, 'VOX ')],
  ['hdf5', 'an HDF5 file', (b) => startsWith(b, [0x89, 0x48, 0x44, 0x46]) || startsWith(b, 'MATLAB 5.0') || startsWith(b, 'MATLAB 7') || startsWith(b, 'CDF\x05') || startsWith(b, 'CDF\x01') || startsWith(b, 'CDF\x02')],
  ['arrow', 'an Arrow table', (b) => startsWith(b, 'ARROW1') || startsWith(b, 'FEA1')],
  ['avro', 'an Avro file', (b) => startsWith(b, 'Obj\x01')],
  ['fits', 'an astronomy image', (b) => startsWith(b, 'SIMPLE  =')],
  ['nifti', 'a brain scan', (b) => startsWith(b, 'n+1\0', 344) || startsWith(b, 'n+2\0', 4)],
  ['mobi', 'a Kindle book', (b) => startsWith(b, 'BOOKMOBI', 60) || startsWith(b, 'TEXtREAd', 60)],
  ['design', 'a Blender scene', (b) => startsWith(b, 'BLENDER')],
  ['design', 'an EPS drawing', (b) => startsWith(b, '%!PS') || startsWith(b, [0xc5, 0xd0, 0xd3, 0xc6])],
  ['design', 'a design file', (b) => startsWith(b, 'fig-kiwi') || startsWith(b, [0x00, 0xff, 0x4b, 0x41]) || startsWith(b, 'CSFCHUNK')],
  ['shp', 'a shapefile', (b) => startsWith(b, [0, 0, 0x27, 0x0a])],
  ['pointcloud', 'a point cloud', (b) => startsWith(b, 'LASF') || startsWith(b, '# .PCD')],
  ['bytecode', 'compiled bytecode', (b) => startsWith(b, 'dex\n') || startsWith(b, '\x1bLua') || (b[2] === 0x0d && b[3] === 0x0a && b[1]! >= 0x0c && b[1]! <= 0x0f && !startsWith(b, [0x0a, 0x0d, 0x0d, 0x0a]))],
  ['rom', 'a game cartridge', (b) => startsWith(b, 'NES\x1a') || startsWith(b, [0xce, 0xed, 0x66, 0x66], 0x104) || startsWith(b, [0x24, 0xff, 0xae, 0x51], 4) || startsWith(b, [0x80, 0x37, 0x12, 0x40])],
  ['disk', 'a disk image', (b) => startsWith(b, 'QFI\xfb') || startsWith(b, 'KDMV') || startsWith(b, 'vhdxfile') || startsWith(b, 'conectix')],
  ['video', 'an MPEG video', (b) => startsWith(b, [0, 0, 1, 0xba]) || startsWith(b, 'FLV\x01') || startsWith(b, [0x30, 0x26, 0xb2, 0x75]) || (b[0] === 0x47 && b[188] === 0x47 && b[376] === 0x47)],
  ['audio', 'a sound recording', (b) => startsWith(b, 'caff') || startsWith(b, '#!AMR')],
  ['cert', 'a Java keystore', (b) => startsWith(b, [0xfe, 0xed, 0xfe, 0xed])],
  ['wasm', 'a WebAssembly module', (b) => startsWith(b, [0, 0x61, 0x73, 0x6d])],
  ['class', 'a Java class', (b) => startsWith(b, [0xca, 0xfe, 0xba, 0xbe]) && b[6]! === 0 && b[7]! >= 45],
  ['exe', 'a Mac program', (b) => startsWith(b, [0xcf, 0xfa, 0xed, 0xfe]) || startsWith(b, [0xce, 0xfa, 0xed, 0xfe]) || startsWith(b, [0xca, 0xfe, 0xba, 0xbe])],
  ['exe', 'a Linux program', (b) => startsWith(b, [0x7f, 0x45, 0x4c, 0x46])],
  ['exe', 'a Windows program', (b) => startsWith(b, 'MZ') && b.length > 0x40],
  ['pcap', 'a network capture', (b) => startsWith(b, [0xd4, 0xc3, 0xb2, 0xa1]) || startsWith(b, [0xa1, 0xb2, 0xc3, 0xd4]) || startsWith(b, [0x4d, 0x3c, 0xb2, 0xa1]) || startsWith(b, [0x0a, 0x0d, 0x0d, 0x0a])],
  ['shortcut', 'a Windows shortcut', (b) => startsWith(b, [0x4c, 0, 0, 0, 1, 0x14, 2, 0])],
  ['plist', 'a property list', (b) => startsWith(b, 'bplist')],
  ['archive', 'a RAR archive', (b) => startsWith(b, 'Rar!')],
  ['archive', 'a 7-Zip archive', (b) => startsWith(b, [0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c])],
  ['archive', 'a gzip archive', (b) => startsWith(b, [0x1f, 0x8b])],
  ['archive', 'a bzip2 archive', (b) => startsWith(b, 'BZh')],
  ['archive', 'an xz archive', (b) => startsWith(b, [0xfd, 0x37, 0x7a, 0x58, 0x5a])],
  ['archive', 'a Zstandard archive', (b) => startsWith(b, [0x28, 0xb5, 0x2f, 0xfd])],
  ['archive', 'an LZ4 archive', (b) => startsWith(b, [0x04, 0x22, 0x4d, 0x18])],
  ['archive', 'a Cabinet archive', (b) => startsWith(b, 'MSCF')],
  ['archive', 'a Unix package', (b) => startsWith(b, '!<arch>') || startsWith(b, [0xed, 0xab, 0xee, 0xdb]) || startsWith(b, 'xar!') || startsWith(b, 'Cr24')],
  ['archive', 'a tar archive', (b) => startsWith(b, 'ustar', 257)],
  ['rtf', 'a rich text document', (b) => startsWith(b, '{\\rtf')],
  ['image', 'an icon', (b) => (startsWith(b, [0, 0, 1, 0]) || startsWith(b, [0, 0, 2, 0])) && b[4]! > 0 && b[5] === 0],
  ['image', 'a BMP image', (b) => startsWith(b, 'BM') && b[6] === 0 && b[7] === 0 && b[8] === 0],
  ['audio', 'an MP3 recording', (b) => b[0] === 0xff && (b[1]! & 0xe0) === 0xe0 && (b[1]! & 0x06) !== 0 && (b[2]! & 0xf0) !== 0xf0],
  ['audio', 'an AAC recording', (b) => b[0] === 0xff && (b[1]! & 0xf6) === 0xf0],
];

/** Zip and OLE are containers: these extensions are honest names for them. */
const ZIP_FAMILY = new Set(['docx', 'pptx', 'sheet', 'odt', 'odp', 'epub', 'iwork', 'comic', 'archive', 'geo', 'model', 'npy', 'design', 'lottie', 'cad']);
const OLE_FAMILY = new Set(['doc', 'ppt', 'sheet', 'msg']);

function insideZip(b: Uint8Array): string {
  const has = (s: string) => indexOf(b, s) >= 0;
  if (has('mimetypeapplication/epub+zip')) return 'epub';
  if (has('mimetypeapplication/vnd.oasis.opendocument.text')) return 'odt';
  if (has('mimetypeapplication/vnd.oasis.opendocument.presentation')) return 'odp';
  if (has('mimetypeapplication/vnd.oasis.opendocument.spreadsheet')) return 'sheet';
  if (has('word/document.xml') || has('word/_rels')) return 'docx';
  if (has('ppt/presentation.xml') || has('ppt/slides')) return 'pptx';
  if (has('xl/workbook') || has('xl/worksheets')) return 'sheet';
  if (has('3D/3dmodel.model')) return 'model';
  if (has('Index/Document.iwa') || has('Index/Slide')) return 'iwork';
  return 'archive';
}

export function looksText(b: Uint8Array): boolean {
  if (!b.length) return false;
  if (startsWith(b, [0xff, 0xfe]) || startsWith(b, [0xfe, 0xff]) || startsWith(b, [0xef, 0xbb, 0xbf])) return true;
  let odd = 0;
  for (const v of b) {
    if (v === 0) return false;
    if (v < 32 && v !== 9 && v !== 10 && v !== 13 && v !== 12 && v !== 27) odd++;
  }
  if (odd / b.length > 0.02) return false;
  try {
    // A slice can end halfway through a character, so decode as a stream.
    new TextDecoder('utf-8', { fatal: true }).decode(b, { stream: true });
    return true;
  } catch {
    let high = 0;
    for (const v of b) if (v > 127) high++;
    return high / b.length < 0.2;
  }
}

function textKind(b: Uint8Array): string {
  const s = new TextDecoder().decode(b.subarray(0, 8192)).replace(/^\uFEFF/, '').trimStart();
  if (/^-----BEGIN [A-Z0-9 ]+-----/.test(s)) return 'cert';
  if (/^<\?xml[\s\S]*<!DOCTYPE plist|^<!DOCTYPE plist|^<plist/.test(s)) return 'plist';
  if (/^(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*)*(<!DOCTYPE svg[^>]*>\s*)?<svg[\s>]/i.test(s)) return 'svg';
  if (/<FictionBook[\s>]/.test(s)) return 'fb2';
  if (/<gpx[\s>]|<kml[\s>]/.test(s)) return 'geo';
  if (/^(<!DOCTYPE html|<html|<head|<body)/i.test(s)) return 'html';
  if (/^<\?xml/.test(s)) return 'xml';
  if (/^BEGIN:VCARD/i.test(s)) return 'vcf';
  if (/^BEGIN:VCALENDAR/i.test(s)) return 'ics';
  if (/^WEBVTT/.test(s)) return 'subtitles';
  if (/^From \S+ .*\d{4}\r?\n/.test(s)) return 'mbox';
  if (/^(Received|Return-Path|Delivered-To|MIME-Version|Message-ID|DKIM-Signature|X-[\w-]+): /i.test(s) && /\r?\n(From|Subject|To): /i.test(s)) return 'eml';
  if (/^d\d+:/.test(s) && /announce|infod/.test(s)) return 'torrent';
  if (/^ISO-10303-21;/.test(s)) return 'cad';
  if (/^\s*0\r?\n\s*SECTION\r?\n/.test(s)) return 'dxf';
  if (/^(diff --git|--- .*\r?\n\+\+\+ |Index: )/.test(s)) return 'diff';
  if (/^\s*[[{]/.test(s)) {
    if (/"type"\s*:\s*"excalidraw"/.test(s)) return 'excalidraw';
    if (/"layers"\s*:/.test(s) && /"(fr|op)"\s*:/.test(s) && /"v"\s*:\s*"/.test(s)) return 'lottie';
    if (/"nbformat"|"cell_type"/.test(s)) return 'ipynb';
    if (/"type"\s*:\s*"(FeatureCollection|Feature|Topology)"/.test(s)) return 'geo';
    if (/^\s*(\{\s*("|\})|\[\s*(["{[\d\]-]|true|false|null))/.test(s)) return 'json';
  }
  if (/^#!/.test(s)) return 'code';
  return 'text';
}

const SAID: Record<string, string | undefined> = { text: 'plain text', code: 'a script', html: 'a web page', xml: 'XML', eml: 'an email', cert: 'a key or certificate' };

/** Endings with two meanings, and what they mean when the contents are text. */
const SHARED: Record<string, string | undefined> = { __proto__: null as never, ts: 'code', vhd: 'code', key: 'text' };

/** Identifies a file from its first bytes, then its name. `head` should be 64 KB or more. */
export function detect(name: string, head: Uint8Array, tail: Uint8Array = new Uint8Array()): Detected {
  const ext = extOf(name);
  const text = looksText(head.subarray(0, 65536));
  const claimed = text && SHARED[ext] ? format(SHARED[ext]) : byExt.get(ext);
  if (!head.length) return { format: format('empty'), ext };

  // PDF allows junk before its header, but only believe that when the name agrees.
  if (claimed?.id === 'pdf' && indexOf(head, '%PDF-', 0, 1024) >= 0) return { format: claimed, ext };

  if (startsWith(head, 'PK\x03\x04') || startsWith(head, 'PK\x05\x06')) {
    const both = new Uint8Array(head.length + tail.length);
    both.set(head);
    both.set(tail, head.length);
    const inner = insideZip(both);
    if (ext === 'numbers' && inner === 'iwork') return { format: claimed!, ext };
    if (claimed && ZIP_FAMILY.has(claimed.id) && (inner === 'archive' || inner === claimed.id)) return { format: claimed, ext };
    return { format: format(inner), ext, mismatch: claimed && !ZIP_FAMILY.has(claimed.id) ? 'a zip archive' : undefined };
  }
  if (startsWith(head, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])) {
    if (claimed && OLE_FAMILY.has(claimed.id)) return { format: claimed, ext };
    return { format: format('ole'), ext, mismatch: claimed ? 'an old Office container' : undefined };
  }

  for (const [id, said, test] of MAGIC) {
    if (!test(head)) continue;
    // Raw photos and comics share a wrapper with plainer formats.
    if (claimed?.id === 'raw' && id === 'tiff') return { format: claimed, ext };
    if (claimed?.id === 'comic' && id === 'archive') return { format: claimed, ext };
    if (claimed?.id === 'design' && (id === 'pdf' || id === 'sqlite')) return { format: claimed, ext };
    if (id === 'archive' && said.includes('gzip') && ['nbt', 'nifti', 'design'].includes(claimed?.id ?? '')) return { format: claimed!, ext };
    if (ext === 'pdb' && id === 'mobi') return { format: format(id), ext };
    if (id === 'archive' && said.includes('Zstandard') && claimed?.id === 'design') return { format: claimed, ext };
    if (claimed?.id === 'audio' && id === 'video') return { format: claimed, ext };
    if (claimed?.id === 'image' && id === 'heic') return { format: format(id), ext };
    // Two-byte signatures can occur in ordinary text.
    if (text && ['MP3', 'BMP', 'AAC'].some((x) => said.includes(x))) continue;
    if (text && said === 'a Windows program') continue;
    const wrong = claimed && claimed.id !== id && !(id === 'exe' && !ext);
    return { format: format(id), ext, mismatch: wrong ? said : undefined };
  }

  if (text) {
    const kind = textKind(head);
    if (claimed) {
      const binaryOnly = new Set(['image', 'heic', 'tiff', 'raw', 'psd', 'video', 'audio', 'pdf', 'exe', 'archive', 'sqlite', 'parquet', 'wasm', 'class', 'midi', 'docx', 'pptx', 'font', 'dicom', 'comic', 'epub', 'iwork', 'npy', 'pcap', 'doc', 'ppt', 'msg', 'safetensors']);
      if (binaryOnly.has(claimed.id)) return { format: format(kind), ext, mismatch: SAID[kind] ?? format(kind).name };
      // A specific name beats a generic guess, and a specific guess beats a generic name.
      if (kind === 'text' || kind === 'code' || kind === 'json' || kind === 'xml' || !['text', 'json', 'xml'].includes(claimed.id)) return { format: claimed, ext };
    }
    return { format: format(kind), ext };
  }

  // No signature: trust names whose formats have none, otherwise call it unknown.
  const unsigned = new Set(['model', 'pixmap', 'pickle', 'msgpack', 'torrent', 'cert', 'sheet', 'archive', 'audio', 'video', 'plist', 'dicom', 'text', 'csv', 'mbox', 'eml', 'nbt', 'rom', 'disk', 'design', 'molecule', 'pointcloud', 'mobi', 'arrow']);
  if (claimed && unsigned.has(claimed.id)) return { format: claimed, ext };
  if (head[0] === 0x80 && head[1]! >= 2 && head[1]! <= 5) return { format: format('pickle'), ext };
  if (head[0] === 0x30 && (head[1] === 0x82 || head[1] === 0x81)) return { format: format('cert'), ext };
  if (startsWith(head, 'd8:announce') || startsWith(head, 'd4:info')) return { format: format('torrent'), ext };
  return { format: format('binary'), ext, mismatch: claimed && claimed.id !== 'code' ? 'data in no format we recognise' : undefined };
}
