import { describe, expect, it, vi } from 'vitest';
import { createHash, X509Certificate } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { hexdump, Reader } from '../../src/renderers/lib/data-bin';
import { bencode, bplist, cbor, msgpack, nbt } from '../../src/renderers/lib/data-packed';
import { asn1, oid } from '../../src/renderers/lib/data-asn1';
import { cert } from '../../src/renderers/lib/data-x509';
import { b64, jks, pgp, sshPublic } from '../../src/renderers/lib/data-keys';
import { rawUnicode, readPickle, riskOf, unquote } from '../../src/renderers/lib/data-pickle';
import { npy, npyHead } from '../../src/renderers/lib/data-npy';
import { openAvro } from '../../src/renderers/lib/data-avro';
import { readMat } from '../../src/renderers/lib/data-mat';
import { readNetcdf } from '../../src/renderers/lib/data-netcdf';
import { gguf, safetensors } from '../../src/renderers/lib/data-tensors';
import { cut } from '../../src/renderers/lib/data-nd';
import { lz4Frame } from '../../src/renderers/lib/data-lz4';
import { elf, macho, pe } from '../../src/renderers/lib/data-exe';
import { dex, javaClass, luac, pyc, wasm } from '../../src/renderers/lib/data-code';
import { capture, dissect, v6 } from '../../src/renderers/lib/data-pcap';
import { readLnk, risky } from '../../src/renderers/lib/data-lnk';
import { container, cutShort, partitions } from '../../src/renderers/lib/data-disk';
import { drawTiles, readRom } from '../../src/renderers/lib/data-rom';

// The shared page parts need a browser. Nothing tested here draws.
vi.mock('../../src/frame/kit', () => ({}));

const dir = 'tests/fixtures/data/';
const bytes = (f: string) => new Uint8Array(readFileSync(dir + f));
const hex = (s: string) => Uint8Array.from(s.match(/../g)!, (x) => parseInt(x, 16));
const enc = (s: string) => new TextEncoder().encode(s);

describe('packed values', () => {
  it('reads CBOR examples from RFC 8949', () => {
    const one = (h: string) => cbor(hex(h));
    expect(one('83010203')).toEqual([1, 2, 3]);
    expect(one('3903e7')).toBe(-1000);
    expect(one('f93c00')).toBe(1);
    expect(one('9f018202039f0405ffff')).toEqual([1, [2, 3], [4, 5]]);
    expect(one('7f657374726561646d696e67ff')).toBe('streaming');
    expect([...(one('a26161016162820203') as Map<string, unknown>)]).toEqual([['a', 1], ['b', [2, 3]]]);
  });
  it('reads MessagePack', () => {
    expect(msgpack(hex('93c0c3cd0100'))).toEqual([null, true, 256]);
    expect(() => msgpack(hex('93c0'))).toThrow();
  });
  it('refuses a list that claims more items than the file has bytes', () => expect(() => msgpack(hex('ddffffffff01'))).toThrow());
  it('keeps the exact bytes that a torrent hash is made from', () => {
    const b = enc('d8:announce3:udp4:infod4:name1:aee'), r = bencode(b);
    expect(new TextDecoder().decode(r.info)).toBe('d4:name1:ae');
  });
  it('reads Minecraft data in both byte orders', () => {
    expect(nbt(bytes('tower.mcstructure')).edition).toMatch(/Bedrock/);
    expect(() => nbt(hex('0a0004446174610800044e616d65000a4c69'))).toThrow();
  });
  it('reads binary property lists', () => expect(bplist(bytes('binary.plist'))).toBeInstanceOf(Map));
  it('stops at the end of the data', () => { expect(() => new Reader(new Uint8Array(3)).u32()).toThrow(/incomplete/); expect(hexdump(enc('Hi'))).toContain('48 69'); });
});

