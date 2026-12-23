import { latin, Reader } from './data-bin';

// Headers of game cartridges, and their tile graphics.

export interface Rom { system: string; title: string; rows: [string, string][]; warn: string[]; tiles?: { at: number; size: number; what: string; kind: 'nes' | 'gb' | 'gba' }; icon?: { rgba: Uint8ClampedArray; w: number; h: number }; titles?: [string, string][] }
const clean = (b: Uint8Array) => latin(b).replace(/\0[\s\S]*$/, '').replace(/[^\x20-\x7e]/g, '').trim();
const kb = (n: number) => (n >= 1024 ? `${n / 1024} MB` : `${n} KB`);

const MAPPER: Record<number, string> = { 0: 'NROM', 1: 'MMC1', 2: 'UxROM', 3: 'CNROM', 4: 'MMC3', 5: 'MMC5', 7: 'AxROM', 9: 'MMC2', 10: 'MMC4', 11: 'Color Dreams', 19: 'Namco 129 or 163', 24: 'VRC6', 26: 'VRC6', 66: 'GxROM', 69: 'Sunsoft FME-7', 71: 'Camerica', 85: 'VRC7', 206: 'DxROM' };
function nes(b: Uint8Array): Rom {
  const f6 = b[6]!, f7 = b[7]!, two = (f7 & 12) === 8;
  const map = (f6 >> 4) | (f7 & 0xf0) | (two ? (b[8]! & 15) << 8 : 0);
  const prg = (b[4]! | (two ? (b[9]! & 15) << 8 : 0)) * 16, chr = (b[5]! | (two ? (b[9]! >> 4) << 8 : 0)) * 8, at = 16 + (f6 & 4 ? 512 : 0) + prg * 1024;
  const warn = at + chr * 1024 > b.length ? ['The file is shorter than its header says, so part of the game is missing.'] : [];
  return { system: 'Nintendo Entertainment System', title: '', warn, rows: [['Header', two ? 'NES 2.0' : 'iNES'], ['Program', kb(prg)], ['Graphics', chr ? kb(chr) : 'Made by the program while it runs'], ['Board', `${map}${MAPPER[map] ? ` (${MAPPER[map]})` : ''}`], ['Picture layout', f6 & 8 ? 'Four screens' : f6 & 1 ? 'Side by side' : 'One above the other'], ['Saves games', f6 & 2 ? 'Yes, with a battery' : 'No'], ['Television', two ? ['NTSC', 'PAL', 'Both', 'Dendy'][b[12]! & 3]! : b[9]! & 1 ? 'PAL' : '']], tiles: chr && !warn.length ? { at, size: chr * 1024, what: 'Graphics memory', kind: 'nes' } : { at: 16, size: Math.min(b.length - 16, prg * 1024), what: 'Whole program', kind: 'nes' } };
}

