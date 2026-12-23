// Outlook .msg and old PowerPoint samples, packed with the cfb library.
import * as M from 'cfb';
import { writeFileSync } from 'node:fs';
const CFB = M.default ?? M;
const u16 = (s) => Buffer.from(s, 'utf16le');
const pack = (name, streams) => { const c = CFB.utils.cfb_new(); for (const [p, b] of streams) CFB.utils.cfb_add(c, '/' + p, b); CFB.utils.cfb_del(c, '/\u0001Sh33tJ5'); writeFileSync(name, Buffer.from(CFB.write(c, { type: 'buffer' }))); };
const prop = (tag, type, lo, hi = 0) => { const b = Buffer.alloc(16); b.writeUInt16LE(type, 0); b.writeUInt16LE(tag, 2); b.writeUInt32LE(6, 4); b.writeUInt32LE(lo >>> 0, 8); b.writeUInt32LE(hi >>> 0, 12); return b; };
const when = (BigInt(Date.UTC(2026, 0, 15, 9, 30)) + 11644473600000n) * 10000n;
const S = (tag, text, dir = '') => [`${dir}__substg1.0_${tag}001F`, u16(text)];
pack('gauge.msg', [
  ['__properties_version1.0', Buffer.concat([Buffer.alloc(32), prop(0x0039, 0x40, Number(when & 0xffffffffn), Number(when >> 32n))])],
  S('0037', 'Gauge replaced'), S('0C1A', 'Imogen Marsh'), S('0C1F', 'imogen@example.com'), S('0E04', 'Harbour desk'), S('1000', 'The gauge was replaced.\r\nAll well.'),
  ['__substg1.0_10130102', Buffer.from('<p>The gauge was <b>replaced</b>.</p><p>All well.</p>')],
  ['__recip_version1.0_#00000000/__properties_version1.0', Buffer.concat([Buffer.alloc(8), prop(0x0c15, 3, 1)])], S('3001', 'Harbour desk', '__recip_version1.0_#00000000/'), S('39FE', 'desk@example.com', '__recip_version1.0_#00000000/'),
  ['__attach_version1.0_#00000000/__properties_version1.0', Buffer.concat([Buffer.alloc(8), prop(0x3705, 3, 1)])], S('3707', 'readings.csv', '__attach_version1.0_#00000000/'), ['__attach_version1.0_#00000000/__substg1.0_37010102', Buffer.from('hour,level\n1,20\n')],
]);
const rec = (type, body, ver = 0, inst = 0) => { const h = Buffer.alloc(8); h.writeUInt16LE((inst << 4) | ver, 0); h.writeUInt16LE(type, 2); h.writeUInt32LE(body.length, 4); return Buffer.concat([h, body]); };
const long = (n) => { const b = Buffer.alloc(4); b.writeUInt32LE(n, 0); return b; };
const say = (kind, text) => Buffer.concat([rec(3999, long(kind)), rec(4000, u16(text))]);
const persist = (id) => rec(1011, Buffer.concat([long(id), Buffer.alloc(16)]));
const list = rec(4080, Buffer.concat([persist(2), say(0, 'Dredging plan'), say(1, 'Start at the north pier\rFinish by March'), persist(3), say(0, 'Costs'), say(1, 'Barge hire\rFuel')]), 15, 0);
const doc = rec(1000, list, 15);
const slides = [1, 2].map(() => rec(1006, rec(1007, Buffer.alloc(24)), 15));
const parts = [doc, ...slides];
let at = 0; const offs = parts.map((p) => { const o = at; at += p.length; return o; });
const dir = rec(6002, Buffer.concat([long((3 << 20) | 1), ...offs.map(long)]));
const edit = rec(4085, Buffer.concat([Buffer.alloc(8), long(0), long(at), long(1), Buffer.alloc(8)]));
const cur = rec(4086, Buffer.concat([long(20), long(0xe391c05f), long(at + dir.length), Buffer.alloc(8)]));
pack('dredge.ppt', [['PowerPoint Document', Buffer.concat([...parts, dir, edit])], ['Current User', cur]]);
pack('macro.ppt', [['PowerPoint Document', Buffer.concat([...parts, dir, edit])], ['Current User', cur], ['_VBA_PROJECT_CUR/VBA/Module1', Buffer.from('Sub AutoOpen()')]]);
pack('unknown.ole', [['Contents', Buffer.from('some stream')], ['Folder/Inner', Buffer.alloc(3000, 65)]]);
