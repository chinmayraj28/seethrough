"""Makes the sample files in this folder. Needs macOS (sips, afconvert, say), ffmpeg, cwebp, Pillow, numpy, tifffile, fontTools and astropy.
Everything here is synthetic. Run: python3 tests/fixtures/media/make.py"""
import base64, gzip, io, json, math, os, sqlite3, struct, subprocess, sys, tempfile, zipfile, zlib
import numpy as np
from PIL import Image, ImageDraw, ImageFont, PngImagePlugin

HERE = os.path.dirname(os.path.abspath(__file__))
TMP = tempfile.mkdtemp()
out = lambda n: os.path.join(HERE, n)
tmp = lambda n: os.path.join(TMP, n)
def run(*a): subprocess.run(a, check=True, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)
def write(n, b):
    with open(out(n), 'wb') as f: f.write(b)

def scene(w=480, h=320, text='Seethrough'):
    """A picture with an obvious top, left and colour order, so mistakes show."""
    y, x = np.mgrid[0:h, 0:w]
    a = np.zeros((h, w, 3), np.uint8)
    a[..., 0] = 230 - 120 * y // h; a[..., 1] = 190 - 60 * y // h; a[..., 2] = 150 + 80 * y // h
    im = Image.fromarray(a); d = ImageDraw.Draw(im)
    d.ellipse((w * .68, h * .1, w * .86, h * .37), fill=(250, 214, 90))
    d.polygon([(0, h), (w * .3, h * .4), (w * .62, h)], fill=(40, 84, 110))
    d.polygon([(w * .3, h), (w * .64, h * .55), (w, h)], fill=(28, 60, 72))
    for i, c in enumerate([(220, 40, 40), (40, 170, 70), (40, 90, 220)]): d.rectangle((12 + i * 26, 12, 34 + i * 26, 34), fill=c)
    d.text((14, h - 34), text, fill='white', font_size=22)
    return im
S = scene(); S.save(tmp('s.png'))

# ---- pictures
from PIL.TiffImagePlugin import IFDRational as Q
def exif(gps=True, orientation=1):
    e = Image.Exif(); e[271] = 'Testmaker'; e[272] = 'Model One'; e[274] = orientation; e[305] = 'make.py'; e[306] = '2024:05:06 07:08:09'
    sub = {}; sub[33434] = Q(1, 250); sub[33437] = Q(28, 10); sub[34855] = 200; sub[37386] = Q(35, 1); sub[36867] = '2024:05:06 07:08:09'; e._ifds[0x8769] = sub; e[0x8769] = sub
    if gps:
        g = {}; g[1] = 'S'; g[2] = (33.0, 51.0, 24.5); g[3] = 'E'; g[4] = (151.0, 12.0, 55.1); e._ifds[0x8825] = g; e[0x8825] = g
    return e
S.save(out('photo.jpg'), quality=82, exif=exif())
S.save(tmp('p.jpg'), quality=82)
turned = S.transpose(Image.Transpose.ROTATE_90); turned.save(out('turned.jpg'), quality=80, exif=exif(False, 6))
meta = PngImagePlugin.PngInfo(); meta.add_text('Comment', 'Made for tests')
S.save(tmp('q.png'), pnginfo=meta)
write('hidden-tail.png', open(tmp('q.png'), 'rb').read() + b'PK\x03\x04 secret after the end' * 20)
frames = []
for i in range(8):
    f = Image.new('RGB', (160, 90), (240, 244, 243)); ImageDraw.Draw(f).ellipse((10 + i * 16, 30, 40 + i * 16, 60), fill=(28, 95, 196)); frames.append(f)
frames[0].save(out('moving.gif'), save_all=True, append_images=frames[1:], duration=90, loop=0)
frames[0].save(out('moving.apng'), format='PNG', save_all=True, append_images=frames[1:], duration=90)
S.save(out('photo.webp'), quality=75, exif=exif().tobytes())
S.resize((240, 160)).save(out('photo.bmp'))
Image.new('RGBA', (64, 64), (0, 0, 0, 0)).save(tmp('i.png'))
ic = Image.new('RGBA', (256, 256), (0, 0, 0, 0)); ImageDraw.Draw(ic).ellipse((16, 16, 240, 240), fill=(212, 33, 58, 255)); ic.save(out('icon.ico'), sizes=[(16, 16), (32, 32), (256, 256)])
b = bytearray(open(out('icon.ico'), 'rb').read()); one = io.BytesIO(); ic.resize((32, 32)).save(one, 'ICO', sizes=[(32, 32)]); c = bytearray(one.getvalue()); c[2] = 2; c[10:14] = struct.pack('<HH', 5, 6); write('arrow.cur', c)
try: S.save(out('photo.avif'), quality=60)
except Exception: run('ffmpeg', '-y', '-i', tmp('s.png'), '-frames:v', '1', '-c:v', 'libsvtav1', '-crf', '35', '-pix_fmt', 'yuv420p', out('photo.avif'))
write('drawing.svg', b'''<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 300 200" onload="alert(1)"><script>alert(2)</script><rect width="300" height="200" fill="#e4ebea"/><circle cx="110" cy="100" r="60" fill="#1c5fc4"/><image href="https://tracker.example/p.png" width="10" height="10"/><rect x="170" y="50" width="90" height="100" fill="#e8850c"/></svg>''')
run('sips', '-s', 'format', 'heic', out('photo.jpg'), '--out', out('photo.heic'))
import tifffile
grey = np.linspace(0, 60000, 240 * 160).reshape(160, 240).astype(np.uint16)
with tifffile.TiffWriter(out('pages.tiff')) as t:
    t.write(np.array(S.resize((240, 160))), photometric='rgb', compression='deflate', predictor=True, software='make.py')
    t.write(grey, photometric='minisblack', compression='deflate')
    t.write(np.array(S.resize((240, 160))).transpose(2, 0, 1), photometric='rgb', planarconfig='separate')
    t.write((grey / 60000).astype(np.float32), photometric='minisblack')
    t.write(np.array(S.resize((256, 160))), photometric='rgb', tile=(64, 64), compression='deflate')
