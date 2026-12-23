import initSqlJs from 'sql.js';
import { serve } from './data-rpc';

export interface Thing { type: 'table' | 'view' | 'index' | 'trigger'; name: string; on: string; sql: string; rows: number | null }
export interface Opened { things: Thing[]; facts: [string, string][] }
export interface Page { columns: string[]; rows: unknown[][]; more: boolean }
export interface Column { name: string; type: string; key: string; value: string }

type Stmt = initSqlJs.Statement & { get(p: null, o: { useBigInt: boolean }): unknown[] };
let db: initSqlJs.Database;
const id = (s: string) => `"${s.replace(/"/g, '""')}"`;
const plain = (e: unknown) => {
  const m = e instanceof Error ? e.message : String(e);
  if (/readonly/i.test(m)) return new Error('This database is open for reading only.');
  if (/malformed|corrupt|not a database/i.test(m)) return new Error('This database is damaged or cut short.');
  if (/no such module: (\S+)/i.test(m)) return new Error(`This table needs the SQLite extension "${/no such module: (\S+)/i.exec(m)![1]}", which is not available here.`);
  return new Error(m.charAt(0).toUpperCase() + m.slice(1));
};

/** Large data stays in the worker. The page asks for it by cell. */
const light = (v: unknown): unknown => (v instanceof Uint8Array && v.length > 4096 ? { bytes: v.length } : typeof v === 'bigint' && v >= -9007199254740991n && v <= 9007199254740991n ? Number(v) : v);

function read(sql: string, params: initSqlJs.BindParams, max: number, map = light): Page {
  let s: Stmt | undefined;
  try {
    s = db.prepare(sql, params) as Stmt;
    const rows: unknown[][] = [];
    let more = false;
    while (s.step()) {
      if (rows.length >= max) { more = true; break; }
      rows.push(s.get(null, { useBigInt: true }).map(map));
    }
    return { columns: s.getColumnNames(), rows, more };
  } catch (e) { throw plain(e); } finally { s?.free(); }
}

const api = {
  async open(wasm: Uint8Array, bytes: Uint8Array): Promise<Opened> {
    const SQL = await initSqlJs({ wasmBinary: wasm as unknown as ArrayBuffer });
    const wal = bytes[18] === 2 || bytes[19] === 2;
    // The reader has no shared memory, so a WAL database is opened as an ordinary one.
    if (wal) bytes[18] = bytes[19] = 1;
    db = new SQL.Database(bytes);
    const one = (p: string) => String(read(`PRAGMA ${p}`, null, 1).rows[0]?.[0] ?? '');
    const list = read("SELECT type, name, tbl_name, sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' OR type = 'table' ORDER BY type = 'view', name COLLATE NOCASE", null, 20000).rows;
    db.run('PRAGMA query_only = ON');
    const until = performance.now() + 1500;
    const things = list.map(([type, name, on, sql]): Thing => {
      let rows: number | null = null;
      if (type === 'table' && performance.now() < until) try { rows = Number(read(`SELECT count(*) FROM ${id(String(name))}`, null, 1).rows[0]![0]); } catch { /* needs an extension */ }
      return { type: type as Thing['type'], name: String(name), on: String(on), sql: String(sql ?? ''), rows };
    });
    return { things, facts: [['Text encoding', one('encoding')], ['Page size', `${Number(one('page_size')).toLocaleString('en')} bytes`], ['User version', one('user_version') === '0' ? '' : one('user_version')], ['Journal', wal ? 'Write-ahead log. The newest changes may be in a separate -wal file.' : '']] };
  },
  count: (name: string) => Number(read(`SELECT count(*) FROM ${id(name)}`, null, 1).rows[0]![0]),
  page: (name: string, from: number, n: number) => read(`SELECT * FROM ${id(name)} LIMIT ? OFFSET ?`, [n, from], n),
  cell: (name: string, row: number, col: number) => read(`SELECT * FROM ${id(name)} LIMIT 1 OFFSET ?`, [row], 1, (v) => v).rows[0]?.[col],
  find(name: string, q: string, from: number, cols: string[]): number {
    const like = `%${q.replace(/[\\%_]/g, '\\$&')}%`;
    const where = cols.map((c) => `CAST(${id(c)} AS TEXT) LIKE ?1 ESCAPE '\\'`).join(' OR ');
    // Numbers rows in the same order the grid shows them.
    const r = read(`SELECT n FROM (SELECT (${where}) AS hit, row_number() OVER () - 1 AS n FROM ${id(name)}) WHERE hit AND n >= ?2 LIMIT 1`, [like, from], 1).rows[0];
    return r ? Number(r[0]) : -1;
  },
  shape(name: string): { columns: Column[]; links: [string, string][] } {
    const c = read(`PRAGMA table_xinfo(${id(name)})`, null, 5000).rows;
    const f = read(`PRAGMA foreign_key_list(${id(name)})`, null, 5000).rows;
    return {
      columns: c.map((r) => ({ name: String(r[1]), type: String(r[2] ?? ''), key: [Number(r[5]) ? 'primary key' : '', Number(r[3]) ? 'required' : '', Number(r[6]) > 1 ? 'computed' : ''].filter(Boolean).join(', '), value: r[4] === null ? '' : String(r[4]) })),
      links: f.map((r) => [String(r[3]), `${String(r[2])}${r[4] === null ? '' : `.${String(r[4])}`}`]),
    };
  },
  query(sql: string): Page & { ms: number } {
    const t = performance.now();
    db.run('PRAGMA query_only = ON');
    let last: Page | undefined;
    try {
      for (const s of db.iterateStatements(sql)) {
        const st = s as Stmt, rows: unknown[][] = [];
        let more = false;
        while (st.step()) {
          if (rows.length >= 5000) { more = true; break; }
          rows.push(st.get(null, { useBigInt: true }).map(light));
        }
        last = { columns: st.getColumnNames(), rows, more };
      }
    } catch (e) { throw plain(e); }
    if (!last) throw new Error('Type a query first.');
    return { ...last, ms: performance.now() - t };
  },
};
serve(api as never);
