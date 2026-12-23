"""Builds the data fixtures. Run: python3 make.py (needs numpy, scipy, h5py, msgpack)."""
import csv, datetime, gzip, io, json, math, os, pickle, plistlib, random, sqlite3, struct, subprocess, zlib, collections, decimal, fractions
import numpy as np
os.chdir(os.path.dirname(os.path.abspath(__file__)))
random.seed(7); np.random.seed(7)
def w(n, b): open(n, 'wb').write(b if isinstance(b, bytes) else b.encode())

# ---- text trees
w('plain.json', json.dumps({"name": "Harbour survey", "id": 12, "ok": True, "none": None, "tags": ["tide", "salt", "wind"], "stations": [{"code": f"S{i}", "depth": round(random.random()*40, 2), "note": "line one\nline two" if i == 3 else "clear"} for i in range(2500)], "deep": {"a": {"b": {"c": {"d": [1, [2, [3, [4]]]]}}}}, "long text": "salt " * 200}, indent=1))
w('exact.json', '{"big": 12345678901234567890, "pi": 3.14159265358979323846, "10": "ten", "2": "two", "neg": -0.0}')
w('loose.json5', "// settings\n{\n  name: 'dredger', /* unquoted */\n  hex: 0xFF, plus: +1.5, dot: .5,\n  list: [1, 2, 3,],\n  inf: Infinity,\n}\n")
w('lines.jsonl', ''.join(json.dumps({"t": i, "event": random.choice(["open", "close"]), "who": f"user{i%9}"}) + '\n' for i in range(3000)) + '{broken\n')
w('compose.yaml', "defaults: &d\n  restart: always\n  retries: 3\nservices:\n  web:\n    <<: *d\n    image: nginx:1.27\n    ports: ['80:80', '443:443']\n  db: {image: postgres, env: {PGDATA: /data}}\nbig: 12345678901234567890\nwhen: 2024-05-01\ncustom: !Ref Bucket\ntext: |\n  two\n  lines\n---\nsecond: doc\n")
w('bomb.yaml', 'a: &a [x,x,x,x,x,x,x,x,x]\n' + ''.join(f'{chr(98+i)}: &{chr(98+i)} [{",".join(["*"+chr(97+i)]*9)}]\n' for i in range(12)))
w('deep.yaml', '[' * 20000 + ']' * 20000)
w('deep.json', '[' * 60000 + ']' * 60000)
w('config.toml', 'title = "Harbour"\nbig = 9007199254740993\n[owner]\nborn = 1979-05-27T07:32:00-08:00\nday = 1979-05-27\n[[boats]]\nname = "Gull"\nlength = 12.5\n[[boats]]\nname = "Tern"\nflags = [1, 2, 3]\n')
w('feed.xml', '<?xml version="1.0"?>\n<!-- made by hand -->\n<library xmlns="urn:example:books" xmlns:x="urn:x" updated="2024-01-02">\n' + ''.join(f'  <book id="b{i}" lang="en"><title>Volume {i}</title><author x:role="main">Ann Ode</author><p>Some <b>mixed</b> text</p></book>\n' for i in range(300)) + '</library>')
pl = {'CFBundleName': 'Demo', 'Version': 3, 'Rate': 1.5, 'On': True, 'When': datetime.datetime(2024, 5, 1, 12), 'Icon': b'\x89PNG\r\n\x1a\n' + bytes(range(60)), 'List': ['a', 'b', {'c': 1}], 'Neg': -5, 'Accent': 'Zoë ✓'}
w('info.plist', plistlib.dumps(pl)); w('binary.plist', plistlib.dumps(pl, fmt=plistlib.FMT_BINARY))
import msgpack
w('pack.msgpack', msgpack.packb({'id': 7, 'big': 2**60, 'neg': -300, 'f': 0.1, 'blob': b'\x00\x01\x02', 'list': list(range(40)), 'when': datetime.datetime(2024, 5, 1, tzinfo=datetime.timezone.utc), 'ext': msgpack.ExtType(5, b'abc'), 'nested': {'a': [None, True, False]}}, datetime=True))
w('data.cbor', bytes.fromhex('d9d9f7a7626964 07 646e616d65 63526f6f 6462696749 6162'.replace(' ', ''))[:0] + bytes.fromhex('d9d9f7a6') + b'\x62id\x07' + b'\x64name\x63Roo' + b'\x63big\xc2\x49\x01' + b'\x00'*8 + b'\x64when\xc1\x1a\x66\x32\x00\x00' + b'\x64list\x9f\x01\x02\x20\xf9\x3e\x00\xf6\xff' + b'\x64uuid\xd8\x25\x50' + bytes(range(16)))
def ben(x):
    if isinstance(x, int): return b'i%de' % x
    if isinstance(x, str): x = x.encode()
    if isinstance(x, bytes): return b'%d:' % len(x) + x
    if isinstance(x, list): return b'l' + b''.join(map(ben, x)) + b'e'
    return b'd' + b''.join(ben(k) + ben(x[k]) for k in sorted(x)) + b'e'