S.resize((240, 160)).save(out('lzw.tiff'), compression='tiff_lzw'); S.resize((240, 160)).save(out('jpeg.tiff'), compression='jpeg')
Image.open(tmp('s.png')).convert('1').save(out('fax.tiff'), compression='group4')
S.convert('CMYK').resize((240, 160)).save(out('cmyk.tiff'), compression='tiff_lzw')

# ---- camera raw: real containers around a JPEG preview, with no sensor data worth the name
jpg = open(tmp('p.jpg'), 'rb').read(); small = io.BytesIO(); S.resize((120, 80)).save(small, 'JPEG'); small = small.getvalue()
def tiff(tags, blobs, magic=42, le=True):
    """tags: (tag, type, value or bytes or ('at', name)); blobs: name -> bytes"""
    E = '<' if le else '>'; n = len(tags); at = 8 + 2 + n * 12 + 4; body = b''; where = {}
    for k, v in blobs.items(): where[k] = at + len(body); body += v + b'\0' * (len(v) % 2)
    ent = b''
    for t, ty, v in sorted(tags, key=lambda x: x[0]):
        if isinstance(v, tuple): ent += struct.pack(E + 'HHII', t, ty, 1, where[v[1]])
        elif isinstance(v, bytes):
            if len(v) <= 4: ent += struct.pack(E + 'HHI', t, ty, len(v)) + v.ljust(4, b'\0')
            else: ent += struct.pack(E + 'HHII', t, ty, len(v), at + len(body)); body += v + b'\0' * (len(v) % 2)
        elif ty == 3: ent += struct.pack(E + 'HHIHH', t, ty, 1, v, 0)
        else: ent += struct.pack(E + 'HHII', t, ty, 1, v)
    return (b'II' if le else b'MM') + struct.pack(E + 'HI', magic, 8) + struct.pack(E + 'H', n) + ent + struct.pack(E + 'I', 0) + body
base = [(256, 4, 6000), (257, 4, 4000), (271, 2, b'Testmaker\0'), (272, 2, b'Raw One\0'), (274, 3, 1), (259, 3, 6), (513, 4, ('at', 'j')), (514, 4, len(jpg))]
write('photo.nef', tiff(base, {'j': jpg, 's': small})); write('photo.arw', tiff(base, {'j': jpg})); write('photo.cr2', tiff(base, {'j': jpg}))
write('photo.dng', tiff(base + [(50706, 1, b'\1\4\0\0')], {'j': jpg})); write('photo.orf', tiff(base, {'j': jpg}, 0x4f52)); write('photo.rw2', tiff([(2, 3, 4000), (3, 3, 6000), (271, 2, b'Testmaker\0'), (46, 7, jpg)], {}, 0x55))
raf = bytearray(b'FUJIFILMCCD-RAW 0201FF000000' + b'Test X\0'.ljust(32, b'\0') + b'0100'); raf = raf.ljust(160, b'\0'); raf[84:92] = struct.pack('>II', 160, len(jpg)); write('photo.raf', bytes(raf) + jpg)
bx = lambda t, d: struct.pack('>I', len(d) + 8) + t + d
write('photo.cr3', bx(b'ftyp', b'crx \0\0\0\1crx isom') + bx(b'moov', bx(b'uuid', bytes.fromhex('85c0b687820f11e08111f4ce462b6a48') + bx(b'CMT1', tiff(base[:4], {})))) + bx(b'mdat', jpg))

# ---- pixmaps
P = S.resize((240, 160)); p = np.array(P); rgba = np.dstack([p, np.full(p.shape[:2], 255, np.uint8)])
P.save(out('photo.tga'), compression='tga_rle'); P.save(out('photo.pcx')); P.save(out('photo.ppm')); P.convert('L').save(out('photo.pgm')); P.convert('1').save(out('photo.pbm'))
write('photo.pam', b'P7\nWIDTH 240\nHEIGHT 160\nDEPTH 4\nMAXVAL 255\nTUPLTYPE RGB_ALPHA\nENDHDR\n' + rgba.tobytes())
write('plain.ppm', b'P3\n# plain text\n4 2 255\n255 0 0 0 255 0 0 0 255 255 255 255\n0 0 0 90 90 90 160 160 160 255 220 0\n')
def qoi(a):
    h, w, _ = a.shape; o = bytearray(b'qoif' + struct.pack('>IIBB', w, h, 4, 0)); seen = [(0, 0, 0, 0)] * 64; last = (0, 0, 0, 255); run_ = 0
    px = [tuple(int(v) for v in q) for q in a.reshape(-1, 4)]
    for i, q in enumerate(px):
        if q == last:
            run_ += 1
            if run_ == 62 or i == len(px) - 1: o.append(0xc0 | (run_ - 1)); run_ = 0
            continue
        if run_: o.append(0xc0 | (run_ - 1)); run_ = 0
        k = (q[0] * 3 + q[1] * 5 + q[2] * 7 + q[3] * 11) % 64
        if seen[k] == q: o.append(k)
        else:
            seen[k] = q; d = [((q[c] - last[c] + 128) % 256) - 128 for c in range(3)]; rg, bg = d[0] - d[1], d[2] - d[1]
            if all(-2 <= v <= 1 for v in d): o.append(0x40 | (d[0] + 2) << 4 | (d[1] + 2) << 2 | (d[2] + 2))
            elif -32 <= d[1] <= 31 and -8 <= rg <= 7 and -8 <= bg <= 7: o += bytes([0x80 | (d[1] + 32), (rg + 8) << 4 | (bg + 8)])
            else: o += bytes([0xfe, *q[:3]])
        last = q
    return bytes(o + b'\0' * 7 + b'\1')
