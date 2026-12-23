"""Program files for the program viewer. Needs clang, javac and openssl. Everything is generated here except
launcher.exe, which is the small MIT-licensed console launcher that ships with setuptools (pass its path)."""
import os, sys, struct, random, subprocess, shutil, tempfile, py_compile
D = os.path.dirname(os.path.abspath(__file__)); T = tempfile.mkdtemp(); random.seed(5)
out = lambda n, b: open(os.path.join(D, n), 'wb').write(b)
run = lambda *a: subprocess.run(a, cwd=T, check=True, capture_output=True)
put = lambda n, s: open(os.path.join(T, n), 'w').write(s)
exe = open(sys.argv[1], 'rb').read(); out('launcher.exe', exe)

# A signature made with a throwaway key, in the place Windows expects it. It does not verify; the viewer says "not checked".
run('openssl', 'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', 'k', '-out', 'c', '-days', '365', '-subj', '/CN=Harbour Test Signing/O=Harbour Test')
put('m', 'x'); run('openssl', 'cms', '-sign', '-in', 'm', '-signer', 'c', '-inkey', 'k', '-outform', 'DER', '-out', 's', '-nodetach')
sig = open(os.path.join(T, 's'), 'rb').read(); b = bytearray(exe + bytes(-len(exe) % 8)); at = len(b); pe = struct.unpack_from('<I', b, 60)[0]
wide = struct.unpack_from('<H', b, pe + 24)[0] == 0x20b; d = pe + 24 + (112 if wide else 96) + 32
sig += bytes(-len(sig) % 8); struct.pack_into('<II', b, d, at, len(sig) + 8); out('signed.exe', bytes(b) + struct.pack('<IHH', len(sig) + 8, 0x200, 2) + sig)
b = bytearray(exe); s = pe + 24 + struct.unpack_from('<H', b, pe + 20)[0]; b[s:s + 8] = b'UPX0\0\0\0\0'; b[s + 40:s + 48] = b'UPX1\0\0\0\0'; out('packed.exe', bytes(b))

put('t.c', 'extern int puts(const char*); int tide_level = 4; int high_water(int x){ puts("high water"); return x*2; }')
run('clang', '-target', 'x86_64-linux-gnu', '-c', 't.c', '-o', 't.o'); shutil.copy(os.path.join(T, 't.o'), os.path.join(D, 'tide.o'))
put('m.c', '#include <stdio.h>\nint main(void){ puts("The tide is in at quay four."); return 0; }')
run('clang', '-arch', 'x86_64', '-arch', 'arm64', '-mmacosx-version-min=12.0', 'm.c', '-o', 'tide-mac'); shutil.copy(os.path.join(T, 'tide-mac'), os.path.join(D, 'tide-mac'))
put('Tide.java', 'import java.util.*; public final class Tide implements Comparable<Tide> { private final int level; static final double PI = 3.14; public Tide(int l){level=l;} public int compareTo(Tide o){return Integer.compare(level,o.level);} static List<String> names(String[] a,int n) throws Exception { Runtime.getRuntime(); return Arrays.asList(a);} }')
run('javac', 'Tide.java'); shutil.copy(os.path.join(T, 'Tide.class'), os.path.join(D, 'Tide.class'))
put('tide.py', 'import os\nLIMIT = 12.5\nNAMES = ("Leith", "Cork", 2**70, {1,2})\ndef high(x, *, y=2):\n    """Doc."""\n    return [os.path.join("a", str(i)) for i in range(x*y)]\nclass Boat:\n    kind = "sloop"\n    def sail(self): return high(3)\n')
py_compile.compile(os.path.join(T, 'tide.py'), os.path.join(D, 'tide.pyc'), dfile='tide.py')

# A small Linux shared library, written by hand.
strs = b'\0'; pos = {}
def S(x):
    global strs
    if x not in pos: pos[x] = len(strs); strs += x.encode() + b'\0'
    return pos[x]