info = {'name': 'harbour-maps', 'piece length': 262144, 'pieces': bytes(random.randrange(256) for _ in range(60)), 'files': [{'length': 500000, 'path': ['charts', 'north.pdf']}, {'length': 120000, 'path': ['read me.txt']}]}
w('maps.torrent', ben({'announce': 'udp://tracker.example:6969/announce', 'announce-list': [['udp://tracker.example:6969/announce'], ['https://backup.example/announce']], 'comment': 'Test data', 'created by': 'make.py', 'creation date': 1714560000, 'info': info}))
import hashlib; print('info-hash', hashlib.sha1(ben(info)).hexdigest())
def nb(t, v, e):
    p = lambda f, *a: struct.pack(e + f, *a)
    if t == 1: return p('b', v)
    if t == 2: return p('h', v)
    if t == 3: return p('i', v)
    if t == 4: return p('q', v)
    if t == 5: return p('f', v)
    if t == 6: return p('d', v)
    if t == 7: return p('i', len(v)) + bytes(v)
    if t == 8: return p('H', len(v.encode())) + v.encode()
    if t == 9: return p('b', v[0]) + p('i', len(v[1])) + b''.join(nb(v[0], x, e) for x in v[1])
    if t == 10: return b''.join(p('b', k[0]) + nb(8, n, e) + nb(k[0], k[1], e) for n, k in v.items()) + b'\0'
    if t == 11: return p('i', len(v)) + b''.join(p('i', x) for x in v)
    if t == 12: return p('i', len(v)) + b''.join(p('q', x) for x in v)
root = {'Name': (8, 'Lighthouse'), 'Health': (5, 19.5), 'Air': (2, 300), 'OnGround': (1, 1), 'Seed': (4, -4172144997902289642), 'Pos': (9, (6, [12.5, 64.0, -200.25])), 'Blocks': (11, list(range(4096))), 'Longs': (12, [1, 2**40]), 'Inventory': (9, (10, [{'id': (8, 'minecraft:lantern'), 'Count': (1, 12)}, {'id': (8, 'minecraft:rope'), 'Count': (1, 3)}]))}
w('player.nbt', gzip.compress(b'\x0a' + nb(8, 'Data', '>') + nb(10, root, '>'), mtime=0)); w('tower.mcstructure', b'\x0a' + nb(8, '', '<') + nb(10, root, '<'))

# ---- tables
with open('trades.csv', 'w', newline='') as f:
    c = csv.writer(f); c.writerow(['id', 'port', 'amount', 'note', 'code'])
    for i in range(5000): c.writerow([i, random.choice(['Leith', 'Cork, East', 'Brest']), round(random.random()*900, 2), 'two\nlines "quoted"' if i % 50 == 3 else '', f'{i:05d}'])