write('photo.qoi', qoi(rgba))
def c565(c): return (int(c[0]) >> 3) << 11 | (int(c[1]) >> 2) << 5 | int(c[2]) >> 3
def ex(v): return np.array([(v >> 11) * 255 / 31, ((v >> 5) & 63) * 255 / 63, (v & 31) * 255 / 31])
def dds(kind):
    h, w = 160, 240; body = b''
    for y in range(0, h, 4):
        for x in range(0, w, 4):
            q = p[y:y + 4, x:x + 4].reshape(-1, 3).astype(float); hi, lo = c565(q.max(0)), c565(q.min(0))
            if hi == lo: idx = 0; hi, lo = max(hi, lo), min(hi, lo)
            else:
                A, B = ex(hi), ex(lo); pal = np.array([A, B, (2 * A + B) / 3, (A + 2 * B) / 3]); idx = 0
                for i, v in enumerate(q): idx |= int(((pal - v) ** 2).sum(1).argmin()) << (2 * i)
            if kind == b'DXT5': body += bytes([255, 255]) + b'\0' * 6
            if kind == b'DXT3': body += b'\xff' * 8
            body += struct.pack('<HHI', hi, lo, idx)
    head = struct.pack('<7I', 124, 0x1007, h, w, len(body), 0, 0) + b'\0' * 44 + struct.pack('<II', 32, 4) + kind + b'\0' * 20 + struct.pack('<5I', 0x1000, 0, 0, 0, 0)
    return b'DDS ' + head + body
write('bc1.dds', dds(b'DXT1')); write('bc3.dds', dds(b'DXT5')); P.convert('RGBA').save(out('plain.dds'))
def hdr():
    h, w = 160, 240; y, x = np.mgrid[0:h, 0:w]; f = (p / 255.0) ** 2.2; f += 40 * np.exp(-((x - 185) ** 2 + (y - 38) ** 2) / 160)[..., None] * np.array([1, .8, .4])
    m = f.max(2); e = np.ceil(np.log2(np.maximum(m, 1e-9))); q = np.clip(f / (2.0 ** e)[..., None] * 256, 0, 255).astype(np.uint8); rg = np.dstack([q, (e + 128).astype(np.uint8)]); o = b'#?RADIANCE\nFORMAT=32-bit_rle_rgbe\nSOFTWARE=make.py\n\n-Y 160 +X 240\n'
    for r in rg:
        o += bytes([2, 2, w >> 8, w & 255])
        for c in range(4):
            for i in range(0, w, 128): s = r[i:i + 128, c].tobytes(); o += bytes([len(s)]) + s
    return o
write('light.hdr', hdr())

# ---- scans
def head_phantom(n, z=0.0):
    y, x = np.mgrid[-1:1:n * 1j, -1:1:n * 1j]; a = np.zeros((n, n))
    def e(cx, cy, rx, ry, v, rz=1.0):
        k = 1 - (z / rz) ** 2
        if k > 0: a[((x - cx) / (rx * k ** .5)) ** 2 + ((y - cy) / (ry * k ** .5)) ** 2 < 1] = v
    e(0, 0, .74, .92, 1000, .95); e(0, 0, .67, .85, 40, .88); e(-.22, .05, .12, .34, 5, .5); e(.22, .05, .12, .34, 5, .5); e(.3, -.45, .13, .1, 85, .3)
    return a
def el(g, e, vr, v, implicit=False):
    if isinstance(v, str): v = v.encode(); v += b' ' * (len(v) % 2) if vr != 'UI' else b'\0' * (len(v) % 2)
    t = struct.pack('<HH', g, e)
    if implicit: return t + struct.pack('<I', len(v)) + v
    return t + vr.encode() + (struct.pack('<HI', 0, len(v)) if vr in ('OB', 'OW', 'SQ', 'UN') else struct.pack('<H', len(v))) + v
