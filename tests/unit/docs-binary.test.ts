import { describe, expect, it } from 'vitest';
import { zipSync } from 'fflate';
import { anchors, palmDoc, parseMobi } from '../../src/renderers/lib/docs-mobi';
import { layout, openOle, slideText, writeOle } from '../../src/renderers/lib/docs-cfb';
import { parseMsg, unpackRtf } from '../../src/renderers/lib/docs-msg';
import { openZip, resolvePath } from '../../src/renderers/lib/docs-zip';
import { scanPdf } from '../../src/renderers/lib/docs-pdfscan';
import { fromHsl, toHsl } from '../../src/renderers/lib/docs-color';

const enc = (s: string) => new TextEncoder().encode(s);
const dec = (b: Uint8Array) => new TextDecoder().decode(b);
const u16 = (n: number) => [(n >> 8) & 255, n & 255];
const u32 = (n: number) => [...u16(n >>> 16), ...u16(n & 0xffff)];
const cat = (...x: (number[] | Uint8Array)[]) => Uint8Array.from(x.flatMap((b) => [...b]));

/** A small Kindle file around the given text records. */
function mobi(text: Uint8Array[], o: { pack?: number; crypt?: number; size: number; extra?: Uint8Array[]; flags?: number; huff?: [number, number] }): Uint8Array {
  const h = new Uint8Array(300);
  h.set([...u16(o.pack ?? 2), 0, 0, ...u32(o.size), ...u16(text.length), ...u16(4096), ...u16(o.crypt ?? 0)]);
  h.set(enc('MOBI'), 16); h.set(u32(232), 20); h.set(u32(65001), 28); h.set(u32(6), 36); h.set(u32(o.flags ?? 0), 240);
  if (o.huff) h.set([...u32(o.huff[0]), ...u32(o.huff[1])], 112);
  const recs = [h, ...text, ...(o.extra ?? [])];
  const head = new Uint8Array(78 + recs.length * 8 + 2);
  head.set(enc('BOOKMOBI'), 60); head.set(u16(recs.length), 76);
  let at = head.length;
  recs.forEach((r, i) => { head.set(u32(at), 78 + i * 8); at += r.length; });
  return cat(head, ...recs);
}

describe('kindle', () => {
  it('unpacks PalmDOC text', () => {
    expect(dec(palmDoc(cat(enc('abc'), [0x80, (3 << 3) | 0])))).toBe('abcabc'); // copy three from three back
    expect(dec(palmDoc(Uint8Array.from([0x61, 0xe2, 2, 0xc3, 0xa9])))).toBe('a bé');
    expect(palmDoc(Uint8Array.from([0x80, 0xff])).length).toBe(0); // points before the start
  });
  it('drops the bytes after the text', () => {
    // flag 1: overlap bytes, flag 2: one trailing entry of three bytes
    expect(dec(parseMobi(mobi([cat(enc('hello'), [0], [9, 9, 0x83])], { pack: 1, size: 5, flags: 3 })).html)).toBe('hello');
  });
  it('unpacks HUFF/CDIC text, with words made of other words', () => {
    const fast = Array.from({ length: 256 }, () => u32((255 << 8) | 0x80 | 8)).flat();
    const huff = cat(enc('HUFF'), u32(24), u32(24), u32(24 + 1024), u32(0), u32(0), fast, new Uint8Array(256));
    // word 0 "tide ", word 1 "low ", word 2 is packed itself and means word 1 then word 0
    const w = [cat(u16(0x8005), enc('tide ')), cat(u16(0x8004), enc('low ')), cat(u16(2), [254, 255])];
    const offs = [6, 13, 19];
    const cdic = cat(enc('CDIC'), u32(16), u32(3), u32(2), offs.flatMap(u16), ...w);
    const b = mobi([Uint8Array.from([255, 253, 254])], { pack: 17480, size: 18, huff: [2, 2], extra: [huff, cdic] });
    expect(dec(parseMobi(b).html)).toBe('tide low tide low ');
  });
  it('says when a book is locked or cut short', () => {
    expect(() => parseMobi(mobi([enc('x')], { size: 1, crypt: 2 }))).toThrow(/copy protected/);
    expect(() => parseMobi(new Uint8Array(40))).toThrow(/cut short/);
    expect(() => parseMobi(mobi([enc('x')], { size: 1, pack: 9 }))).toThrow(/compression/);
  });
  it('puts anchors where links point, never inside a tag', () => {
    const s = dec(anchors(enc('<a filepos=0000000029>x</a><p class="q">hey</p>')));
    expect(s).toContain('<p class="q"><a id="fp29"></a>hey');
  });
});

