"""Hand-written Avro files. Standard library only."""
import os, json, struct, zlib
os.chdir(os.path.dirname(os.path.abspath(__file__)))
def L(n):
    n = (n << 1) ^ (n >> 63); o = b''
    while n > 127: o += bytes([n & 127 | 128]); n >>= 7
    return o + bytes([n])
def S(s): b = s.encode() if isinstance(s, str) else s; return L(len(b)) + b
schema = {"type": "record", "name": "Reading", "namespace": "harbour", "fields": [
  {"name": "id", "type": "long", "doc": "Serial number"}, {"name": "port", "type": ["null", "string"]}, {"name": "depth", "type": "double"},
  {"name": "taken", "type": {"type": "long", "logicalType": "timestamp-millis"}}, {"name": "day", "type": {"type": "int", "logicalType": "date"}},
  {"name": "price", "type": {"type": "bytes", "logicalType": "decimal", "precision": 9, "scale": 2}}, {"name": "tide", "type": {"type": "enum", "name": "Tide", "symbols": ["LOW", "HIGH"]}},
  {"name": "tags", "type": {"type": "array", "items": "string"}}, {"name": "extra", "type": {"type": "map", "values": "int"}}, {"name": "next", "type": ["null", "Reading"]}, {"name": "ok", "type": "boolean"}]}
def rec(i, nest=True):
    b = L(i * 10**12 if i % 7 == 0 else i) + (L(0) if i % 5 == 0 else L(1) + S('Zoë quay')) + struct.pack('<d', i / 3) + L(1700000000000 + i * 60000) + L(19700 + i)
    b += S((i * 101).to_bytes(4, 'big')) + L(i % 2) + (L(2) + S('a') + S('b') + L(0)) + (L(1) + S('n') + L(i) + L(0))
    return b + (L(1) + rec(i + 1, False) if nest and i % 9 == 0 else L(0)) + bytes([i % 2])
def write(name, codec, pack, n=400, per=60):
    sync = bytes(range(16)); o = b'Obj\x01' + L(3) + S('avro.schema') + S(json.dumps(schema)) + S('avro.codec') + S(codec) + S('made.by') + S('a test') + L(0) + sync
    for a in range(0, n, per):
        k = min(per, n - a); d = pack(b''.join(rec(i) for i in range(a, a + k))); o += L(k) + L(len(d)) + d + sync
    open(name, 'wb').write(o)
def deflate(b): c = zlib.compressobj(9, zlib.DEFLATED, -15); return c.compress(b) + c.flush()
write('readings.avro', 'null', lambda b: b); write('readings-deflate.avro', 'deflate', deflate)
try:
    import zstandard; write('readings-zstd.avro', 'zstandard', zstandard.ZstdCompressor().compress)
except ImportError: pass
write('readings-bzip2.avro', 'bzip2', lambda b: b)