US = lambda v: struct.pack('<H', v)
def dicom(syntax, pixels, w, h, bits=16, stored=12, frames=1, photo='MONOCHROME2', samples=1, extra=b'', encaps=None, magic=True, name='EXAMPLE^PAT'):
    im = syntax == '1.2.840.10008.1.2'; L = lambda *a: el(*a, implicit=im)
    meta = el(2, 0x10, 'UI', syntax); meta = el(2, 0, 'UL', struct.pack('<I', len(meta))) + meta
    d = L(8, 0x20, 'DA', '20240506') + L(8, 0x60, 'CS', 'CT') + L(8, 0x1030, 'LO', 'Synthetic head')
    if name: d += L(0x10, 0x10, 'PN', name) + L(0x10, 0x20, 'LO', 'T-0001') + L(0x10, 0x30, 'DA', '19700102') + L(0x10, 0x40, 'CS', 'O')
    d += L(0x18, 0x15, 'CS', 'HEAD') + L(0x28, 2, 'US', US(samples)) + L(0x28, 4, 'CS', photo)
    if samples > 1: d += L(0x28, 6, 'US', US(0))
    if frames > 1: d += L(0x28, 8, 'IS', str(frames))
    d += L(0x28, 0x10, 'US', US(h)) + L(0x28, 0x11, 'US', US(w)) + L(0x28, 0x30, 'DS', '0.9\\0.9') + L(0x28, 0x100, 'US', US(bits)) + L(0x28, 0x101, 'US', US(stored)) + L(0x28, 0x102, 'US', US(stored - 1)) + L(0x28, 0x103, 'US', US(0)) + extra
    if encaps is None: d += L(0x7fe0, 0x10, 'OW', pixels)
    else:
        d += struct.pack('<HH', 0x7fe0, 0x10) + b'OB\0\0\xff\xff\xff\xff' + struct.pack('<HHI', 0xfffe, 0xe000, 0)
        for f in encaps: f += b'\0' * (len(f) % 2); d += struct.pack('<HHI', 0xfffe, 0xe000, len(f)) + f
        d += struct.pack('<HHI', 0xfffe, 0xe0dd, 0)
    return (b'\0' * 128 + b'DICM' + meta if magic else b'') + d
W = el(0x28, 0x1050, 'DS', '40') + el(0x28, 0x1051, 'DS', '120') + el(0x28, 0x1052, 'DS', '-1024') + el(0x28, 0x1053, 'DS', '1')
rng = np.random.default_rng(1)
sl = lambda z, n=192: (np.clip(head_phantom(n, z) + 1024 + rng.normal(0, 4, (n, n)), 0, 4095)).astype('<u2')
write('head.dcm', dicom('1.2.840.10008.1.2.1', sl(0).tobytes(), 192, 192, extra=W))
write('frames.dcm', dicom('1.2.840.10008.1.2.1', b''.join(sl(z, 96).tobytes() for z in np.linspace(-.8, .8, 12)), 96, 96, frames=12, extra=W, name=''))
def rle(a):
    segs = []
    for raw in ((a >> 8).astype(np.uint8), (a & 255).astype(np.uint8)):
        s = b''
        for r in raw:
            i = 0; r = r.tobytes()
            while i < len(r):
                j = i
                while j < len(r) and r[j] == r[i] and j - i < 128: j += 1
                if j - i > 2: s += bytes([257 - (j - i), r[i]]); i = j
                else: s += bytes([0, r[i]]); i += 1
        segs.append(s + b'\0' * (len(s) % 2))
    o = [64, 64 + len(segs[0])]; return struct.pack('<16I', 2, *o, *([0] * 13)) + b''.join(segs)
write('packed.dcm', dicom('1.2.840.10008.1.2.5', None, 192, 192, extra=W, encaps=[rle(sl(.2))]))
write('colour.dcm', dicom('1.2.840.10008.1.2.4.50', None, 480, 320, 8, 8, photo='YBR_FULL_422', samples=3, encaps=[jpg]))
write('old.dcm', dicom('1.2.840.10008.1.2', sl(0, 128).tobytes(), 128, 128, magic=False))
write('jpeg2000.dcm', dicom('1.2.840.10008.1.2.4.90', None, 192, 192, encaps=[b'\xff\x4f\xff\x51' + b'\0' * 60]))
n = 64; vol = np.stack([head_phantom(n, z)[::-1] for z in np.linspace(-1, 1, n)]).astype('<i2')
def nii(v, dim, dt, bp, mm, more=1):
    h = bytearray(348); struct.pack_into('<i', h, 0, 348); struct.pack_into('<8h', h, 40, 4 if more > 1 else 3, *dim, more, 1, 1, 1); struct.pack_into('<2h', h, 70, dt, bp); struct.pack_into('<8f', h, 76, 1, *mm, 2, 0, 0, 0); struct.pack_into('<f', h, 108, 352); struct.pack_into('<f', h, 112, 1); h[123] = 10; h[148:158] = b'Test brain'; struct.pack_into('<h', h, 254, 1)
    for i in range(3): struct.pack_into('<4f', h, 280 + 16 * i, *[mm[i] if i == k else 0 for k in range(3)], 0)
    h[344:348] = b'n+1\0'; return bytes(h) + b'\0' * 4 + v
write('brain.nii', nii(vol.tobytes(), (n, n, n), 4, 16, (3, 3, 3)))
write('brain4d.nii.gz', gzip.compress(nii(b''.join((vol[::2, ::2, ::2] * (1 + k * .4)).astype('<i2').tobytes() for k in range(4)), (32, 32, 32), 4, 16, (6, 6, 6), 4)))
from astropy.io import fits
y, x = np.mgrid[0:256, 0:256]; g = 30 * np.exp(-np.hypot((x - 128) * .8 + (y - 128) * .5, (y - 128) * 1.6 - (x - 128) * .5) / 18) * 40 + rng.normal(100, 3, (256, 256))
for _ in range(60): sx, sy, a = rng.integers(4, 252), rng.integers(4, 252), rng.exponential(600); g += a * np.exp(-((x - sx) ** 2 + (y - sy) ** 2) / 3)
hd = fits.PrimaryHDU(g.astype('>f4')); hd.header['OBJECT'] = 'Test galaxy'; hd.header['TELESCOP'] = 'Synthetic'; hd.header['EXPTIME'] = 120.0; hd.header['BUNIT'] = 'adu'
fits.HDUList([hd, fits.ImageHDU(np.stack([(g * k).astype('>i2') for k in (1, 2, 3)]), name='CUBE'), fits.BinTableHDU.from_columns([fits.Column('A', 'E', array=np.arange(4.))], name='LIST')]).writeto(out('galaxy.fits'), overwrite=True)