const CART: Record<number, string> = { 0: 'ROM only', 1: 'MBC1', 2: 'MBC1 with memory', 3: 'MBC1 with memory and battery', 5: 'MBC2', 6: 'MBC2 with battery', 0xf: 'MBC3 with clock and battery', 0x10: 'MBC3 with clock, memory and battery', 0x11: 'MBC3', 0x12: 'MBC3 with memory', 0x13: 'MBC3 with memory and battery', 0x19: 'MBC5', 0x1a: 'MBC5 with memory', 0x1b: 'MBC5 with memory and battery', 0x1c: 'MBC5 with rumble', 0x1e: 'MBC5 with rumble, memory and battery', 0x20: 'MBC6', 0x22: 'MBC7 with motion sensor', 0xfc: 'Camera', 0xff: 'HuC1' };
function gb(b: Uint8Array): Rom {
  const c = b[0x143]!, color = c === 0x80 || c === 0xc0;
  let x = 0, sum = 0;
  for (let i = 0x134; i <= 0x14c; i++) x = (x - b[i]! - 1) & 255;
  for (let i = 0; i < b.length; i++) if (i !== 0x14e && i !== 0x14f) sum = (sum + b[i]!) & 0xffff;
  const rom = 32 << b[0x148]!, warn: string[] = [];
  if (x !== b[0x14d]) warn.push('The header checksum is wrong, so a real console would refuse to start this game.');
  if (b[0x148]! < 9 && rom * 1024 > b.length) warn.push('The file is shorter than its header says, so part of the game is missing.');
  return { system: color ? 'Game Boy Color' : 'Game Boy', title: clean(b.subarray(0x134, color ? 0x143 : 0x144)), warn, rows: [['Works on', c === 0xc0 ? 'Game Boy Color only' : c === 0x80 ? 'Game Boy and Game Boy Color' : 'Game Boy'], ['Super Game Boy extras', b[0x146] === 3 ? 'Yes' : ''], ['Board', CART[b[0x147]!] ?? `type 0x${b[0x147]!.toString(16)}`], ['Game size', b[0x148]! < 9 ? kb(rom) : ''], ['Save memory', ['None', '2 KB', '8 KB', '32 KB', '128 KB', '64 KB'][b[0x149]!] ?? ''], ['Sold in', b[0x14a] ? 'Outside Japan' : 'Japan'], ['Version', String(b[0x14c])], ['Header checksum', x === b[0x14d] ? 'Correct' : 'Wrong'], ['Whole checksum', sum === ((b[0x14e]! << 8) | b[0x14f]!) ? 'Correct' : 'Wrong. Consoles ignore this one']], tiles: { at: 0, size: b.length, what: 'Whole cartridge', kind: 'gb' } };
}
function gba(b: Uint8Array): Rom {
  let x = 0;
  for (let i = 0xa0; i < 0xbd; i++) x = (x - b[i]!) & 255;
  x = (x - 0x19) & 255;
  const save = /EEPROM_V|SRAM_V|SRAM_F_V|FLASH_V|FLASH512_V|FLASH1M_V/.exec(latin(b.subarray(0, 16 << 20)))?.[0] ?? '';
  return { system: 'Game Boy Advance', title: clean(b.subarray(0xa0, 0xac)), warn: x === b[0xbd] ? [] : ['The header checksum is wrong, so a real console would refuse to start this game.'], rows: [['Game code', clean(b.subarray(0xac, 0xb0))], ['Maker code', clean(b.subarray(0xb0, 0xb2))], ['Version', String(b[0xbc])], ['Save memory', save.replace(/_.*$/, '')], ['Header checksum', x === b[0xbd] ? 'Correct' : 'Wrong']], tiles: { at: 0, size: b.length, what: 'Whole cartridge', kind: 'gba' } };
}
function snes(b: Uint8Array): Rom {
  const skip = b.length % 1024 === 512 ? 512 : 0;
  const score = (o: number) => { if (o + 64 > b.length) return -1; let s = 0; const r = new Reader(b).seek(o + 28), c = r.u16(), k = r.u16(); if ((c ^ k) === 0xffff) s += 8; if (b.subarray(o, o + 21).every((v) => v >= 32 && v < 127)) s += 4; if ((b[o + 21]! & 0xe0) === 0x20) s += 2; const v = new Reader(b).seek(o + 60).u16(); if (v >= 0x8000) s += 2; return s; };
  const best = ([[0x7fc0, 'LoROM'], [0xffc0, 'HiROM'], [0x40ffc0, 'ExHiROM']] as [number, string][]).map(([o, n]) => ({ o: o + skip, n, s: score(o + skip) })).sort((x, y) => y.s - x.s)[0]!;
  if (best.s < 6) throw new Error('No Super Nintendo header was found in this file.');
  const o = best.o, land = ['Japan', 'North America', 'Europe', 'Scandinavia', 'Finland', 'Denmark', 'France', 'Netherlands', 'Spain', 'Germany', 'Italy', 'China', '', 'South Korea', 'Worldwide', 'Canada', 'Brazil', 'Australia'][b[o + 25]!] ?? '';
  const r = new Reader(b).seek(o + 28), c = r.u16(), k = r.u16();
  return { system: 'Super Nintendo', title: clean(b.subarray(o, o + 21)), warn: [], rows: [['Layout', `${best.n}${b[o + 21]! & 16 ? ', fast' : ''}`], ['Game size', b[o + 23]! < 16 ? kb(1 << b[o + 23]!) : ''], ['Save memory', b[o + 24] && b[o + 24]! < 12 ? kb(1 << b[o + 24]!) : 'None'], ['Sold in', land], ['Version', `1.${b[o + 27]}`], ['Copier header', skip ? 'Yes, 512 extra bytes' : ''], ['Checksum pair', (c ^ k) === 0xffff ? 'Matches' : 'Does not match']] };
}
function n64(b: Uint8Array): Rom {
  const h = b.slice(0, 64), order = h[0] === 0x37 ? 'Byte-swapped (.v64)' : h[0] === 0x40 ? 'Little-endian (.n64)' : 'Big-endian (.z64)';
  if (h[0] === 0x37) for (let i = 0; i < 64; i += 2) [h[i], h[i + 1]] = [h[i + 1]!, h[i]!];
  if (h[0] === 0x40) for (let i = 0; i < 64; i += 4) h.subarray(i, i + 4).reverse();
  const land: Record<string, string> = { E: 'North America', J: 'Japan', P: 'Europe', D: 'Germany', F: 'France', U: 'Australia', I: 'Italy', S: 'Spain' };
  const r = new Reader(h, false).seek(16);
  return { system: 'Nintendo 64', title: clean(h.subarray(32, 52)), warn: [], rows: [['Byte order', order], ['Game code', clean(h.subarray(59, 63))], ['Sold in', land[String.fromCharCode(h[62]!)] ?? ''], ['Version', `1.${h[63]}`], ['Check codes', `${r.u32().toString(16).padStart(8, '0')} ${r.u32().toString(16).padStart(8, '0')}`.toUpperCase()]] };
}
function crc16(b: Uint8Array) { let c = 0xffff; for (const v of b) { c ^= v; for (let i = 0; i < 8; i++) c = c & 1 ? (c >> 1) ^ 0xa001 : c >> 1; } return c; }
function nds(b: Uint8Array): Rom {
  const r = new Reader(b), at = r.seek(0x68).u32(), ok = crc16(b.subarray(0, 0x15e)) === r.seek(0x15e).u16();
  const size = r.seek(0x80).u32();
  const rom: Rom = { system: b[0x12] === 3 ? 'Nintendo DSi' : 'Nintendo DS', title: clean(b.subarray(0, 12)), warn: size > b.length ? ['The file is shorter than its header says, so part of the game is missing.'] : [], rows: [['Game code', clean(b.subarray(12, 16))], ['Maker code', clean(b.subarray(16, 18))], ['Works on', { 0: 'Nintendo DS', 2: 'Nintendo DS and DSi', 3: 'Nintendo DSi only' }[b[0x12]!] ?? ''], ['Card size', b[0x14]! < 14 ? kb(128 << b[0x14]!) : ''], ['Used', `${Math.round(size / 1024).toLocaleString('en')} KB`], ['Version', String(b[0x1e])], ['Header checksum', ok ? 'Correct' : 'Wrong']] };
  if (at && at + 0x840 <= b.length) {
    const px = new Uint8ClampedArray(32 * 32 * 4);
    for (let i = 0; i < 1024; i++) {
      const tx = i & 31, ty = i >> 5, o = at + 0x20 + ((ty >> 3) * 4 + (tx >> 3)) * 32 + (ty & 7) * 4 + ((tx & 7) >> 1), v = tx & 1 ? b[o]! >> 4 : b[o]! & 15, c = r.seek(at + 0x220 + v * 2).u16();
      px.set([(c & 31) * 8.23, ((c >> 5) & 31) * 8.23, ((c >> 10) & 31) * 8.23, v ? 255 : 0], i * 4);
    }
    rom.icon = { rgba: px, w: 32, h: 32 };
    rom.titles = ['Japanese', 'English', 'French', 'German', 'Italian', 'Spanish'].map((l, i): [string, string] => [l, new TextDecoder('utf-16le').decode(b.subarray(at + 0x240 + i * 256, at + 0x340 + i * 256)).replace(/\0[\s\S]*$/, '').replace(/\n/g, ', ')]).filter(([, v]) => v);
  }
  return rom;
}