describe('certificates and keys', () => {
  it('agrees with Node about a certificate', () => {
    const b = bytes('leaf.der'), c = cert(asn1(b)), n = new X509Certificate(b);
    expect(c.serial.replace(/[^\da-f]/gi, '').toUpperCase()).toBe(n.serialNumber);
    expect(c.to!.getTime()).toBe(Date.parse(n.validTo));
    expect(createHash('sha256').update(c.der).digest('hex').toUpperCase()).toBe(n.fingerprint256.replace(/:/g, ''));
    expect(c.names.join()).toContain('harbour.test');
    expect(c.key.bits).toBe(256);
  });
  it('reads long object names', () => expect(oid(asn1(hex('06092a864886f70d01010b')))).toBe('1.2.840.113549.1.1.11'));
  it('refuses endless nesting and wrong lengths', () => {
    expect(() => asn1(hex('30820fff'))).toThrow();
    expect(() => asn1(new Uint8Array(20000).fill(0x30))).toThrow();
  });
  it('works out the fingerprint of an SSH key', async () => {
    const blob = b64(readFileSync(`${dir}ssh.pub`, 'utf8').split(' ')[1]!), k = await sshPublic(blob);
    expect(k.print).toBe(`SHA256:${createHash('sha256').update(blob).digest('base64').replace(/=+$/, '')}`);
  });
  it('lists a keystore and the parts of an encrypted message', async () => {
    expect(jks(bytes('store.jks')).entries.length).toBeGreaterThan(0);
    expect((await pgp(bytes('locked.gpg'))).packets.length).toBeGreaterThan(1);
  });
});

const split = (s: string) => [s.slice(0, s.lastIndexOf('.')), s.slice(s.lastIndexOf('.') + 1)] as const;
describe('pickles', () => {
  it('lists what would be imported and never runs it', () => {
    const p = readPickle(bytes('bad.pkl'));
    expect(p.imports.map((i) => i.name)).toContain('posix.system');
    expect(p.imports.every((i) => i.called)).toBe(true);
  });
  it('knows which names are dangerous, which are harmless, and which it cannot tell', () => {
    const risk = (n: string) => riskOf(...split(n));
    for (const n of ['os.system', 'posix.system', 'subprocess.Popen', 'builtins.eval', '__builtin__.exec', 'webbrowser.open', 'numpy.load', 'platform.popen', '_posixsubprocess.fork_exec', '__main__.eval', '__main__.system', '__main__.__builtins__', '__main__._os']) expect(risk(n), n).toBe('danger');
    // One module, then a walk through what it imported.
    for (const [m, n] of [['__main__', 'os.system'], ['__main__', '__builtins__.eval'], ['numpy', 'os.execv'], ['random', '_os.execv'], ['collections', '_sys.modules'], ['shop.models', 'Boat.os.execv'], ['collections', 'OrderedDict.__class__']] as const) expect(riskOf(m, n), n).toBe('danger');
    for (const n of ['collections.OrderedDict', 'builtins.set', 'numpy.core.multiarray._reconstruct', 'datetime.datetime', 'platform.system']) expect(risk(n), n).toBe('known');
    for (const n of ['__main__.Boat', 'scipy.signal._ltisys.TransferFunction', 'shop.models.run']) expect(risk(n), n).toBe('unknown');
    expect(riskOf('__main__', 'Boat.Engine')).toBe('unknown');
  });
  const pick = (s: string) => readPickle(Uint8Array.from(s, (c) => c.charCodeAt(0)));
  it('treats a name it cannot read as dangerous', () => {
    // The module name is the result of a call, so it is not known until Python runs it.
    for (const s of ['\x80\x04cbuiltins\nstr\n\x8c\x02os\x85R\x8c\x06system\x93.', '\x80\x02\x82\x01.', '\x80\x04\x8c\x03o s\x8c\x06system\x93.'])
      expect(pick(s).imports.some((i) => i.hidden && i.risk === 'danger')).toBe(true);
  });
  it('undoes the same escapes as Python', () => {
    for (const s of ["S'\\x6fs'\n", "S'\\157s'\n", 'V\\u006fs\n', 'V\\U0000006fs\n']) expect(pick(`\x80\x04${s}S'system'\n\x93.`).imports[0]!.name).toBe('os.system');
    expect(unquote("'\\q\\u006f'")).toBe('\\q\\u006f');
    expect(rawUnicode('\\\\u006f')).toBe('\\\\u006f');
    expect(rawUnicode('\\u005cb\\U0001f600')).toBe('\\b\u{1f600}');
  });
  it('follows an item set in a list, as Python does', () => {
    expect(pick('\x80\x04]K\x01aK\x00K\x02scos\nsystem\n0.')).toMatchObject({ broken: undefined, roots: [[2]], imports: [{ name: 'os.system' }] });
  });
  it('is not slowed to a stop by repeated long parts', () => {
    const start = performance.now();
    expect(rawUnicode('\\'.repeat(1 << 20))).toHaveLength(1 << 20);
    const n = 100_000;
    const put = (s: string) => `X${String.fromCharCode(s.length & 255, (s.length >> 8) & 255, s.length >> 16, 0)}${s}q\x00`;
    // One long name asked for again and again, one long list passed to every call, and one set added to item by item.
    pick(`\x80\x04${put('a'.repeat(1 << 20))}0${'h\x00h\x00\x930'.repeat(n)}N.`);
    pick(`\x80\x04cbuiltins\nset\nq\x010(${'N'.repeat(n)}tq\x000${'h\x01h\x00R0'.repeat(n)}N.`);
    pick(`\x80\x04cbuiltins\nset\n)R${'Na'.repeat(n)}.`);
    expect(performance.now() - start).toBeLessThan(8000);
  });
  it('still reports what a file would do before it breaks', () => {
    for (const end of ['\xff', '', '.\x80\x04K']) {
      const p = pick(`\x80\x04cos\nsystem\n(X\x02\x00\x00\x00idtR${end}`);
      expect(p.imports[0]).toMatchObject({ name: 'os.system', called: true, risk: 'danger' });
      expect(p.broken).toBeTruthy();
    }
  });
  it('stops at damage', () => expect(() => readPickle(bytes('safe.pkl').subarray(0, 40))).toThrow());
});