# ---- design files
buf = io.BytesIO(); S.save(buf, 'PNG'); png = buf.getvalue()
def zipped(n, files):
    with zipfile.ZipFile(out(n), 'w', zipfile.ZIP_DEFLATED) as z:
        for k, v in files: z.writestr(zipfile.ZipInfo(k), v)
zipped('page.sketch', [('document.json', '{}'), ('meta.json', json.dumps({'appVersion': '99.1', 'fonts': ['B612-Regular'], 'pagesAndArtboards': {'a': {'name': 'Home', 'artboards': {'b': {'name': 'Phone'}, 'c': {'name': 'Desktop'}}}}})), ('previews/preview.png', png)])
zipped('page.fig', [('canvas.fig', b'fig-kiwi' + b'\0' * 20), ('thumbnail.png', png), ('meta.json', '{"file_name":"Checkout flow"}')])
zipped('page.xd', [('mimetype', 'application/vnd.adobe.sparkler.project+dcxucf'), ('preview.png', png), ('thumbnail.png', small)])
zipped('paint.kra', [('mimetype', 'application/x-krita'), ('maindoc.xml', '<DOC><IMAGE width="480" height="320" name="x"><layers><layer name="Ink"/><layer name="Sky"/></layers></IMAGE></DOC>'), ('mergedimage.png', png), ('preview.png', png)])
zipped('paint.ora', [('mimetype', 'image/openraster'), ('stack.xml', '<image w="480" h="320"><stack><layer name="Hills" src="data/a.png"/><layer name="Sky" src="data/b.png"/></stack></image>'), ('mergedimage.png', png), ('Thumbnails/thumbnail.png', png)])
zipped('paint.procreate', [('Document.archive', b'bplist00'), ('QuickLook/Thumbnail.png', png)])
af = b'\0\xffKA\x0a\0\0\0' + bytes(rng.integers(0, 255, 4000, np.uint8)); write('page.afdesign', af + png + b'\0' * 50)
xm = '<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description xmlns:xmp="http://ns.adobe.com/xap/1.0/" xmp:CreatorTool="Adobe InDesign 19.0"><xmp:Thumbnails><rdf:Alt><rdf:li><xmpGImg:image xmlns:xmpGImg="http://ns.adobe.com/xap/1.0/g/img/">' + base64.b64encode(small).decode() + '</xmpGImg:image></rdf:li></rdf:Alt></xmp:Thumbnails></rdf:Description></rdf:RDF></x:xmpmeta>'
write('page.indd', bytes.fromhex('0606edf5d81d46e5bd31efe7fe74b71d') + b'DOCUMENT' + b'\0' * 4000 + xm.encode() + b'\0' * 100)
th = np.array(S.resize((128, 85)).convert('RGBA'))[::-1].tobytes(); write('scene.blend', b'BLENDER-v402' + b'REND' + struct.pack('<iQii', 8, 0, 0, 1) + b'\0' * 8 + b'TEST' + struct.pack('<iQii', len(th) + 8, 0, 0, 1) + struct.pack('<ii', 128, 85) + th + b'ENDB' + b'\0' * 20)
write('packed.blend', gzip.compress(open(out('scene.blend'), 'rb').read()))
ps = b'%!PS-Adobe-3.0 EPSF-3.0\n%%BoundingBox: 0 0 480 320\n%%Title: (Test drawing)\n%%Creator: make.py\n%%CreationDate: 2024-05-06\n'
gy = np.array(S.convert('L').resize((120, 80))); ep = ps + b'%%BeginPreview: 120 80 8 160\n' + b'\n'.join(b'% ' + (255 - r).tobytes().hex().encode() for r in gy) + b'\n%%EndPreview\n%%EndComments\n0 0 moveto 10 10 lineto stroke\n%%EOF\n'; write('preview.eps', ep)
ti = io.BytesIO(); S.resize((240, 160)).save(ti, 'TIFF', compression='tiff_lzw'); ti = ti.getvalue(); pp = ps + b'showpage\n%%EOF\n'; write('dos.eps', b'\xc5\xd0\xd3\xc6' + struct.pack('<6IH', 30, len(pp), 0, 0, 30 + len(pp), len(ti), 0xffff) + pp + ti); write('bare.eps', pp)
db = tmp('c.db'); q = sqlite3.connect(db); q.execute('create table CanvasPreview(ImageData blob)'); q.execute('create table Canvas(CanvasWidth real, CanvasHeight real, CanvasResolution real)'); q.execute('create table Layer(LayerName text)'); q.execute('insert into CanvasPreview values(?)', (png,)); q.execute('insert into Canvas values(4800,3200,350)'); q.executemany('insert into Layer values(?)', [('Line art',), ('Flats',)]); q.commit(); q.close()
sq = open(db, 'rb').read(); write('paint.clip', b'CSFCHUNK' + b'\0' * 16 + b'CHNKHead' + struct.pack('>Q', 16) + b'\0' * 16 + b'CHNKSQLi' + struct.pack('>Q', len(sq)) + sq + b'CHNKFoot' + b'\0' * 8)

