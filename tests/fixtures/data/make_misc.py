"""Captures, shortcuts, disk images, cartridges and maps. Standard library, plus hdiutil and newfs_msdos on a Mac."""
import os, struct, random, zlib, zipfile, json, math, subprocess, tempfile, shutil, sys
D = os.path.dirname(os.path.abspath(__file__)); random.seed(7)
out = lambda n, b: open(os.path.join(D, n), 'wb').write(b if isinstance(b, (bytes, bytearray)) else b.encode())
# ---- packets
mac = lambda n: bytes([2, 0, 0, 0, 0, n]); ip4 = lambda s: bytes(map(int, s.split('.')))
def eth(p, t=0x800): return mac(1) + mac(2) + struct.pack('>H', t) + p
def ip(s, d, proto, p): return struct.pack('>BBHHHBBH', 0x45, 0, 20 + len(p), 7, 0x4000, 64, proto, 0) + ip4(s) + ip4(d) + p
def ip6(p, proto): return struct.pack('>IHBB', 6 << 28, len(p), proto, 64) + bytes.fromhex('20010db8000000000000000000000001') + bytes.fromhex('20010db8000000000000000000000002') + p
def tcp(s, d, f, p=b''): return struct.pack('>HHIIBBHHH', s, d, 1000, 2000, 0x50, f, 65535, 0, 0) + p
def udp(s, d, p): return struct.pack('>HHHH', s, d, 8 + len(p), 0) + p
qn = lambda n: b''.join(bytes([len(x)]) + x.encode() for x in n.split('.')) + b'\0'
q = struct.pack('>HHHHHH', 9, 0x100, 1, 0, 0, 0) + qn('harbour.test') + struct.pack('>HH', 1, 1)
a = struct.pack('>HHHHHH', 9, 0x8180, 1, 2, 0, 0) + qn('harbour.test') + struct.pack('>HH', 1, 1) + b'\xc0\x0c' + struct.pack('>HHIH', 1, 1, 60, 4) + ip4('10.0.0.5') + b'\xc0\x0c' + struct.pack('>HHIH', 28, 1, 60, 16) + bytes.fromhex('20010db8000000000000000000000005')
sni = b'harbour.test'; e = struct.pack('>HHHBH', 0, len(sni) + 5, len(sni) + 3, 0, len(sni)) + sni + struct.pack('>HHBHH', 43, 5, 4, 0x304, 0x303) + struct.pack('>HHH', 16, 5, 3) + b'\2h2'
ch = b'\3\3' + bytes(32) + b'\0' + struct.pack('>HHH', 4, 0x1301, 0x1302) + b'\1\0' + struct.pack('>H', len(e)) + e
hello = b'\x16\3\1' + struct.pack('>H', len(ch) + 4) + b'\1' + len(ch).to_bytes(3, 'big') + ch
P = [eth(struct.pack('>HHBBH', 1, 0x800, 6, 4, 1) + mac(2) + ip4('10.0.0.2') + bytes(6) + ip4('10.0.0.1'), 0x806), eth(ip('10.0.0.2', '10.0.0.1', 17, udp(5353 + 1, 53, q))), eth(ip('10.0.0.1', '10.0.0.2', 17, udp(53, 5354, a))),
  eth(ip('10.0.0.2', '10.0.0.5', 6, tcp(50000, 443, 2))), eth(ip('10.0.0.5', '10.0.0.2', 6, tcp(443, 50000, 18))), eth(ip('10.0.0.2', '10.0.0.5', 6, tcp(50000, 443, 24, hello))), eth(ip('10.0.0.5', '10.0.0.2', 6, tcp(443, 50000, 24, b'\x17\3\3\0\x20' + bytes(range(32))))),
  eth(ip('10.0.0.2', '10.0.0.6', 6, tcp(50001, 80, 24, b'GET /tides HTTP/1.1\r\nHost: tides.test\r\nAuthorization: Basic dGVzdDp0ZXN0\r\nUser-Agent: test\r\n\r\n'))), eth(ip('10.0.0.6', '10.0.0.2', 6, tcp(80, 50001, 24, b'HTTP/1.1 200 OK\r\nContent-Type: text/plain\r\n\r\nhigh'))),
  eth(ip('10.0.0.2', '10.0.0.1', 1, struct.pack('>BBHHH', 8, 0, 0, 5, 1) + b'abcdefgh')), eth(ip6(udp(5353, 5353, q), 17), 0x86dd), eth(ip6(struct.pack('>BBH', 135, 0, 0) + bytes(20), 58), 0x86dd), eth(ip('10.0.0.2', '10.0.0.7', 6, tcp(50002, 21, 24, b'PASS secret\r\n')))]