w('euro.csv', 'Stadt;Einwohner;Fläche\nKöln;1084831;405,02\nMünchen;1512491;310,7\n'.encode('cp1252'))
w('wide.tsv', '\t'.join(f'c{i}' for i in range(60)) + '\n' + '\n'.join('\t'.join(str(i*j) for j in range(60)) for i in range(40)))
w('utf16.csv', 'a,b\n1,é\n2,ü\n'.encode('utf-16'))
if os.path.exists('fleet.sqlite'): os.remove('fleet.sqlite')
db = sqlite3.connect('fleet.sqlite')
db.executescript('''CREATE TABLE boats(id INTEGER PRIMARY KEY, name TEXT NOT NULL, length REAL, photo BLOB, owner INTEGER REFERENCES owners(id));
CREATE TABLE owners(id INTEGER PRIMARY KEY, name TEXT, joined TEXT); CREATE INDEX boats_name ON boats(name);
CREATE VIEW long_boats AS SELECT name, length FROM boats WHERE length > 20; CREATE TABLE "odd ""name"(x, y); CREATE TABLE keyless(k TEXT PRIMARY KEY, v) WITHOUT ROWID;
CREATE TRIGGER t AFTER INSERT ON owners BEGIN SELECT 1; END;''')
png = b'\x89PNG\r\n\x1a\n' + b''.join(struct.pack('>I', len(d)) + t + d + struct.pack('>I', zlib.crc32(t + d)) for t, d in [(b'IHDR', struct.pack('>IIBBBBB', 16, 16, 8, 2, 0, 0, 0)), (b'IDAT', zlib.compress(b''.join(b'\0' + bytes([x*16, y*16, 128]*1 if 0 else [v for x in range(16) for v in (x*16, y*16, 128)]) for y in range(16) for x in [0]))), (b'IEND', b'')])
db.executemany('INSERT INTO boats VALUES(?,?,?,?,?)', [(i, f'Boat {i}', random.random()*40, png if i % 3 == 0 else None, i % 20) for i in range(1, 12001)])
db.executemany('INSERT INTO owners VALUES(?,?,?)', [(i, f'Owner {i}', '2020-01-0%d' % (i % 9 + 1)) for i in range(20)])
db.executemany('INSERT INTO keyless VALUES(?,?)', [(f'k{i}', i) for i in range(5)]); db.commit(); db.close()

# ---- arrays
np.save('wave.npy', np.sin(np.linspace(0, 12, 200*300)).reshape(200, 300).astype('<f4'))
np.save('cube.npy', np.arange(4*5*6, dtype='>i4').reshape(4, 5, 6)); np.save('fortran.npy', np.asfortranarray(np.arange(12.).reshape(3, 4)))
np.save('records.npy', np.array([(1, 2.5, b'ab'), (2, 3.5, b'cd')], dtype=[('id', '<i4'), ('v', '<f8'), ('s', 'S2')])); np.save('words.npy', np.array(['salt', 'tide', 'zoë']))
np.save('objects.npy', np.array([{'a': 1}, None], dtype=object), allow_pickle=True); np.save('scalar.npy', np.float64(3.25)); np.save('dates.npy', np.array(['2024-05-01', '2025-01-01'], dtype='datetime64[D]')); np.save('complex.npy', np.array([1+2j, 3-4j]))
np.savez_compressed('bundle.npz', image=(np.random.rand(64, 64)*255).astype('u1'), labels=np.arange(10), half=np.array([1.5, -2.25], 'f2'))
import h5py
with h5py.File('survey.h5', 'w') as f:
    f.attrs['title'] = 'Harbour survey'; f.attrs['version'] = np.int32(3); g = f.create_group('stations/north'); g.attrs['units'] = 'm'
    g.create_dataset('depth', data=np.random.rand(500, 40), compression='gzip', chunks=(50, 40)); g.create_dataset('names', data=['Ann', 'Bob', 'Zoë'], dtype=h5py.string_dtype())
    f.create_dataset('cube', data=np.arange(3*50*20).reshape(3, 50, 20)); f.create_dataset('table', data=np.array([(1, 2.5), (2, 4.5)], dtype=[('id', 'i4'), ('v', 'f8')])); f.create_dataset('one', data=7); f['link'] = h5py.SoftLink('/cube'); f['ext'] = h5py.ExternalLink('other.h5', '/x')