# ---- animation and sketch
K = lambda a, b: {'a': 1, 'k': [{'t': 0, 's': a, 'i': {'x': [.5], 'y': [1]}, 'o': {'x': [.5], 'y': [0]}}, {'t': 60, 's': b, 'i': {'x': [.5], 'y': [1]}, 'o': {'x': [.5], 'y': [0]}}, {'t': 120, 's': a}]}
V = lambda v: {'a': 0, 'k': v}
def lay(i, shape, color, pos, rot=V(0), x=None):
    if x: rot = dict(rot, x=x)
    return {'ddd': 0, 'ind': i, 'ty': 4, 'nm': f'Layer {i}', 'sr': 1, 'ks': {'o': V(100), 'r': rot, 'p': pos, 'a': V([0, 0, 0]), 's': V([100, 100, 100])}, 'ao': 0, 'shapes': [{'ty': 'gr', 'it': [shape, {'ty': 'fl', 'c': V(color), 'o': V(100), 'r': 1}, {'ty': 'tr', 'p': V([0, 0]), 'a': V([0, 0]), 's': V([100, 100]), 'r': V(0), 'o': V(100)}]}], 'ip': 0, 'op': 120, 'st': 0, 'bm': 0}
lot = {'v': '5.7.0', 'fr': 60, 'ip': 0, 'op': 120, 'w': 400, 'h': 240, 'nm': 'Two shapes', 'ddd': 0, 'assets': [{'id': 'im', 'w': 10, 'h': 10, 'u': 'https://cdn.example/', 'p': 'a.png', 'e': 0}], 'layers': [
    lay(1, {'ty': 'rc', 'd': 1, 's': V([70, 70]), 'p': V([0, 0]), 'r': V(8)}, [.91, .52, .05, 1], K([90, 120, 0], [310, 120, 0]), K([0], [180]), 'var $bm_rt = time * 90;'), lay(2, {'ty': 'el', 'd': 1, 's': V([90, 90]), 'p': V([0, 0])}, [.11, .37, .77, 1], K([310, 120, 0], [90, 120, 0]))]}
lj = json.dumps(lot); zipped('shapes.lottie', [('manifest.json', '{"version":"1.0","generator":"make.py","animations":[{"id":"one"}]}'), ('animations/one.json', lj), ('animations/two.json', lj.replace('0.11', '0.8'))])
E = lambda t, x, y, w, h, **k: dict({'id': f'{t}{x}{y}', 'type': t, 'x': x, 'y': y, 'width': w, 'height': h, 'angle': 0, 'strokeColor': '#1e1e1e', 'backgroundColor': 'transparent', 'fillStyle': 'solid', 'strokeWidth': 2, 'strokeStyle': 'solid', 'roughness': 1, 'opacity': 100, 'seed': 7, 'isDeleted': False}, **k)
T = lambda x, y, s, **k: E('text', x, y, len(s.split('\n')[0]) * 11, 25 * (s.count('\n') + 1), text=s, fontSize=20, fontFamily=1, textAlign='left', **k)
write('board.excalidraw', json.dumps({'type': 'excalidraw', 'version': 2, 'source': 'https://excalidraw.com', 'elements': [
    E('rectangle', 0, 0, 180, 90, backgroundColor='#a5d8ff', roundness={'type': 3}), T(45, 32, 'Upload'), E('arrow', 190, 45, 110, 0, points=[[0, 0], [110, 0]], endArrowhead='arrow'), E('diamond', 310, -15, 160, 120, backgroundColor='#ffec99', fillStyle='hachure'), T(352, 32, 'Valid?'),
    E('arrow', 390, 110, 60, 110, points=[[0, 0], [60, 40], [0, 110]], roundness={'type': 2}, strokeColor='#e03131', strokeStyle='dashed', endArrowhead='triangle'), E('ellipse', 310, 230, 160, 90, backgroundColor='#ffc9c9', fillStyle='cross-hatch', strokeColor='#e03131'), T(350, 262, 'Refuse'),
    E('freedraw', 20, 160, 200, 60, points=[[i * 4, 30 * math.sin(i / 5)] for i in range(50)], strokeColor='#2f9e44'), E('rectangle', 60, 250, 90, 50, angle=.4, strokeStyle='dotted', backgroundColor='#b2f2bb'), E('image', 520, 0, 180, 120, fileId='f1'), T(520, 140, 'Two lines\nof text'), T(0, 400, 'old password hint', isDeleted=True)],
    'appState': {'viewBackgroundColor': '#ffffff'}, 'files': {'f1': {'mimeType': 'image/png', 'id': 'f1', 'dataURL': 'data:image/png;base64,' + base64.b64encode(png).decode()}}}).encode())

# ---- sound
rate = 44100; t = np.arange(rate * 6) / rate; tone = np.zeros((len(t), 2))
for k, (f, s) in enumerate([(220, 0), (277, 1), (330, 2), (440, 3), (554, 4), (660, 5)]):
    m = (t >= s); env = np.where(m, np.exp(-(t - s) * 2.2), 0)
    for q_ in range(1, 6): tone[:, k % 2] += env * np.sin(2 * np.pi * f * q_ * t) / q_ ** 1.5 * .35; tone[:, 1 - k % 2] += env * np.sin(2 * np.pi * f * q_ * t) / q_ ** 1.5 * .15
