import { cstrAt, hexs, latin, Reader, utf16, utf8, when, zstr } from './data-bin';
import { inflate } from './unpack';

// Disk images: the container, the partition table and the name of each file system.

/** Reads bytes of the disk as a computer would see it. */
export type Read = (at: number, n: number) => Promise<Uint8Array>;
export interface Part { label: string; at: number; size: number; kind: string; fs: string; name: string; rows: [string, string][]; open?: () => Promise<Blob> }
export interface Disk { format: string; size: number; rows: [string, string][]; read: Read | null; why?: string; raw: boolean; parts?: Part[] }

const slice = async (f: Blob, at: number, n: number) => new Uint8Array(await f.slice(at, at + n).arrayBuffer());
const guid = (b: Uint8Array) => { const h = (a: number, z: number, back = false) => hexs(back ? b.slice(a, z).reverse() : b.subarray(a, z)); return `${h(0, 4, true)}-${h(4, 6, true)}-${h(6, 8, true)}-${h(8, 10)}-${h(10, 16)}`.toUpperCase(); };
const BAD = 'The header of this disk image is damaged.';

/** Reads through a map from guest blocks to places in the file. -1 means the block was never written. */
let missing = false;
/** Whether any block that was asked for lies past the end of the file. */
export const cutShort = () => missing;
function mapped(f: Blob, size: number, block: number, find: (i: number) => Promise<number> | number): Read {
  missing = false;
  return async (at, n) => {
    const out = new Uint8Array(Math.max(0, Math.min(n, size - at)));
    for (let p = 0; p < out.length;) {
      const i = Math.floor((at + p) / block), o = (at + p) % block, take = Math.min(block - o, out.length - p), to = await find(i);
      if (to + o + take > f.size) missing = true;
      if (to >= 0) out.set(await slice(f, to + o, take), p);
      p += take;
    }
    return out;
  };
}