import scipy.io
m = {'grid': np.random.rand(30, 20), 'name': 'harbour', 'count': 12, 'flags': np.array([[True, False]]), 'cells': np.array([['a', 1.5]], dtype=object), 'boat': {'length': 12.5, 'tag': 'gull'}, 'z': np.array([[1+2j]])}
scipy.io.savemat('old.mat', m, do_compression=True); scipy.io.savemat('plain.mat', m)
nc = scipy.io.netcdf_file('tides.nc', 'w'); nc.title = 'Tides'; nc.createDimension('time', None); nc.createDimension('x', 8)
t = nc.createVariable('time', 'f8', ('time',)); t.units = 'hours'; h = nc.createVariable('height', 'f4', ('time', 'x')); 
for i in range(100): t[i] = i; h[i] = np.sin(np.arange(8) + i)
x = nc.createVariable('x', 'i2', ('x',)); x[:] = np.arange(8); nc.close()

# ---- pickles (the bad one is only ever read as bytes)
class Bad:
    def __reduce__(self): return (os.system, ('echo pwned',))
P = collections.namedtuple('P', 'x y')
w('safe.pkl', pickle.dumps({'n': 1, 'f': 2.5, 't': (1, 'two', None), 'set': {1, 2}, 'dec': decimal.Decimal('1.10'), 'when': datetime.datetime(2024, 5, 1), 'od': collections.OrderedDict(a=1), 'arr': np.arange(6).reshape(2, 3), 'big': 2**80, 'bytes': b'\0\1'}))
w('bad.pkl', pickle.dumps({'model': Bad(), 'n': 3})); w('proto0.pkl', pickle.dumps([1, 'a', {'b': (2, 3)}, fractions.Fraction(1, 3)], 0))

# ---- weights
def st(t, d):
    off = 0; hd = {'__metadata__': {'format': 'pt'}}; body = b''
    for n, a in t.items(): hd[n] = {'dtype': d, 'shape': list(a.shape), 'data_offsets': [off, off + a.nbytes]}; off += a.nbytes; body += a.tobytes()
    j = json.dumps(hd, separators=(',', ':')).encode(); return struct.pack('<Q', len(j)) + j + body
w('tiny.safetensors', st({f'layers.{i}.{k}.weight': np.random.rand(8, 16).astype('f4') for i in range(12) for k in ('query', 'value')}, 'F32'))
s = lambda x: struct.pack('<Q', len(x)) + x.encode()
kvs = [('general.architecture', 8, s('llama')), ('general.name', 8, s('Tiny Tide')), ('llama.context_length', 4, struct.pack('<I', 4096)), ('llama.rope.freq', 6, struct.pack('<f', 10000)), ('general.file_type', 4, struct.pack('<I', 7)), ('tokenizer.ggml.tokens', 9, struct.pack('<IQ', 8, 3000) + b''.join(s(f'tok{i}') for i in range(3000))), ('tokenizer.chat_template', 8, s('{% for m in messages %}{{ m }}{% endfor %}'))]
hd = b'GGUF' + struct.pack('<IQQ', 3, 2, len(kvs)) + b''.join(s(k) + struct.pack('<I', t) + v for k, t, v in kvs) + s('token_embd.weight') + struct.pack('<IQQIQ', 2, 64, 32, 0, 0) + s('output.weight') + struct.pack('<IQQIQ', 2, 64, 32, 8, 8192)
hd += b'\0' * (-len(hd) % 32); w('tiny.gguf', hd + b'\0' * (8192 + 2176))