raw = (np.clip(tone, -1, 1) * 30000).astype('<i2').tobytes()
with open(tmp('t.wav'), 'wb') as f: f.write(b'RIFF' + struct.pack('<I', 36 + len(raw)) + b'WAVEfmt ' + struct.pack('<IHHIIHH', 16, 1, 2, rate, rate * 4, 4, 16) + b'data' + struct.pack('<I', len(raw)) + raw)
M = ['-metadata', 'title=Rising steps', '-metadata', 'artist=Test Tones', '-metadata', 'album=Fixtures', '-metadata', 'date=2024', '-metadata', 'genre=Electronic', '-metadata', 'track=3/9', '-metadata', 'comment=Synthetic']
Image.open(tmp('s.png')).crop((0, 0, 320, 320)).save(tmp('cover.jpg'), quality=75)
ff = lambda *a: run('ffmpeg', '-y', '-i', tmp('t.wav'), *a)
run('ffmpeg', '-y', '-i', tmp('t.wav'), '-i', tmp('cover.jpg'), '-map', '0', '-map', '1', '-c:v', 'copy', '-c:a', 'libmp3lame', '-q:a', '5', '-disposition:v', 'attached_pic', '-metadata:s:v', 'title=Album cover', '-metadata:s:v', 'comment=Cover (front)', *M, '-id3v2_version', '3', '-write_id3v1', '1', out('steps.mp3'))
run('ffmpeg', '-y', '-i', tmp('t.wav'), '-i', tmp('cover.jpg'), '-map', '0', '-map', '1', '-c:v', 'copy', '-c:a', 'aac', '-b:a', '96k', '-disposition:v', 'attached_pic', *M, out('steps.m4a'))
run('ffmpeg', '-y', '-t', '2', '-i', tmp('t.wav'), '-i', tmp('cover.jpg'), '-map', '0', '-map', '1', '-c:v', 'copy', '-c:a', 'flac', '-disposition:v', 'attached_pic', *M, out('steps.flac'))
ff('-c:a', 'libvorbis', '-q:a', '2', *M, out('steps.ogg')); ff('-c:a', 'libopus', '-b:a', '48k', *M, out('steps.opus')); ff('-c:a', 'libopus', '-b:a', '48k', *M, '-f', 'webm', out('steps.weba'))
ff('-t', '2', '-ac', '1', '-ar', '22050', *M, out('steps.wav')); ff('-t', '2', '-ac', '1', '-ar', '22050', *M, '-write_id3v2', '1', out('steps.aiff')); ff('-c:a', 'wmav2', '-b:a', '64k', *M, out('steps.wma')); ff('-c:a', 'aac', '-b:a', '64k', out('steps.aac')); ff('-t', '2', '-c:a', 'alac', *M, out('lossless.m4a'))
run('afconvert', '-f', 'caff', '-d', 'LEI16@22050', '-c', '1', out('steps.wav'), out('steps.caf'))
write('steps.amr', b'#!AMR\n' + (b'\x3c' + b'\x55' * 31) * 100)

# ---- film
V2 = ['-f', 'lavfi', '-i', 'testsrc2=size=480x270:rate=30:duration=4']
run('ffmpeg', '-y', *V2, '-t', '4', '-i', tmp('t.wav'), '-c:v', 'libx264', '-crf', '32', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '64k', '-metadata', 'title=Test pattern', '-metadata', 'location=+48.8584+002.2945/', '-metadata', 'creation_time=2024-05-06T07:08:09Z', '-metadata:s:a', 'language=fra', '-movflags', '+faststart', out('film.mp4'))
run('ffmpeg', '-y', *V2, '-t', '4', '-i', tmp('t.wav'), '-c:v', 'libvpx-vp9', '-crf', '45', '-b:v', '0', '-c:a', 'libopus', '-b:a', '48k', '-metadata', 'title=Test pattern', out('film.webm'))
with open(tmp('s.srt'), 'w') as f: f.write('1\n00:00:00,500 --> 00:00:02,000\nHello\n')
run('ffmpeg', '-y', *V2, '-t', '4', '-i', tmp('t.wav'), '-i', tmp('s.srt'), '-map', '0:v', '-map', '1:a', '-map', '1:a', '-map', '2', '-c:v', 'libx265', '-crf', '36', '-pix_fmt', 'yuv420p10le', '-c:a', 'flac', '-ar', '22050', '-c:s', 'srt', '-metadata:s:a:0', 'language=eng', '-metadata:s:a:1', 'language=deu', '-metadata:s:a:1', 'title=Commentary', '-attach', tmp('s.srt'), '-metadata:s:t', 'mimetype=text/plain', '-metadata:s:t', 'filename=notes.txt', out('film.mkv'))
run('ffmpeg', '-y', *V2, '-t', '1', '-c:v', 'prores_ks', '-profile:v', '0', '-s', '160x90', out('film.mov'))
run('ffmpeg', '-y', *V2, '-t', '4', '-i', tmp('t.wav'), '-c:v', 'mpeg4', '-vtag', 'XVID', '-q:v', '12', '-c:a', 'libmp3lame', '-b:a', '64k', '-metadata', 'title=Test pattern', out('film.avi'))
run('ffmpeg', '-y', *V2, '-t', '4', '-i', tmp('t.wav'), '-c:v', 'wmv2', '-b:v', '200k', '-c:a', 'wmav2', '-b:a', '64k', '-metadata', 'title=Test pattern', out('film.wmv'))
run('ffmpeg', '-y', *V2, '-t', '4', '-i', tmp('t.wav'), '-c:v', 'mpeg2video', '-b:v', '300k', '-c:a', 'mp2', '-b:a', '64k', '-f', 'mpegts', out('film.m2ts')); run('ffmpeg', '-y', *V2, '-c:v', 'mpeg2video', '-b:v', '300k', out('film.mpg')); run('ffmpeg', '-y', *V2, '-c:v', 'flv', '-b:v', '200k', out('film.flv'))