for x in ['libc.so.6', 'GLIBC_2.17', 'puts', '__stack_chk_fail', 'high_water', 'tide_level', 'libtide.so.1', '$ORIGIN']: S(x)
sym = bytes(24) + b''.join(struct.pack('<IBBHQQ', S(n), 0x12, 0, s, v, 8) for n, s, v in [('puts', 0, 0), ('__stack_chk_fail', 0, 0), ('high_water', 1, 0x1000), ('tide_level', 1, 0x1010)])
ver = struct.pack('<5H', 0, 2, 2, 1, 1); need = struct.pack('<HHIII', 1, 1, S('libc.so.6'), 16, 0) + struct.pack('<IHHII', 0, 0, 2, S('GLIBC_2.17'), 0)
comment = b'GCC: (GNU) 13.2.0\0'; note = struct.pack('<III', 4, 20, 3) + b'GNU\0' + bytes(range(20))
dyn = b''.join(struct.pack('<QQ', a, b) for a, b in [(1, S('libc.so.6')), (14, S('libtide.so.1')), (29, S('$ORIGIN')), (5, 0x400), (30, 8), (0, 0)])
text = bytes(random.choice(b'\x55\x48\x89\xe5\xc3\x90\x00\x01') for _ in range(256))
parts = [('.text', 1, 6, 0x1000, text), ('.dynstr', 3, 2, 0x400, strs), ('.dynsym', 11, 2, 0x600, sym), ('.gnu.version', 0x6fffffff, 2, 0x700, ver), ('.gnu.version_r', 0x6ffffffe, 2, 0x740, need), ('.dynamic', 6, 3, 0x800, dyn), ('.comment', 1, 0, 0x900, comment), ('.note.gnu.build-id', 7, 2, 0x940, note)]
names = b'\0'; f = bytearray(0x1200); rows = [bytes(64)]
for n, t, fl, off, d in parts:
    f[off:off + len(d)] = d; link = {'.dynsym': 2, '.gnu.version': 3, '.gnu.version_r': 2, '.dynamic': 2}.get(n, 0); each = {'.dynsym': 24, '.gnu.version': 2, '.dynamic': 16}.get(n, 0)
    rows.append(struct.pack('<IIQQQQIIQQ', len(names), t, fl, off, off, len(d), link, 0, 8, each)); names += n.encode() + b'\0'
so = len(f); rows.append(struct.pack('<IIQQQQIIQQ', len(names), 3, 0, 0, so, len(names) + 10, 0, 0, 1, 0)); names += b'.shstrtab\0'; f += names; f += bytes(-len(f) % 8); sh = len(f); f += b''.join(rows)
ph = [struct.pack('<IIQQQQQQ', 1, 5, 0, 0, 0, 0x1200, 0x1200, 4096), struct.pack('<IIQQQQQQ', 2, 6, 0x800, 0x800, 0x800, len(dyn), len(dyn), 8), struct.pack('<IIQQQQQQ', 0x6474e551, 6, 0, 0, 0, 0, 0, 16), struct.pack('<IIQQQQQQ', 0x6474e552, 4, 0x800, 0x800, 0x800, 256, 256, 1)]
f[0:64] = b'\x7fELF\x02\x01\x01' + bytes(9) + struct.pack('<HHIQQQIHHHHHH', 3, 62, 1, 0, 64, sh, 0, 64, 56, len(ph), 64, len(rows), len(rows) - 1); f[64:64 + 56 * len(ph)] = b''.join(ph); out('libtide.so', bytes(f))

sec = lambda i, d: bytes([i, len(d)]) + d; nm = lambda s: bytes([len(s)]) + s.encode()
out('tide.wasm', b'\0asm\1\0\0\0' + sec(1, b'\2\x60\2\x7f\x7f\1\x7f\x60\1\x7f\0') + sec(2, b'\1' + nm('wasi_snapshot_preview1') + nm('proc_exit') + b'\0\1') + sec(3, b'\1\0') + sec(5, b'\1\1\1\x10') + sec(7, b'\2' + nm('high_water') + b'\0\1' + nm('memory') + b'\2\0') + sec(10, b'\1\7\0\x20\0\x20\1\x6a\x0b') + sec(0, nm('producers') + b'\1' + nm('processed-by') + b'\1' + nm('hand') + nm('1.0')))

items = sorted(['Ldalvik/system/DexClassLoader;', 'Lharbour/Tide;', 'Ljava/lang/Object;', 'V', 'loadClass', 'high']); I = items.index
types = sorted(I(x) for x in items if x[0] in 'LV'); h = 112; so = h; to = so + 4 * len(items); mo = to + 4 * len(types); co = mo + 16; data = co + 32; body = b''; offs = []
for x in items: offs.append(data + len(body)); body += bytes([len(x)]) + x.encode() + b'\0'
ty = lambda x: types.index(I(x)); b = bytearray(data)
b[so:to] = struct.pack(f'<{len(items)}I', *offs); b[to:mo] = struct.pack(f'<{len(types)}I', *types); b[mo:co] = struct.pack('<HHIHHI', ty('Ldalvik/system/DexClassLoader;'), 0, I('loadClass'), ty('Lharbour/Tide;'), 0, I('high')); b[co:data] = struct.pack('<8I', ty('Lharbour/Tide;'), 1, ty('Ljava/lang/Object;'), 0, 0xffffffff, 0, 0, 0)
b[0:h] = b'dex\n035\0' + bytes(24) + struct.pack('<20I', data + len(body), h, 0x12345678, 0, 0, 0, len(items), so, len(types), to, 0, 0, 0, 0, 2, mo, 1, co, len(body), data); out('classes.dex', bytes(b) + body)
out('tide.luac', b'\x1bLua\x53\0\x19\x93\r\n\x1a\n\4\x08\4\x08\x08' + struct.pack('<qd', 0x5678, 370.5) + b'\1' + b'\x0a@tide.lua' + bytes(20) + b'high water\0print\0')
shutil.rmtree(T)