describe('old office containers', () => {
  it('round trips and reports damage', () => {
    const b = writeOle([{ path: 'A/B', bytes: enc('one') }, { path: 'C', bytes: new Uint8Array(9000).fill(7) }]);
    const o = openOle(b);
    expect(dec(o.get('a/b')!)).toBe('one');
    expect(o.get('C')!.length).toBe(9000);
    expect(() => openOle(b.subarray(0, 600))).toThrow(/damaged|cut short/);
  });
  it('turns cell marks into tables', () => expect(layout('Title\rA\x07B\x07\x07C\x07D\x07\x07End\r')).toMatchObject([{ text: 'Title' }, { rows: [['A', 'B'], ['C', 'D']] }, { text: 'End' }]));
  it('finds no slides without their stream', () => expect(() => slideText(openOle(writeOle([{ path: 'x', bytes: enc('y') }])))).toThrow());
  it('reads an Outlook message', () => {
    const w = (s: string) => Uint8Array.from([...s].flatMap((c) => [c.charCodeAt(0) & 255, c.charCodeAt(0) >> 8]));
    const m = parseMsg(writeOle([{ path: '__properties_version1.0', bytes: new Uint8Array(32) }, { path: '__substg1.0_0037001F', bytes: w('Töpic') }, { path: '__substg1.0_1000001F', bytes: w('Body') }]));
    expect(m.subject).toBe('Töpic');
    expect(m.text).toBe('Body');
  });
  it('unpacks the RTF inside a message', () => {
    const plain = enc('{\\rtf1 x}');
    expect(dec(unpackRtf(cat([plain.length + 12, 0, 0, 0], [plain.length, 0, 0, 0], enc('MELA'), [0, 0, 0, 0], plain)))).toBe('{\\rtf1 x}');
    // the sample from the format's own documentation
    const s = '2d0000002b0000004c5a4675f1c5c7a703000a007263706731323542320af32068656c090020627705b06c647d0a800fa0';
    expect(dec(unpackRtf(Uint8Array.from(s.match(/../g)!.map((x) => parseInt(x, 16)))))).toBe('{\\rtf1\\ansi\\ansicpg1252\\pard hello world}\r\n');
  });
});

describe('zip packages', () => {
  it('finds parts whatever their case', () => {
    const z = openZip(zipSync({ 'Word/Document.xml': enc('<a/>') }));
    expect(z.text('word/document.xml')).toBe('<a/>');
  });
  it('stops at its limits', () => {
    const big = zipSync({ a: new Uint8Array(3_000_000) });
    expect(() => openZip(big, { one: 1_000_000 }).read('a')).toThrow();
    expect(() => openZip(zipSync({ a: enc('1'), b: enc('2'), c: enc('3') }), { files: 2 })).toThrow();
    expect(() => openZip(enc('PK nothing'))).toThrow(/cut short|damaged/);
  });
  it('does not trust the size a part claims', () => {
    const b = zipSync({ a: new Uint8Array(2_000_000) });
    const v = new DataView(b.buffer, b.byteOffset, b.length);
    for (let i = 0; i < b.length - 4; i++) if (v.getUint32(i, true) === 0x02014b50) v.setUint32(i + 24, 10, true);
    let got = 0;
    try { got = openZip(b).read('a').length; } catch { /* refusing is fine too */ }
    expect(got).toBeLessThan(2_000_000);
  });
  it('resolves part addresses', () => {
    expect(resolvePath('ppt/slides/slide1.xml', '../media/a.png')).toBe('ppt/media/a.png');
    expect(resolvePath('a/b.xml', '/c/d.xml')).toBe('c/d.xml');
    expect(resolvePath('a/b.xml', '../../../../etc')).toBe('etc');
  });
});

it('spots scripts and launch actions in a PDF', () => {
  const r = scanPdf(enc('%PDF-1.4\n1 0 obj<</OpenAction<</S/JavaScript/JS(app.alert\\(1\\))>>>>endobj\n2 0 obj<</S/Launch/F(cmd.exe)>>endobj'));
  expect(r.js).toBeTruthy();
  expect(r.launch).toBeTruthy();
  expect(scanPdf(enc('%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj')).js).toBeFalsy();
});
it('colours survive a trip through hue and back', () => {
  for (const c of [[28, 95, 196], [0, 0, 0], [255, 255, 255], [200, 20, 90]] as const) { const [h, s, l] = toHsl([...c, 1]); expect(fromHsl(h, s, l).slice(0, 3)).toEqual([...c]); }
});