describe('arrays and tables', () => {
  it('reads NumPy headers and values', async () => {
    expect(npyHead(bytes('cube.npy')).shape).toHaveLength(3);
    const a = await npy(new Blob([bytes('fortran.npy')]));
    expect(a.fortran).toBe(true);
  });
  it('cuts a block out of an array in both orders', () => {
    const d = [0, 1, 2, 3, 4, 5];
    expect(cut(d, [2, 3], [0, 1], [2, 3])).toEqual([1, 2, 4, 5]);
    expect(cut(d, [2, 3], [0, 1], [2, 3], true)).toEqual([2, 4, 3, 5]);
  });
  it('reads Avro', () => {
    const b = bytes('readings.avro'), a = openAvro(b), k = a.blocks[0]!;
    expect(a.codec).toBe('null');
    expect(a.decode(b.subarray(k.at, k.at + k.size), k.count)).toHaveLength(k.count);
    expect(openAvro(b.subarray(0, b.length - 30)).short).toBe(true);
  });
  it('reads MATLAB 5 and NetCDF 3', async () => {
    expect((await readMat(bytes('old.mat'))).vars.length).toBeGreaterThan(0);
    const n = readNetcdf(bytes('tides.nc')), v = n.vars.find((x) => x.name === 'height')!;
    expect(v.shape).toEqual([100, 8]);
    expect(v.read([99, 0], [100, 8])).toHaveLength(8);
    expect(n.short).toBe(false);
    expect(readNetcdf(bytes('tides.nc').subarray(0, 1200)).short).toBe(true);
  });
  it('reads tensor lists from the header alone', () => {
    const b = bytes('tiny.safetensors'), n = Number(new DataView(b.buffer, b.byteOffset, 8).getBigUint64(0, true));
    expect(safetensors(b.subarray(8, 8 + n), 8 + n, b.length).tensors).toHaveLength(24);
    expect(gguf(bytes('tiny.gguf'), bytes('tiny.gguf').length).tensors).toHaveLength(2);
  });
  it('unpacks an LZ4 block that overlaps itself', () => {
    const block = [0x1f, 0x61, 0x01, 0x00, 0x00, 0x50, 1, 2, 3, 4, 5];
    const out = lz4Frame(Uint8Array.of(4, 0x22, 0x4d, 0x18, 0x60, 0x40, 0, block.length, 0, 0, 0, ...block, 0, 0, 0, 0), 25);
    expect([...out]).toEqual([...enc('a'.repeat(20)), 1, 2, 3, 4, 5]);
  });
});