pk = struct.pack('<IHHiIII', 0xa1b2c3d4, 2, 4, 0, 0, 65535, 1)
for i in range(300): p = P[i % len(P)]; pk += struct.pack('<IIII', 1700000000 + i // 10, (i % 10) * 100000, len(p), len(p)) + p
out('harbour.pcap', pk)
def blk(t, b): b += bytes(-len(b) % 4); n = len(b) + 12; return struct.pack('<II', t, n) + b + struct.pack('<I', n)
opt = lambda k, v: struct.pack('<HH', k, len(v)) + v + bytes(-len(v) % 4)
ng = blk(0x0a0d0d0a, struct.pack('<IHHq', 0x1a2b3c4d, 1, 0, -1) + opt(4, b'hand') + opt(0, b'')) + blk(1, struct.pack('<HHI', 1, 0, 0) + opt(2, b'en0') + opt(9, b'\x09') + opt(0, b''))
for i, p in enumerate(P): t = (1700000000 * 10**9) + i * 1234567; ng += blk(6, struct.pack('<IIIII', 0, t >> 32, t & 0xffffffff, len(p), len(p)) + p)
out('harbour.pcapng', ng)
# ---- shortcuts
def lnk(target, args='', icon='', show=1):
    f = 2 | 128 | (32 if args else 0) | (64 if icon else 0); s = lambda x: struct.pack('<H', len(x)) + x.encode('utf-16le')
    path = target.encode() + b'\0'; vol = struct.pack('<IIII', 17, 3, 0x1234abcd, 16) + b'\0'; n = 28 + len(vol) + len(path) + 1
    li = struct.pack('<IIIIIII', n, 28, 1, 28, 28 + len(vol), 0, n - 1) + vol + path + b'\0'
    tr = struct.pack('<IIII', 96, 0xa0000003, 88, 0) + b'harbour-pc'.ljust(16, b'\0') + bytes(16) + bytes(range(16)) + bytes(32)
    return bytes.fromhex('4c0000000114020000000000c000000000000046') + struct.pack('<II', f, 32) + struct.pack('<QQQ', *[133500000000000000] * 3) + struct.pack('<IiIH', 4096, 3, show, 0) + bytes(10) + li + (s(args) if args else b'') + (s(icon) if icon else b'') + tr + bytes(4)
out('notes.lnk', lnk('C:\\Users\\Public\\notes.txt')); out('invoice.lnk', lnk('C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe', '-w hidden -c "echo test"', '%SystemRoot%\\System32\\imageres.dll', 7))
out('site.url', '[InternetShortcut]\r\nURL=https://harbour.test/tides?day=1\r\nIconIndex=0\r\n'); out('trap.url', '[InternetShortcut]\r\nURL=file://10.0.0.9/share/tides.exe\r\nIconFile=\\\\10.0.0.9\\a.ico\r\n')
out('site.webloc', '<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0"><dict><key>URL</key><string>https://harbour.test/</string></dict></plist>\n')
# ---- disks
T = tempfile.mkdtemp(); run = lambda *a: subprocess.run(a, cwd=T, capture_output=True, check=True)
fat = bytearray(1440 * 1024)
fat[0:62] = b'\xeb\x3c\x90MSDOS5.0' + struct.pack('<HBHBHHBHHHII', 512, 1, 1, 2, 224, 2880, 0xf0, 9, 18, 2, 0, 0) + struct.pack('<BBBI', 0, 0, 0x29, 0x1234abcd) + b'NO NAME    FAT12   '; fat[510:512] = b'\x55\xaa'
root = (1 + 18) * 512; fat[root:root + 32] = b'TIDES      \x08' + bytes(20); fat[root + 32:root + 64] = b'NOTES   TXT\x20' + bytes(20); out('floppy.img', bytes(fat))
def mbr(parts, n):
    b = bytearray(n * 512); b[440:444] = b'\x78\x56\x34\x12'
    for i, (bt, t, a, c) in enumerate(parts): b[446 + i * 16:462 + i * 16] = struct.pack('<B3sB3sII', bt, bytes(3), t, bytes(3), a, c)
    b[510:512] = b'\x55\xaa'; return b
ext = bytearray(4096); struct.pack_into('<IIIIIII', ext, 1024, 128, 1024, 0, 900, 110, 1, 0); struct.pack_into('<I', ext, 1072, 1700000000); ext[1080:1082] = b'\x53\xef'; struct.pack_into('<II', ext, 1116, 4, 0x40); ext[1144:1149] = b'quay4'
m = mbr([(0x80, 6, 64, 2880), (0, 0x83, 3000, 2048)], 5100); m[64 * 512:64 * 512 + len(fat)] = fat; m[3000 * 512:3000 * 512 + 4096] = ext; out('stick.img', bytes(m))
def gpt():
    b = mbr([(0, 0xee, 1, 5099)], 5100); G = lambda s: bytes.fromhex(''.join([s[6:8], s[4:6], s[2:4], s[0:2], s[11:13], s[9:11], s[16:18], s[14:16], s[19:23], s[24:]]))
    e = G('C12A7328-F81F-11D2-BA4B-00A0C93EC93B') + bytes(range(16)) + struct.pack('<QQQ', 64, 2943, 0) + 'EFI'.encode('utf-16le').ljust(72, b'\0') + G('0FC63DAF-8483-4772-8E79-3D69D8477DE4') + bytes(range(16, 32)) + struct.pack('<QQQ', 3000, 5047, 0) + 'Quay data'.encode('utf-16le').ljust(72, b'\0')
    b[512:604] = b'EFI PART' + struct.pack('<IIIIQQQQ', 0x10000, 92, 0, 0, 1, 5099, 34, 5066) + bytes(range(16)) + struct.pack('<QIII', 2, 128, 128, 0); b[1024:1024 + len(e)] = e; b[64 * 512:64 * 512 + len(fat)] = fat; b[3000 * 512:3000 * 512 + 4096] = ext; return bytes(b)
g = gpt(); out('server.img', g)
def sparse(block): n = -(-len(g) // block); used = [i for i in range(n) if any(g[i * block:(i + 1) * block])]; return n, used
B = 65536; n, used = sparse(B); l1 = B; l2 = 2 * B; q2 = bytearray(3 * B + len(used) * B)
q2[0:104] = b'QFI\xfb' + struct.pack('>IQIIQIIQQIIQ', 3, 0, 0, 16, len(g), 0, 1, l1, 0, 0, 0, 0) + bytes(8 * 3) + struct.pack('>II', 4, 104); struct.pack_into('>Q', q2, l1, l2 | 1 << 63)
for k, i in enumerate(used): struct.pack_into('>Q', q2, l2 + i * 8, (3 * B + k * B) | 1 << 63); d = g[i * B:(i + 1) * B]; q2[3 * B + k * B:3 * B + k * B + len(d)] = d
out('server.qcow2', bytes(q2))
B = 1 << 20; n, used = sparse(B); v = bytearray(2 * B // 2 + len(used) * B); v[0:39] = b'<<< Oracle VM VirtualBox Disk Image >>>'; struct.pack_into('<IIII', v, 64, 0xbeda107f, 0x10001, 400, 1); struct.pack_into('<II', v, 340, 4096, B); struct.pack_into('<QIIII', v, 368, len(g), B, 0, n, len(used))
v += bytes(B)
for i in range(n): struct.pack_into('<I', v, 4096 + i * 4, used.index(i) if i in used else 0xffffffff)
for k, i in enumerate(used): d = g[i * B:(i + 1) * B]; v[B + k * B:B + k * B + len(d)] = d
out('server.vdi', bytes(v))
ft = b'conectix' + struct.pack('>IIQI4sI4sQQI', 2, 0x10000, 0xffffffffffffffff, 700000000, b'vbox', 0x70001, b'Wi2k', len(g), len(g), 0) + struct.pack('>II', 2, 0) + bytes(range(16)) + bytes(1); out('server.vhd', g + ft.ljust(512, b'\0'))
G = 128; gs = G * 512; n, used = sparse(gs); gd = 4096; gt = 8192; data = 65536; w = bytearray(data + len(used) * gs); w[0:73] = b'KDMV' + struct.pack('<IIQQQQIQQQ', 1, 3, len(g) // 512, G, 1, 2, 512, gd // 512, gd // 512, data // 512) + b'\0'; ds = b'# Disk DescriptorFile\nversion=1\ncreateType="monolithicSparse"\nddb.adapterType = "lsilogic"\n'; w[512:512 + len(ds)] = ds; struct.pack_into('<I', w, gd, gt // 512)
for k, i in enumerate(used): struct.pack_into('<I', w, gt + i * 4, (data + k * gs) // 512); d = g[i * gs:(i + 1) * gs]; w[data + k * gs:data + k * gs + len(d)] = d
out('server.vmdk', bytes(w)); out('split.vmdk', '# Disk DescriptorFile\nversion=1\ncreateType="monolithicFlat"\nRW 5100 FLAT "server-flat.vmdk" 0\n')
x = bytearray(3 << 20); x[0:8] = b'vhdxfile'; x[8:30] = 'Harbour'.encode('utf-16le').ljust(22, b'\0'); R = 192 * 1024; GG = lambda s: bytes.fromhex(s[6:8] + s[4:6] + s[2:4] + s[0:2] + s[11:13] + s[9:11] + s[16:18] + s[14:16] + s[19:23] + s[24:])
x[R:R + 16] = b'regi' + bytes(4) + struct.pack('<II', 1, 0); x[R + 16:R + 48] = GG('8B7CA206-4790-4B9A-B8FE-575F050F886E') + struct.pack('<QII', 2 << 20, 1 << 20, 1); M = 2 << 20; x[M:M + 12] = b'metadata' + struct.pack('<HH', 0, 2)
x[M + 32:M + 64] = GG('2FA54224-CD1B-4876-B211-5DBED83BF4B8') + struct.pack('<IIII', 65536, 8, 6, 0); x[M + 64:M + 96] = GG('CAA16737-FA36-4D43-B3B6-33F0AA44E76B') + struct.pack('<IIII', 65544, 8, 4, 0); struct.pack_into('<QII', x, M + 65536, 10 << 30, 32 << 20, 0); out('server.vhdx', bytes(x))
if shutil.which('hdiutil'):
    os.mkdir(os.path.join(T, 'src')); open(os.path.join(T, 'src', 'notes.txt'), 'w').write('high water\n' * 50)
    for f, n in [('HFS+', 'harbour'), ('APFS', 'harbour-apfs')]:
        run('hdiutil', 'create', '-quiet', '-srcfolder', 'src', '-volname', 'Harbour Notes', '-fs', f, '-format', 'UDZO', n + '.dmg'); shutil.copy(os.path.join(T, n + '.dmg'), D)
    run('hdiutil', 'makehybrid', '-quiet', '-iso', '-joliet', '-default-volume-name', 'TIDES', '-o', 'disc.iso', 'src'); shutil.copy(os.path.join(T, 'disc.iso'), os.path.join(D, 'disc.img'))
shutil.rmtree(T)
# ---- cartridges, made up: no game code in them
def tile(f): return [[f(x, y) & 3 for x in range(8)] for y in range(8)]
T8 = [tile(lambda x, y, k=k: (x * y + k) // (1 + k % 5) if k % 3 else (x ^ y) + k) for k in range(256)]
nes2 = b''.join(bytes(sum((r[x] & 1) << (7 - x) for x in range(8)) for r in t) + bytes(sum((r[x] >> 1) << (7 - x) for x in range(8)) for r in t) for t in T8)
gb2 = b''.join(bytes(v for r in t for v in (sum((r[x] & 1) << (7 - x) for x in range(8)), sum((r[x] >> 1) << (7 - x) for x in range(8)))) for t in T8)
out('tide.nes', b'NES\x1a' + bytes([1, 1, 0x13, 0]) + bytes(8) + bytes(16384) + (nes2 * 2))
b = bytearray(32768); b[0x104:0x108] = b'\xce\xed\x66\x66'; b[0x134:0x13e] = b'HIGH WATER'; b[0x143] = 0x80; b[0x147] = 0x13; b[0x149] = 2; b[0x14a] = 1; b[0x4000:0x4000 + len(gb2)] = gb2; c = 0
for i in range(0x134, 0x14d): c = (c - b[i] - 1) & 255
b[0x14d] = c; s = sum(b) & 0xffff; b[0x14e:0x150] = struct.pack('>H', s); out('tide.gb', bytes(b)); b[0x14d] ^= 1; out('tide-bad.gbc', bytes(b))
b = bytearray(65536); b[4:8] = b'\x24\xff\xae\x51'; b[0xa0:0xaa] = b'HIGH WATER'; b[0xac:0xb0] = b'ATDE'; b[0xb0:0xb2] = b'01'; b[0xb2] = 0x96; b[0x2000:0x2009] = b'SRAM_V113'; b[0xbd] = (-sum(b[0xa0:0xbd]) - 0x19) & 255; out('tide.gba', bytes(b))
b = bytearray(65536); o = 0x7fc0; b[o:o + 21] = b'HIGH WATER'.ljust(21); b[o + 21] = 0x20; b[o + 23] = 6; b[o + 25] = 2; b[o + 28:o + 32] = struct.pack('<HH', 0x1234, 0xedcb); b[o + 60:o + 62] = b'\0\x80'; out('tide.sfc', bytes(b))
b = bytearray(4096); b[0:4] = b'\x80\x37\x12\x40'; b[16:24] = bytes(range(8)); b[32:52] = b'HIGH WATER'.ljust(20); b[59:63] = b'NTDE'; out('tide.z64', bytes(b)); out('tide.n64', bytes(b''.join(b[i + 1:i + 2] + b[i:i + 1] for i in range(0, 4096, 2))))
b = bytearray(0x2000); b[0:10] = b'HIGH WATER'; b[12:18] = b'ATDE01'; b[0x14] = 6; struct.pack_into('<I', b, 0x68, 0x1000); struct.pack_into('<I', b, 0x80, 0x2000); b[0xc0:0xc4] = b'\x24\xff\xae\x51'
for i in range(512): b[0x1020 + i] = ((i // 4) % 15 + 1) * 0x11
for i in range(16): struct.pack_into('<H', b, 0x1220 + i * 2, (i * 2) << 10 | (31 - i) << 5 | i)
b[0x1340:0x1340 + 44] = 'High Water\nHarbour Test'.encode('utf-16le')[:44]
def crc16(d):
    c = 0xffff
    for v in d:
        c ^= v
        for _ in range(8): c = (c >> 1) ^ 0xa001 if c & 1 else c >> 1
    return c
struct.pack_into('<H', b, 0x15e, crc16(b[:0x15e])); out('tide.nds', bytes(b))
# ---- maps
ring = lambda x, y, r, n=60: [[round(x + r * math.cos(i * 2 * math.pi / n) * (1 + .2 * math.sin(i)), 5), round(y + r * .6 * math.sin(i * 2 * math.pi / n), 5)] for i in range(n)] + [[round(x + r, 5), y]]
fc = {'type': 'FeatureCollection', 'features': [{'type': 'Feature', 'id': 1, 'properties': {'name': 'Leith', 'kind': 'port', 'berths': 12}, 'geometry': {'type': 'Point', 'coordinates': [-3.17, 55.98]}}, {'type': 'Feature', 'properties': {'name': 'Zoë & <b>Cork</b>', 'berths': 4}, 'geometry': {'type': 'Point', 'coordinates': [-8.47, 51.9]}},
  {'type': 'Feature', 'properties': {'name': 'Shallow bank'}, 'geometry': {'type': 'Polygon', 'coordinates': [ring(-4, 54, 1.5), ring(-4, 54, .5)]}}, {'type': 'Feature', 'properties': {'name': 'Ferry'}, 'geometry': {'type': 'LineString', 'coordinates': [[-3.17, 55.98], [-1.5, 55], [-5, 53.3], [-6.2, 53.35]]}}, {'type': 'Feature', 'properties': {'name': 'nowhere'}, 'geometry': None}]}
out('ports.geojson', json.dumps(fc))
out('ports.topojson', json.dumps({'type': 'Topology', 'transform': {'scale': [.1, .1], 'translate': [-10, 50]}, 'objects': {'zones': {'type': 'GeometryCollection', 'geometries': [{'type': 'Polygon', 'arcs': [[0, 1]], 'properties': {'name': 'West'}}, {'type': 'Polygon', 'arcs': [[-2, 2]], 'properties': {'name': 'East'}}, {'type': 'Point', 'coordinates': [30, 30], 'id': 'p'}]}}, 'arcs': [[[0, 0], [20, 0]], [[20, 0], [0, 20], [-20, 0], [0, -20]], [[20, 0], [20, 0], [0, 20], [-20, 0]]]}))
pts = [(55.95 + .0008 * i + .002 * math.sin(i / 9), -3.2 + .0012 * i + .003 * math.cos(i / 14), 40 + 60 * math.sin(i / 30) + 30 * math.sin(i / 7), i) for i in range(300)]; tm = lambda i: '2024-05-01T%02d:%02d:%02dZ' % (9 + i * 15 // 3600, i * 15 // 60 % 60, i * 15 % 60)
out('walk.gpx', '<?xml version="1.0"?><gpx version="1.1" creator="hand" xmlns="http://www.topografix.com/GPX/1/1" xmlns:g="http://www.garmin.com/xmlschemas/TrackPointExtension/v1"><wpt lat="55.96" lon="-3.18"><name>Kiosk</name><desc>Coffee</desc></wpt><trk><name>Shore walk</name><trkseg>' + ''.join(f'<trkpt lat="{a:.6f}" lon="{b:.6f}"><ele>{c:.1f}</ele><time>{tm(i)}</time><extensions><g:TrackPointExtension><g:hr>{100 + i % 40}</g:hr></g:TrackPointExtension></extensions></trkpt>' for a, b, c, i in pts) + '</trkseg></trk></gpx>')
out('run.tcx', '<?xml version="1.0"?><TrainingCenterDatabase xmlns="http://www.garmin.com/xmlschemas/TrainingCenterDatabase/v2"><Activities><Activity Sport="Running"><Id>2024-05-01T09:00:00Z</Id><Lap StartTime="2024-05-01T09:00:00Z"><Calories>210</Calories><Track>' + ''.join(f'<Trackpoint><Time>{tm(i)}</Time><Position><LatitudeDegrees>{a:.6f}</LatitudeDegrees><LongitudeDegrees>{b:.6f}</LongitudeDegrees></Position><AltitudeMeters>{c:.1f}</AltitudeMeters><HeartRateBpm><Value>{120 + i % 30}</Value></HeartRateBpm></Trackpoint>' for a, b, c, i in pts) + '</Track></Lap></Activity></Activities></TrainingCenterDatabase>')
cc = lambda r: ' '.join(f'{x},{y},0' for x, y in r); kml = f'<?xml version="1.0" encoding="UTF-8"?><kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>Harbour places</name><NetworkLink><Link><href>https://maps.test/more.kml</href></Link></NetworkLink><Folder><name>Ports</name><Placemark><name>Leith</name><description><![CDATA[<b>Big</b> <script>alert(1)</script><img src=x onerror=alert(1)> port]]></description><ExtendedData><Data name="berths"><value>12</value></Data></ExtendedData><Point><coordinates>-3.17,55.98,0</coordinates></Point></Placemark></Folder><Placemark><name>Bank</name><Polygon><outerBoundaryIs><LinearRing><coordinates>{cc(ring(-4, 54, 1.5))}</coordinates></LinearRing></outerBoundaryIs><innerBoundaryIs><LinearRing><coordinates>{cc(ring(-4, 54, .5))}</coordinates></LinearRing></innerBoundaryIs></Polygon></Placemark></Document></kml>'
out('places.kml', kml)
with zipfile.ZipFile(os.path.join(D, 'places.kmz'), 'w', zipfile.ZIP_DEFLATED) as z: z.writestr('doc.kml', kml); z.writestr('files/a.txt', 'x')
def shp(name, f=lambda p: p):
    recs = b''
    for i, r in enumerate([ring(-4, 54, 1.5), ring(-1, 52, .8)]):
        r = [f(p) for p in r]; xs = [p[0] for p in r]; ys = [p[1] for p in r]; c = struct.pack('<I4dII', 5, min(xs), min(ys), max(xs), max(ys), 1, len(r)) + struct.pack('<I', 0) + b''.join(struct.pack('<2d', *p) for p in r); recs += struct.pack('>II', i + 1, len(c) // 2) + c
    out(name, struct.pack('>I5II', 9994, 0, 0, 0, 0, 0, (100 + len(recs)) // 2) + struct.pack('<II8d', 1000, 5, -6, 51, 0, 55, 0, 0, 0, 0) + recs)
shp('zones.shp'); shp('grid.shp', lambda p: [p[0] * 70000 + 500000, p[1] * 110000])
