"""Parquet, Arrow and Feather fixtures. Run with any Python that has pyarrow."""
import os, datetime, decimal, random
import pyarrow as pa, pyarrow.parquet as pq, pyarrow.feather as pf, pyarrow.ipc as ipc
os.chdir(os.path.dirname(os.path.abspath(__file__))); random.seed(3)
n = 20000
t = pa.table({'id': pa.array(range(n), pa.int32()), 'big': pa.array([2**60 + i for i in range(n)]), 'port': pa.array([['Leith', 'Cork', None, 'Zoë'][i % 4] for i in range(n)]).dictionary_encode(),
  'depth': [random.random() * 40 for _ in range(n)], 'when': pa.array([datetime.datetime(2024, 1, 1) + datetime.timedelta(minutes=i) for i in range(n)], pa.timestamp('us')), 'day': pa.array([datetime.date(2024, 1, 1 + i % 28) for i in range(n)]),
  'price': pa.array([decimal.Decimal(i) / 100 for i in range(n)], pa.decimal128(12, 2)), 'tags': pa.array([['a', 'b'][: i % 3] for i in range(n)]), 'pos': pa.array([{'x': i, 'y': None if i % 5 == 0 else 1.5} for i in range(n)]), 'raw': pa.array([bytes([0, 255, i % 256]) for i in range(n)]), 'ok': [i % 2 == 0 for i in range(n)]})
for c in ['snappy', 'zstd', 'gzip', 'brotli', 'lz4', 'none']: pq.write_table(t.slice(0, 20000 if c == 'snappy' else 500), f'ports-{c}.parquet', compression=c, row_group_size=6000)
for c in ['lz4', 'zstd']: pf.write_feather(t.slice(0, 6000), f'ports-{c}.feather', compression=c)
pf.write_feather(t.select(['id', 'depth']).slice(0, 50), 'v1.feather', version=1)