describe('programs', () => {
  it('reads Windows, Linux and Mac programs', () => {
    const w = pe(bytes('launcher.exe'));
    expect(w.sections.map((s) => s.name)).toContain('.text');
    expect(w.libs.map((l) => l.name.toLowerCase())).toContain('kernel32.dll');
    expect(pe(bytes('packed.exe')).notes.some(([l, t]) => l === 'warn' && t.includes('packed'))).toBe(true);
    expect(elf(bytes('libtide.so')).exports.length).toBeGreaterThan(0);
    expect(macho(bytes('tide-mac'))).toHaveLength(2);
  });
  it('reads compiled code', () => {
    for (const f of [() => wasm(bytes('tide.wasm')), () => javaClass(bytes('Tide.class')), () => pyc(bytes('tide.pyc')), () => dex(bytes('classes.dex')), () => luac(bytes('tide.luac'))]) expect(f().facts.length).toBeGreaterThan(0);
    expect(wasm(bytes('tide.wasm')).exports.length).toBeGreaterThan(0);
  });
});

describe('network captures', () => {
  const all = (f: string) => { const b = bytes(f), c = capture(b); return { c, told: c.packets.map((p) => dissect(b.subarray(p.at, p.at + p.size), p.link)) }; };
  it('explains packets of both kinds of file alike', () => {
    const a = all('harbour.pcap'), n = all('harbour.pcapng');
    expect(a.c.packets).toHaveLength(300);
    expect(n.c.kind).toBe('pcapng');
    expect(n.c.packets).toHaveLength(13);
    expect(n.told).toEqual(a.told.slice(0, 13));
    expect(n.c.packets[1]!.time - n.c.packets[0]!.time).toBeCloseTo(1.234567, 2);
    const by = (p: string) => n.told.find((t) => t.proto === p)!;
    expect(n.told[2]!.text).toContain('10.0.0.5, 2001:db8::5');
    expect(by('TLS').host).toBe('harbour.test');
    expect(by('HTTP').host).toBe('tides.test');
    expect(by('FTP').text).not.toContain('secret');
  });
  it('survives being cut anywhere', () => {
    const b = bytes('harbour.pcapng');
    for (let i = 60; i < b.length; i += 7) for (const p of capture(b.subarray(0, i)).packets) dissect(b.subarray(p.at, p.at + p.size), p.link);
    const c = capture(b);
    for (const p of c.packets) for (let n = 0; n < p.size; n++) dissect(b.subarray(p.at, p.at + n), p.link);
  });
  it('does not follow names that point at themselves', () => {
    const h = (s: number[], p: number, d: number[]) => [...s, 0x45, 0, 0, 28 + d.length, 0, 0, 0, 0, 9, p, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 0, 53, 0, 53, 0, 8 + d.length, 0, 0, ...d];
    expect(dissect(Uint8Array.from(h([], 17, [0, 1, 1, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0xc0, 12, 0, 1, 0, 1])), 101).proto).toBe('DNS');
  });
  it('shortens IPv6 addresses', () => { expect(v6(new Uint8Array(16))).toBe('::'); expect(v6(hex('20010db8000000000001000000000001'))).toBe('2001:db8::1:0:0:1'); });
});

describe('shortcuts', () => {
  it('finds the target, arguments and computer', () => {
    const l = readLnk(bytes('invoice.lnk'));
    expect(l.target).toMatch(/powershell\.exe$/);
    expect(l.args).toContain('hidden');
    expect(l.runs).toBe('powershell');
    expect(readLnk(bytes('notes.lnk')).runs).toBe('');
    expect(JSON.stringify(l.extra)).toContain('harbour-pc');
  });
  it('knows risky targets', () => {
    for (const t of ['C:\\Windows\\System32\\cmd.exe', 'mshta http://x.test', 'C:\\a b\\run.vbs']) expect(risky(t), t).not.toBe('');
    for (const t of ['C:\\docs\\command.txt', 'https://cmdline.test/a', 'C:\\Program Files\\App\\app.exe']) expect(risky(t), t).toBe('');
  });
});