export function readRom(b: Uint8Array, ext: string): Rom {
  if (b.length < 0x150) throw new Error('This file is too short to be a game cartridge.');
  const is = (at: number, ...v: number[]) => v.every((x, i) => b[at + i] === x);
  if (is(0, 0x4e, 0x45, 0x53, 0x1a)) return nes(b);
  if (is(0x104, 0xce, 0xed, 0x66, 0x66)) return gb(b);
  if (is(4, 0x24, 0xff, 0xae, 0x51)) return gba(b);
  if (is(0, 0x80, 0x37, 0x12, 0x40) || is(0, 0x37, 0x80, 0x40, 0x12) || is(0, 0x40, 0x12, 0x37, 0x80)) return n64(b);
  if (is(0xc0, 0x24, 0xff, 0xae, 0x51) && b.length > 0x200) return nds(b);
  if (ext === 'sfc' || ext === 'smc') return snes(b);
  throw new Error('The header of this cartridge is missing or damaged.');
}

export const TILE = { nes: 16, gb: 16, gba: 32 };
/** Draws tiles in rows of `cols`, as grey levels from 0 to the most the format has. */
export function drawTiles(b: Uint8Array, at: number, n: number, cols: number, kind: keyof typeof TILE, shades: number[][]): { rgba: Uint8ClampedArray; w: number; h: number } {
  const w = cols * 8, h = Math.ceil(n / cols) * 8, px = new Uint8ClampedArray(w * h * 4), each = TILE[kind];
  for (let t = 0; t < n; t++) for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) {
    const o = at + t * each, s = 7 - x;
    const v = kind === 'gba' ? ((b[o + y * 4 + (x >> 1)] ?? 0) >> (x & 1 ? 4 : 0)) & 15 : kind === 'nes' ? (((b[o + y] ?? 0) >> s) & 1) | ((((b[o + y + 8] ?? 0) >> s) & 1) << 1) : (((b[o + y * 2] ?? 0) >> s) & 1) | ((((b[o + y * 2 + 1] ?? 0) >> s) & 1) << 1);
    const c = shades[v]!, p = ((Math.floor(t / cols) * 8 + y) * w + (t % cols) * 8 + x) * 4;
    px[p] = c[0]!; px[p + 1] = c[1]!; px[p + 2] = c[2]!; px[p + 3] = 255;
  }
  return { rgba: px, w, h };
}