# ---- music
def vlq(n):
    o = [n & 127]; n >>= 7
    while n: o.append(n & 127 | 128); n >>= 7
    return bytes(o[::-1])
def track(ev):
    b, last = b'', 0
    for at, d in sorted(ev, key=lambda x: x[0]): b += vlq(at - last) + d; last = at
    b += b'\0\xff\x2f\0'; return b'MTrk' + struct.pack('>I', len(b)) + b
def text(k, s): return bytes([0xff, k, len(s)]) + s.encode()
q4 = 480; mel, bass, drum = [(0, text(3, 'Melody')), (0, b'\xc0\x49')], [(0, text(3, 'Bass')), (0, b'\xc1\x21')], [(0, text(3, 'Kit'))]
for bar in range(8):
    root = [45, 41, 48, 43][bar % 4]
    for i, k in enumerate([0, 2, 4, 7, 9, 7, 4, 2]): a = bar * 4 * q4 + i * q4 // 2; mel += [(a, bytes([0x90, root + 24 + k, 70 + i * 6])), (a + q4 // 2 - 20, bytes([0x80, root + 24 + k, 0]))]
    for i in range(4): a = (bar * 4 + i) * q4; bass += [(a, bytes([0x91, root - 5 * (i % 2) , 90])), (a + q4 - 40, bytes([0x81, root - 5 * (i % 2), 0]))]; drum += [(a, bytes([0x99, 36 if i % 2 == 0 else 38, 100])), (a + 60, bytes([0x89, 36 if i % 2 == 0 else 38, 0])), (a + q4 // 2, b'\x99\x2a\x50'), (a + q4 // 2 + 60, b'\x89\x2a\0')]
write('tune.mid', b'MThd' + struct.pack('>IHHH', 6, 1, 4, q4) + track([(0, text(3, 'Fixture tune')), (0, b'\xff\x51\x03' + (500000).to_bytes(3, 'big')), (0, b'\xff\x58\x04\x04\x02\x18\x08'), (0, b'\xff\x59\x02\x00\x01')]) + track(mel) + track(bass) + track(drum))

# ---- fonts, cut down from the open B612 family already in this project
from fontTools import subset
from fontTools.ttLib import TTFont, TTCollection
from fontTools.fontBuilder import FontBuilder
from fontTools.pens.ttGlyphPen import TTGlyphPen
ROOT = os.path.join(HERE, '..', '..', '..', 'node_modules', '@fontsource', 'b612', 'files')
def sub(n):
    f = TTFont(os.path.join(ROOT, n)); o = subset.Options(); o.name_IDs = ['*']; o.layout_features = ['*']; q = subset.Subsetter(o); q.populate(unicodes=range(32, 383)); q.subset(f); f.flavor = None; return f
sub('b612-latin-400-normal.woff').save(out('b612.ttf'))
f = TTFont(out('b612.ttf')); f.flavor = 'woff'; f.save(out('b612.woff'))
f = TTFont(out('b612.ttf')); f.flavor = 'woff2'; f.save(out('b612.woff2'))
c = TTCollection(); c.fonts = [TTFont(out('b612.ttf')), sub('b612-latin-700-normal.woff')]; c.save(out('b612.ttc'))
fb = FontBuilder(1000, isTTF=True); letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz,'
order = ['.notdef', 'space'] + [f'g{ord(k)}' for k in letters]; fb.setupGlyphOrder(order); fb.setupCharacterMap({32: 'space', **{ord(k): f'g{ord(k)}' for k in letters}})
def box(w, top):
    p = TTGlyphPen(None); p.moveTo((60, 0)); p.lineTo((60, top)); p.lineTo((60 + w, top)); p.lineTo((60 + w, 0)); p.closePath(); return p.glyph()
gl = {'.notdef': box(300, 700), 'space': TTGlyphPen(None).glyph(), **{f'g{ord(k)}': box(80, 700 if k.isupper() else 200 + (ord(k) * 37) % 400) for k in letters}}
fb.setupGlyf(gl); fb.setupHorizontalMetrics({k: (500 if k != 'space' else 300, 60) for k in order}); fb.setupHorizontalHeader(ascent=800, descent=-200); fb.setupNameTable({'familyName': 'Bars Variable', 'styleName': 'Regular', 'licenseDescription': 'Public domain'}); fb.setupOS2(fsType=2, sTypoAscender=800, usWinAscent=800, usWinDescent=200); fb.setupPost()
fb.setupFvar([('wght', 100, 100, 900, 'Weight'), ('XHGT', 0, 0, 300, 'Height')], [{'location': {'wght': 100, 'XHGT': 0}, 'stylename': 'Thin'}, {'location': {'wght': 900, 'XHGT': 0}, 'stylename': 'Black'}])
from fontTools.ttLib.tables.TupleVariation import TupleVariation
fb.setupGvar({k: [TupleVariation({'wght': (0, 1, 1)}, [(0, 0), (0, 0), (280, 0), (280, 0)] + [(0, 0)] * 4), TupleVariation({'XHGT': (0, 1, 1)}, [(0, 0), (0, 200), (0, 200), (0, 0)] + [(0, 0)] * 4)] for k in order if k not in ('space',)}); fb.save(out('bars-variable.ttf'))