export async function container(f: Blob): Promise<Disk> {
  const head = await slice(f, 0, 4096), r = new Reader(head, false), sig = latin(head.subarray(0, 8));
  const foot = f.size >= 512 ? await slice(f, f.size - 512, 512) : new Uint8Array(512);
  if (sig.startsWith('QFI\xfb')) {
    const v = r.seek(4).u32(), back = r.n64(), backN = r.u32(), bits = r.u32(), size = r.n64(), crypt = r.u32(), l1n = r.u32(), l1 = r.n64();
    r.seek(60);
    const snaps = r.u32();
    if (v < 2 || v > 3 || bits < 9 || bits > 21) throw new Error(BAD);
    const cs = 2 ** bits, per = cs / 8, l2 = new Map<number, Promise<Uint8Array>>();
    const table = slice(f, l1, Math.min(l1n, 1 << 20) * 8);
    const read = mapped(f, size, cs, async (i) => {
      const t = new Reader(await table, false), k = Math.floor(i / per);
      if (k * 8 + 8 > t.b.length) return -1;
      const o = Number(t.seek(k * 8).u64() & 0x00fffffffffffe00n);
      if (!o) return -1;
      if (!l2.has(o)) { if (l2.size > 64) l2.clear(); l2.set(o, slice(f, o, cs)); }
      const e = new Reader(await l2.get(o)!, false).seek((i % per) * 8).u64();
      if (e >> 62n & 1n) { throw new Error('This disk image is compressed inside, so its partitions cannot be read here.'); }
      const at = Number(e & 0x00fffffffffffe00n);
      return at && !(e & 1n) ? at : -1;
    });
    return { format: `QEMU disk (qcow2, version ${v})`, size, raw: false, read: crypt ? null : read, why: crypt ? 'This disk image is encrypted.' : '', rows: [['Cluster size', `${cs / 1024} KB`], ['Built on top of', back ? utf8(await slice(f, back, Math.min(backN, 1023))) : ''], ['Encryption', ['', 'AES', 'LUKS'][crypt] ?? 'Yes'], ['Snapshots', snaps ? String(snaps) : '']] };
  }
  if (sig.startsWith('KDMV')) {
    r.le = true;
    const v = r.seek(4).u32(), flags = r.u32(), cap = r.n64(), grain = r.n64(), descAt = r.n64(), descN = r.n64(), per = r.u32();
    r.n64();
    const gd = r.u64(), desc = descAt ? zstr(await slice(f, descAt * 512, Math.min(descN * 512, 20480))) : '';
    if (!grain || !per) throw new Error(BAD);
    const gds = gd === 0xffffffffffffffffn ? null : slice(f, Number(gd) * 512, Math.ceil(cap / grain / per) * 4), gts = new Map<number, Promise<Uint8Array>>();
    const zip = !!(flags & 0x10000);
    const read = !gds || zip ? null : mapped(f, cap * 512, grain * 512, async (i) => {
      const o = new Reader(await gds).seek(Math.floor(i / per) * 4).u32();
      if (!o) return -1;
      if (!gts.has(o)) { if (gts.size > 64) gts.clear(); gts.set(o, slice(f, o * 512, per * 4)); }
      const e = new Reader(await gts.get(o)!).seek((i % per) * 4).u32();
      return e > 1 ? e * 512 : -1;
    });
    return { format: `VMware disk (version ${v})`, size: cap * 512, raw: false, read, why: zip ? 'This disk image is compressed for sending, so its partitions cannot be read here.' : '', rows: vmdk(desc) };
  }
  if (/^# Disk DescriptorFile/i.test(latin(head))) {
    const text = utf8(await slice(f, 0, Math.min(f.size, 65536)));
    const n = [...text.matchAll(/^(?:RW|RDONLY|NOACCESS)\s+(\d+)\s+/gm)].reduce((s, m) => s + +m[1]!, 0);
    return { format: 'VMware disk description', size: n * 512, raw: false, read: null, why: 'This file only describes the disk. The data is in the files it names.', rows: [...vmdk(text), ...[...text.matchAll(/^(?:RW|RDONLY|NOACCESS)\s+\d+\s+\w+\s+"([^"]+)"/gm)].map((m): [string, string] => ['Data file', m[1]!])] };
  }
  if (sig === 'vhdxfile') {
    const by = utf16(head.subarray(8, 520));
    let size = 0, block = 0, sector = 0, kind = '';
    try {
      const rt = new Reader(await slice(f, 192 * 1024, 65536)).seek(8), n = rt.u32();
      rt.u32();
      for (let i = 0; i < Math.min(n, 100); i++) {
        const g = guid(rt.bytes(16)), at = rt.n64();
        rt.u32(); rt.u32();
        if (g !== '8B7CA206-4790-4B9A-B8FE-575F050F886E') continue;
        const m = new Reader(await slice(f, at, 1 << 20)).seek(10), c = m.u16();
        m.skip(20);
        for (let k = 0; k < Math.min(c, 100); k++) {
          const id = guid(m.bytes(16)), o = m.u32();
          m.skip(12);
          const p = m.p;
          m.seek(o);
          if (id === '2FA54224-CD1B-4876-B211-5DBED83BF4B8') size = m.n64();
          if (id === 'CAA16737-FA36-4D43-B3B6-33F0AA44E76B') { block = m.u32(); kind = m.u32() & 2 ? 'Changes on top of another disk' : 'Complete disk'; }
          if (id === '8141BF1D-A96F-4709-BA47-F233A8FAAB5F') sector = m.u32();
          m.seek(p);
        }
      }
    } catch { throw new Error(BAD); }
    return { format: 'Hyper-V disk (VHDX)', size, raw: false, read: null, why: 'Partitions inside a VHDX file are not read here.', rows: [['Made with', by], ['Kind', kind], ['Block size', block ? `${block / 1048576} MB` : ''], ['Sector size', sector ? `${sector} bytes` : '']] };
  }
  const vhd = latin(foot.subarray(0, 8)) === 'conectix' ? foot : sig === 'conectix' ? head.subarray(0, 512) : null;
  if (vhd) {
    const q = new Reader(vhd, false).seek(16), data = q.u64(), made = q.u32(), app = q.ascii(4), av = q.u32();
    q.u32(); q.n64();
    const size = q.n64();
    q.u32();
    const type = q.u32(), rows: [string, string][] = [['Kind', { 2: 'Full size', 3: 'Grows as needed', 4: 'Changes on top of another disk' }[type] ?? ''], ['Made', when((made + 946684800) * 1000)], ['Made with', `${{ 'vpc ': 'Virtual PC', 'vs  ': 'Virtual Server', 'win ': 'Windows', vbox: 'VirtualBox', 'qemu': 'QEMU' }[app] ?? app.trim()} ${av >>> 16}.${av & 0xffff}`], ['Id', guid(vhd.slice(68, 84))]];
    if (type === 2) return { format: 'Virtual PC disk (VHD)', size, raw: true, read: (at, n) => slice(f, at, Math.min(n, size - at)), rows };
    const dyn = new Reader(await slice(f, Number(data), 1024), false);
    if (dyn.ascii(8) !== 'cxsparse') throw new Error(BAD);
    const bat = dyn.seek(16).n64();
    dyn.u32();
    const n = dyn.u32(), block = dyn.u32(), map = slice(f, bat, Math.min(n, 1 << 22) * 4), skip = Math.ceil(block / 512 / 8 / 512) * 512;
    if (!block) throw new Error(BAD);
    return { format: 'Virtual PC disk (VHD)', size, raw: false, rows, read: type === 4 ? null : mapped(f, size, block, async (i) => { const e = new Reader(await map, false).seek(i * 4).u32(); return e === 0xffffffff ? -1 : e * 512 + skip; }), why: type === 4 ? 'This image only holds changes. The rest is in another file.' : '' };
  }
  if (r.le = true, r.seek(64).u32() === 0xbeda107f) {
    const v = r.u32();
    r.u32();
    const type = r.u32(), text = (r.seek(84), zstr(r.bytes(256))), blocks = r.seek(340).u32(), data = r.u32();
    r.seek(368);
    const size = r.n64(), block = r.u32();
    r.u32();
    const n = r.u32(), map = slice(f, blocks, Math.min(n, 1 << 24) * 4);
    if (!block || (block & (block - 1))) throw new Error(BAD);
    return { format: `VirtualBox disk (version ${v >>> 16}.${v & 0xffff})`, size, raw: false, rows: [['Kind', { 1: 'Grows as needed', 2: 'Full size', 4: 'Changes on top of another disk' }[type] ?? ''], ['Note', text]], read: mapped(f, size, block, async (i) => { const e = new Reader(await map).seek(i * 4).u32(); return e >= 0xfffffffe ? -1 : data + e * block; }) };
  }
  if (latin(foot.subarray(0, 4)) === 'koly') return dmg(f, foot);
  return { format: 'Plain copy of a disk', size: f.size, raw: true, read: (at, n) => slice(f, at, n), rows: [] };
}
const vmdk = (t: string): [string, string][] => { const g = (k: string) => new RegExp(`^${k}\\s*=\\s*"?([^"\\r\\n]*)`, 'mi').exec(t)?.[1] ?? ''; return [['Kind', { monolithicSparse: 'One file that grows', monolithicFlat: 'One full-size file', streamOptimized: 'Compressed for sending', twoGbMaxExtentSparse: 'Split into 2 GB files' }[g('createType')] ?? g('createType')], ['Built on top of', g('parentFileNameHint')], ['Adapter', g('ddb.adapterType')], ['Tools version', g('ddb.toolsVersion')]]; };

// ---- Apple disk images

const CHUNK: Record<number, string> = { 1: 'none', 0x80000004: 'ADC', 0x80000005: 'zlib', 0x80000006: 'bzip2', 0x80000007: 'LZFSE', 0x80000008: 'LZMA' };
async function dmg(f: Blob, foot: Uint8Array): Promise<Disk> {
  const k = new Reader(foot, false), v = k.seek(4).u32();
  const data = k.seek(24).n64();
  const xmlAt = k.seek(216).n64(), xmlN = k.n64(), sectors = k.seek(492).n64();
  if (!xmlN || xmlAt + xmlN > f.size || xmlN > 100e6) throw new Error('The list of parts in this disk image is missing or damaged.');
  const { parsePlist } = await import('./data-xml');
  const p = parsePlist(utf8(await slice(f, xmlAt, xmlN))), list = p instanceof Map && p.get('resource-fork') instanceof Map ? (p.get('resource-fork') as Map<string, unknown>).get('blkx') : null;
  if (!Array.isArray(list)) throw new Error('The list of parts in this disk image is missing or damaged.');
  const used = new Set<string>(), parts: Part[] = [];
  for (const e of list as Map<string, unknown>[]) {
    const b = e.get('Data');
    if (!(b instanceof Uint8Array) || latin(b.subarray(0, 4)) !== 'mish') continue;
    const r = new Reader(b, false).seek(8), at = r.n64() * 512, size = r.n64() * 512, off = r.n64(), n = r.seek(200).u32(), chunks: { t: number; to: number; n: number; at: number; size: number }[] = [];
    for (let i = 0; i < Math.min(n, 2_000_000) && r.left >= 40; i++) { const t = r.u32(); r.u32(); const c = { t, to: r.n64() * 512, n: r.n64() * 512, at: r.n64() + off + data, size: r.n64() }; if (t === 0xffffffff) break; if (t === 0x7ffffffe) continue; chunks.push(c); if (CHUNK[t] && t !== 1) used.add(CHUNK[t]!); }
    const get = async (c: (typeof chunks)[0]): Promise<Uint8Array> => {
      if (c.t === 0 || c.t === 2) return new Uint8Array(c.n);
      if (c.t === 1) return slice(f, c.at, c.size);
      if (c.t === 0x80000005) return inflate(f.slice(c.at, c.at + c.size), 'deflate', Math.max(c.n, 1));
      throw new Error(`This part is compressed with ${CHUNK[c.t] ?? 'an unknown method'}, which cannot be unpacked here.`);
    };
    const read: Read = async (from, len) => { const out = new Uint8Array(len); for (const c of chunks) if (c.to < from + len && c.to + c.n > from) { const d = await get(c), s = Math.max(from, c.to); out.set(d.subarray(s - c.to, Math.min(c.n, from + len - c.to)), s - from); } return out; };
    const title = String(e.get('CFName') ?? e.get('Name') ?? 'Part'), m = /^(.*?)\s*\((.*?)\s*:\s*\d+\)$/.exec(title);
    const part: Part = { label: (m?.[1] || m?.[2] || title).replace(/^disk image$/i, 'Volume'), at, size, kind: m?.[2] ?? '', fs: '', name: '', rows: [] };
    const can = chunks.every((c) => c.t <= 2 || c.t === 0x80000005);
    if (/Apple_(HFS|APFS)|Windows|DOS|EFI|C12A|4846|7C34/i.test(title) || list.length === 1) {
      try { const s = await fileSystem(read, size); Object.assign(part, { fs: s.fs, name: s.name, rows: s.rows }); } catch (x) { part.fs = 'Not readable here'; part.rows = [['Why', (x as Error).message]]; }
      if (can && size <= 1024 ** 3) part.open = async () => { const out: BlobPart[] = []; for (const c of chunks) out.push((await get(c)) as BlobPart); return new Blob(out); };
    }
    parts.push(part);
  }
  return { format: `Apple disk image (version ${v})`, size: sectors * 512, raw: false, read: null, parts: parts.sort((a, b) => a.at - b.at), rows: [['Compression', [...used].join(', ') || 'None']] };
}

// ---- Partition tables

const MBR: Record<number, string> = { 0x01: 'FAT12', 0x04: 'FAT16', 0x05: 'Extended', 0x06: 'FAT16', 0x07: 'Windows (NTFS or exFAT)', 0x0b: 'FAT32', 0x0c: 'FAT32', 0x0e: 'FAT16', 0x0f: 'Extended', 0x11: 'Hidden FAT12', 0x27: 'Windows recovery', 0x82: 'Linux swap', 0x83: 'Linux', 0x85: 'Linux extended', 0x8e: 'Linux LVM', 0xa5: 'FreeBSD', 0xa6: 'OpenBSD', 0xa8: 'macOS', 0xaf: 'macOS HFS+', 0xee: 'GPT protection', 0xef: 'EFI system', 0xfd: 'Linux RAID' };
const GPT: Record<string, string> = { 'C12A7328-F81F-11D2-BA4B-00A0C93EC93B': 'EFI system', '21686148-6449-6E6F-744E-656564454649': 'BIOS boot', 'E3C9E316-0B5C-4DB8-817D-F92DF00215AE': 'Microsoft reserved', 'EBD0A0A2-B9E5-4433-87C0-68B6B72699C7': 'Windows data', 'DE94BBA4-06D1-4D40-A16A-BFD50179D6AC': 'Windows recovery', '0FC63DAF-8483-4772-8E79-3D69D8477DE4': 'Linux', '4F68BCE3-E8CD-4DB1-96E7-FBCAF984B709': 'Linux root', '0657FD6D-A4AB-43C4-84E5-0933C84B4F4F': 'Linux swap', 'E6D6D379-F507-44C2-A23C-238F2A3DF928': 'Linux LVM', 'A19D880F-05FC-4D3B-A006-743F0F84911E': 'Linux RAID', 'CA7D7CCB-63ED-4C53-861C-1742536059CC': 'Linux LUKS', '7C3457EF-0000-11AA-AA11-00306543ECAC': 'APFS', '48465300-0000-11AA-AA11-00306543ECAC': 'macOS HFS+', '426F6F74-0000-11AA-AA11-00306543ECAC': 'macOS recovery', '516E7CBA-6ECF-11D6-8FF8-00022D09712B': 'FreeBSD ZFS', '6A898CC3-1DD2-11B2-99A6-080020736631': 'ZFS' };

export async function partitions(read: Read, total: number): Promise<{ table: string; id: string; parts: Part[]; odd: string }> {
  const s = await read(0, 1024), parts: Part[] = [];
  let odd = '';
  const add = async (label: string, at: number, size: number, kind: string, rows: [string, string][] = []) => {
    const p: Part = { label, at, size, kind, fs: '', name: '', rows };
    if (at + 1024 > total) { odd = 'The image is shorter than its partition table says, so part of the disk is missing.'; p.fs = 'Missing'; } else try { const f = await fileSystem((o, n) => read(at + o, n), size); p.fs = f.fs; p.name = f.name; p.rows = [...rows, ...f.rows]; } catch (e) { p.fs = 'Not readable here'; p.rows = [...rows, ['Why', (e as Error).message]]; }
    if (at + size > total && !odd) odd = 'The image is shorter than its partition table says, so part of the disk is missing.';
    parts.push(p);
  };
  for (const ss of [512, 4096]) {
    const g = new Reader(await read(ss, 512));
    if (g.b.length < 92 || g.ascii(8) !== 'EFI PART') continue;
    const id = guid(g.seek(56).bytes(16)), at = g.n64() * ss, n = g.u32(), each = g.u32();
    if (each < 128 || each > 4096) throw new Error('The partition table of this disk is damaged.');
    const t = new Reader(await read(at, Math.min(n, 1024) * each));
    for (let i = 0; i < n && (i + 1) * each <= t.b.length; i++) {
      t.seek(i * each);
      const type = guid(t.bytes(16)), uid = guid(t.bytes(16)), a = t.n64(), z = t.n64();
      t.u64();
      const name = utf16(t.bytes(72));
      if (!/^[0-]+$/.test(type)) await add(name || `Partition ${i + 1}`, a * ss, (z - a + 1) * ss, GPT[type] ?? type, [['Partition id', uid]]);
    }
    return { table: `GPT, ${ss}-byte sectors`, id, parts, odd };
  }
  if (latin(s.subarray(512, 514)) === 'PM') {
    const n = new Reader(s, false).seek(516).u32();
    for (let i = 1; i <= Math.min(n, 64); i++) { const p = new Reader(await read(i * 512, 512), false).seek(8), a = p.u32(), c = p.u32(), nm = zstr(p.bytes(32)), ty = zstr(p.bytes(32)); if (ty !== 'Apple_partition_map' && ty !== 'Apple_Free') await add(nm || ty, a * 512, c * 512, ty); }
    return { table: 'Apple partition map', id: '', parts, odd };
  }
  if (s[510] === 0x55 && s[511] === 0xaa) {
    const row = (b: Uint8Array, i: number) => { const r = new Reader(b).seek(446 + i * 16), boot = r.u8(); r.skip(3); const t = r.u8(); r.skip(3); return { boot, t, at: r.u32(), n: r.u32() }; };
    const rows = [0, 1, 2, 3].map((i) => row(s, i));
    const boots = await fileSystem(read, total).catch(() => ({ fs: '' }));
    // The start sector of a single FAT or NTFS volume carries the same mark as a partition table.
    if (!/^(FAT|NTFS|exFAT|ISO)/.test(boots.fs) && rows.every((x) => x.boot === 0 || x.boot === 0x80) && rows.some((x) => x.t && x.n)) {
      let no = 0;
      for (const x of rows) {
        no++;
        if (!x.t || !x.n) continue;
        await add(`Partition ${no}`, x.at * 512, x.n * 512, MBR[x.t] ?? `type 0x${x.t.toString(16)}`, x.boot ? [['Starts the computer', 'Yes']] : []);
        if ([5, 0xf, 0x85].includes(x.t)) {
          const seen = new Set<number>();
          for (let e = x.at, k = 5; e && !seen.has(e) && seen.size < 128; k++) { seen.add(e); const b = await read(e * 512, 512); if (b.length < 512 || b[510] !== 0x55) break; const p = row(b, 0), nx = row(b, 1); if (p.t && p.n) await add(`Partition ${k}`, (e + p.at) * 512, p.n * 512, MBR[p.t] ?? `type 0x${p.t.toString(16)}`); e = nx.t && nx.n ? x.at + nx.at : 0; }
        }
      }
      return { table: 'MBR', id: hexs(s.slice(440, 444).reverse()).toUpperCase(), parts, odd };
    }
  }
  const f = await fileSystem(read, total);
  if (f.fs) parts.push({ label: 'Whole disk', at: 0, size: total, kind: '', fs: f.fs, name: f.name, rows: f.rows });
  return { table: '', id: '', parts, odd };
}

// ---- File systems

export async function fileSystem(read: Read, size: number): Promise<{ fs: string; name: string; rows: [string, string][] }> {
  const b = await read(0, 4096), r = new Reader(b), none = { fs: '', name: '', rows: [] as [string, string][] };
  if (b.length < 512) return none;
  const is = (s: string, at: number) => latin(b.subarray(at, at + s.length)) === s;
  const bytes = (n: number) => { const u = ['bytes', 'KB', 'MB', 'GB', 'TB']; let i = 0; while (n >= 1024 && i < 4) { n /= 1024; i++; } return `${n < 10 && i ? n.toFixed(1) : Math.round(n)} ${u[i]}`; };
  if (is('NTFS    ', 3)) return { fs: 'NTFS', name: '', rows: [['Serial number', hexs(b.slice(72, 80).reverse()).toUpperCase()], ['Cluster size', bytes(r.seek(11).u16() * r.u8())]] };
  if (is('-FVE-FS-', 3)) return { fs: 'BitLocker', name: '', rows: [['Encrypted', 'Yes']] };
  if (is('EXFAT   ', 3)) return { fs: 'exFAT', name: '', rows: [['Serial number', hexs(b.slice(100, 104).reverse()).toUpperCase()], ['Cluster size', bytes(2 ** (b[108]! + b[109]!))]] };
  if (is('LUKS\xba\xbe', 0)) { r.le = false; const v = r.seek(6).u16(); return { fs: `LUKS version ${v}`, name: v === 2 ? zstr(b.subarray(24, 72)) : '', rows: [['Encrypted', 'Yes'], ['Id', zstr(b.subarray(168, 208))]] }; }
  if (is('XFSB', 0)) return { fs: 'XFS', name: zstr(b.subarray(108, 120)), rows: [] };
  if (is('hsqs', 0)) return { fs: 'SquashFS', name: '', rows: [['Made', when(r.seek(8).u32() * 1000)]] };
  if (is('NXSB', 32)) { const bs = r.seek(36).u32(), n = r.u64(), id = guidBE(b.subarray(72, 88)); let v = 0; for (let i = 0; i < 100; i++) if (r.seek(184 + i * 8).u64()) v++; return { fs: 'APFS', name: '', rows: [['Volumes', String(v)], ['Block size', bytes(bs)], ['Container size', bytes(bs * Number(n))], ['Id', id]] }; }
  if (is('LABELONE', 512)) return { fs: 'LVM', name: '', rows: [['Id', latin(b.subarray(544, 576))]] };
  if (is('SWAPSPACE2', 4086)) return { fs: 'Linux swap', name: zstr(b.subarray(1052, 1068)), rows: [] };
  if (is('H+', 1024) || is('HX', 1024)) { r.le = false; const made = r.seek(1040).u32(), files = r.seek(1056).u32(), dirs = r.u32(), bs = r.u32(), n = r.u32(), free = r.u32(); return { fs: is('HX', 1024) ? 'HFS+ (case-sensitive)' : 'HFS+', name: '', rows: [['Made', when((made - 2082844800) * 1000)], ['Files', files.toLocaleString('en')], ['Folders', dirs.toLocaleString('en')], ['Free', bytes(bs * free)], ['Size', bytes(bs * n)]] }; }
  if (b[1080] === 0x53 && b[1081] === 0xef) {
    r.seek(1024);
    const inodes = r.u32(), blocks = r.u32();
    r.u32();
    const free = r.u32(), left = r.u32();
    r.u32();
    const bs = 1024 << r.u32(), wrote = r.seek(1024 + 48).u32(), compat = r.seek(1024 + 92).u32(), inc = r.u32();
    return { fs: inc & 0x40 ? 'ext4' : compat & 4 ? 'ext3' : 'ext2', name: zstr(b.subarray(1144, 1160)), rows: [['Files', (inodes - left).toLocaleString('en')], ['Free', bytes(free * bs)], ['Size', bytes(blocks * bs)], ['Last written', when(wrote * 1000)], ['Last used at', zstr(b.subarray(1160, 1224))], ['Id', guidBE(b.subarray(1128, 1144))]] };
  }
  const bps = r.seek(11).u16(), spc = r.u8(), res = r.u16(), fats = r.u8();
  if ([512, 1024, 2048, 4096].includes(bps) && spc && !(spc & (spc - 1)) && res && (fats === 1 || fats === 2) && (b[0] === 0xeb || b[0] === 0xe9)) {
    const root = r.u16(), t16 = r.u16();
    r.u8();
    const f16 = r.u16(), total = t16 || r.seek(32).u32(), f32 = r.seek(36).u32(), fat = f16 || f32;
    const data = total - res - fats * fat - Math.ceil((root * 32) / bps), n = Math.floor(data / spc);
    const kind = f16 === 0 ? 'FAT32' : n < 4085 ? 'FAT12' : 'FAT16', o = kind === 'FAT32' ? 67 : 39;
    let name = latin(b.subarray(o + 4, o + 15)).trim();
    // The volume label file in the root folder wins over the copy in the boot sector.
    const at = kind === 'FAT32' ? (res + fats * fat + (r.seek(44).u32() - 2) * spc) * bps : (res + fats * fat) * bps;
    let files = 0;
    try { const d = await read(at, Math.min(kind === 'FAT32' ? spc * bps : root * 32, 65536)); for (let i = 0; i + 32 <= d.length && d[i]; i += 32) { if (d[i] === 0xe5 || d[i + 11] === 15) continue; if (d[i + 11]! & 8) name = latin(d.subarray(i, i + 11)).trim(); else if (d[i] !== 0x2e) files++; } } catch { /* label from the boot sector */ }
    return { fs: kind, name: name === 'NO NAME' ? '' : name, rows: [['Serial number', hexs(b.slice(o, o + 4).reverse()).toUpperCase().replace(/(.{4})/, '$1-')], ['Cluster size', bytes(spc * bps)], ['Items in the top folder', String(files)], ['Formatted by', latin(b.subarray(3, 11)).trim()], ['Size', bytes(total * bps)]] };
  }
  if (size > 0x8800) {
    const c = await read(0x8000, 2048);
    if (latin(c.subarray(1, 6)) === 'CD001') return { fs: 'ISO 9660', name: tidy(c.subarray(40, 72)), rows: [['Made', latin(c.subarray(813, 829)).replace(/^(\d{4})(\d\d)(\d\d)(\d\d)(\d\d)(\d\d).*$/, '$1-$2-$3 $4:$5:$6')], ['Made with', tidy(c.subarray(574, 702))]] };
    if (size > 0x11000) { const f = await read(0x10000, 1024); if (latin(f.subarray(64, 72)) === '_BHRfS_M') return { fs: 'Btrfs', name: cstrAt(f, 0x12b, 256), rows: [] }; }
  }
  return none;
}
const tidy = (b: Uint8Array) => latin(b).replace(/[\0\s]+$/, '').trim();
const guidBE = (b: Uint8Array) => hexs(b).replace(/^(.{8})(.{4})(.{4})(.{4})/, '$1-$2-$3-$4-').toUpperCase();
