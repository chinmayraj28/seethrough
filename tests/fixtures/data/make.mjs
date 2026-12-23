// Builds the fixtures that need the app's own libraries. Run: node make.mjs
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as XLSX from 'xlsx';
import { tableFromArrays, tableToIPC, columnFromArray, tableFromColumns, setCompressionCodec, CompressionType, dictionary, utf8, timestamp, list, int32, decimal } from '@uwdata/flechette';
const here = dirname(fileURLToPath(import.meta.url));
const put = (n, b) => writeFileSync(join(here, n), b);

const ws = XLSX.utils.aoa_to_sheet([['Item', 'Price', 'Qty', 'Total', 'When'], ...Array.from({ length: 200 }, (_, i) => [`Part ${i}`, 1234.5 + i, i, null, new Date(Date.UTC(2024, 0, 1 + i))])], { cellDates: true });
for (let r = 2; r <= 201; r++) { ws[`D${r}`] = { t: 'n', f: `B${r}*C${r}`, v: (1234.5 + r - 2) * (r - 2), z: '#,##0.00' }; ws[`B${r}`].z = '"£"#,##0.00'; }
ws.A3.c = [{ a: 'Ann', t: 'Check this one' }];
ws.A4.l = { Target: 'https://example.com/' };
const hid = XLSX.utils.aoa_to_sheet([['secret', 1], ['x', true]]);
const odd = XLSX.utils.aoa_to_sheet([['link', 'boom']]);
odd.A2 = { t: 's', f: 'WEBSERVICE("https://example.com/x")', v: '' }; odd.B2 = { t: 'e', v: 7, w: '#DIV/0!', f: '1/0' }; odd['!ref'] = 'A1:B2';
const wb = { SheetNames: ['Stock', 'Hidden notes', 'Odd', 'Empty'], Sheets: { Stock: ws, 'Hidden notes': hid, Odd: odd, Empty: {} }, Workbook: { Sheets: [{ Hidden: 0 }, { Hidden: 1 }, { Hidden: 0 }, { Hidden: 0 }] }, Props: { Title: 'Stock list', Author: 'Fixture' } };
for (const t of ['xlsx', 'xlsb', 'xls', 'ods', 'fods']) put(`book.${t}`, XLSX.write(wb, { type: 'buffer', bookType: t === 'xls' ? 'biff8' : t }));
put('table.dbf', XLSX.write({ SheetNames: ['a'], Sheets: { a: XLSX.utils.aoa_to_sheet([['NAME', 'QTY'], ['Rope', 3], ['Buoy', 12]]) } }, { type: 'buffer', bookType: 'dbf' }));

// A macro workbook: the real container and compression, with harmless source.
const src = 'Attribute VB_Name = "ThisWorkbook"\r\nPrivate Sub Workbook_Open()\r\n  Shell "calc.exe"\r\nEnd Sub\r\n';
const pack = (s) => { const out = []; for (let i = 0; i < s.length; i += 8) { out.push(0); for (const c of s.slice(i, i + 8)) out.push(c.charCodeAt(0)); } const h = 0xb000 | (out.length - 1); return Buffer.from([1, h & 255, h >> 8, ...out]); };
const cfb = XLSX.CFB.utils.cfb_new();
XLSX.CFB.utils.cfb_add(cfb, '/VBA/dir', Buffer.from([1, 0, 0]));
XLSX.CFB.utils.cfb_add(cfb, '/VBA/_VBA_PROJECT', Buffer.from([0xcc, 0x61, 0xff, 0xff, 0, 0, 0]));
XLSX.CFB.utils.cfb_add(cfb, '/VBA/ThisWorkbook', Buffer.concat([Buffer.alloc(40), pack(src)]));
put('macro.xlsm', XLSX.write({ ...wb, vbaraw: XLSX.CFB.write(cfb, { type: 'buffer' }) }, { type: 'buffer', bookType: 'xlsm' }));

const n = 3000;
const t = tableFromArrays({ id: Int32Array.from({ length: n }, (_, i) => i), big: BigInt64Array.from({ length: n }, (_, i) => 9007199254740993n + BigInt(i)), port: Array.from({ length: n }, (_, i) => ['Leith', 'Cork', null][i % 3]), when: Array.from({ length: n }, (_, i) => new Date(1.7e12 + i * 6e7)), marks: Array.from({ length: n }, (_, i) => [i, i + 1]) }, { types: { port: dictionary(utf8(), int32()), marks: list(int32()) } });
put('ports.arrow', tableToIPC(t, { format: 'file' }));
put('ports-stream.arrow', tableToIPC(t, { format: 'stream' }));