describe('disks', () => {
  const open = async (b: Uint8Array) => { const d = await container(new Blob([b as BlobPart])); return { d, p: d.read ? await partitions(d.read, d.size) : null }; };
  it('finds the same partitions through every container', async () => {
    for (const f of ['server.img', 'server.qcow2', 'server.vdi', 'server.vhd', 'server.vmdk']) {
      const { d, p } = await open(bytes(f));
      expect(d.size, f).toBe(5100 * 512);
      expect(p!.parts.map((x) => [x.label, x.fs, x.name]), f).toEqual([['EFI', 'FAT12', 'TIDES'], ['Quay data', 'ext4', 'quay4']]);
      expect(cutShort(), f).toBe(false);
    }
  });
  it('reads MBR disks and single volumes', async () => {
    expect((await open(bytes('stick.img'))).p!.table).toBe('MBR');
    expect((await open(bytes('floppy.img'))).p!.parts[0]!.name).toBe('TIDES');
  });
  it('reads the size of a VHDX', async () => expect((await open(bytes('server.vhdx'))).d.size).toBe(10 * 1024 ** 3));
  it('stops on an extended partition that points at itself', async () => {
    const b = new Uint8Array(4096);
    b.set([0x55, 0xaa], 510); b.set([0x55, 0xaa], 1022);
    b.set([5, 0, 0, 0, 1, 0, 0, 0, 4], 450); b.set([5, 0, 0, 0, 0, 0, 0, 0, 4], 512 + 466);
    expect((await open(b)).p!.parts.length).toBeLessThan(5);
  });
});

describe('cartridges', () => {
  it('reads the title and checks the header', () => {
    for (const [f, e] of [['tide.gb', 'gb'], ['tide.gba', 'gba'], ['tide.sfc', 'sfc'], ['tide.z64', 'z64'], ['tide.n64', 'n64'], ['tide.nds', 'nds']]) { const r = readRom(bytes(f!), e!); expect(r.title, f).toBe('HIGH WATER'); expect(r.warn, f).toEqual([]); }
    expect(readRom(bytes('tide-bad.gbc'), 'gbc').warn).toHaveLength(1);
  });
  it('draws tiles', () => {
    const grey = [[0, 0, 0], [80, 80, 80], [160, 160, 160], [255, 255, 255]];
    const gb = drawTiles(Uint8Array.of(0x80, 0x80, 0x01, 0, ...new Uint8Array(12)), 0, 1, 1, 'gb', grey);
    expect([gb.w, gb.h, gb.rgba[0], gb.rgba[(8 + 7) * 4]]).toEqual([8, 8, 255, 80]);
    const n = new Uint8Array(16); n[8] = 0x80;
    expect(drawTiles(n, 0, 1, 1, 'nes', grey).rgba[0]).toBe(160);
  });
});

describe('damage', () => {
  it('fails with a sentence, never with a program error', async () => {
    const run: Record<string, (b: Uint8Array) => unknown> = { exe: pe, so: elf, class: javaClass, pyc, dex, luac, wasm, lnk: readLnk, nc: readNetcdf, mat: readMat, pcap: capture, pcapng: capture, avro: openAvro, pkl: readPickle, plist: bplist, der: (b) => cert(asn1(b)), jks, gpg: pgp, nds: (b) => readRom(b, 'nds'), gb: (b) => readRom(b, 'gb'), nes: (b) => readRom(b, 'nes'), qcow2: async (b) => { const d = await container(new Blob([b as BlobPart])); if (d.read) await partitions(d.read, d.size); } };
    let seed = 5;
    const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
    for (const f of readdirSync(dir)) {
      const go = run[f.split('.').pop()!];
      if (!go || f === 'info.plist') continue;
      const whole = bytes(f);
      for (let k = 0; k < 25; k++) {
        const b = whole.slice(0, k % 2 ? Math.floor(whole.length * rnd()) : whole.length);
        for (let i = 0; i < 6; i++) b[Math.floor(rnd() * Math.min(b.length, k % 3 ? 400 : b.length))] = Math.floor(rnd() * 256);
        try { await go(b); } catch (e) { if (!(e instanceof Error) || e instanceof TypeError || (e instanceof RangeError) || e instanceof SyntaxError) throw new Error(`${f} try ${k}: ${e instanceof Error ? e.stack : e}`); }
      }
    }
  }, 30000);
});
