import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { cell, Csv, hasHeader, sniff, splitRows } from '../../src/renderers/lib/data-csv';
import { parseJson, parseLines, parseLoose } from '../../src/renderers/lib/data-json';
import { Raw } from '../../src/renderers/lib/data-values';
import { macroText, unpackVba } from '../../src/renderers/lib/data-vba';
import { geojson, measure, merc, metres, round, shp, track, unmerc } from '../../src/renderers/lib/data-geo';

const dir = 'tests/fixtures/data/';
const bytes = (f: string) => new Uint8Array(readFileSync(dir + f));
const text = (f: string) => readFileSync(dir + f, 'utf8');

describe('tables', () => {
  it('keeps separators, quotes and line breaks inside quotes', () => {
    expect(splitRows('a,"b,c"\r\n"x\ny","say ""hi"""\n', ',')).toEqual([['a', 'b,c'], ['x\ny', 'say "hi"']]);
  });
  it('keeps empty cells', () => expect(splitRows('a,,\n,b,', ',')).toEqual([['a', '', ''], ['', 'b', '']]));
  it('finds the separator', () => {
    expect(sniff('a;b;c\n1,5;2;3\n2,5;3;4')).toBe(';');
    expect(sniff('a\tb\n1\t2\n3\t4')).toBe('\t');
    expect(sniff('a|b\n1|2\n3|4')).toBe('|');
    expect(sniff('"x, y",b\n"p, q",d')).toBe(',');
  });
  it('turns only exact numbers into numbers', () => {
    expect(cell('12.5')).toBe(12.5);
    for (const s of ['007', '1e5', '1.50', '+1', '12345678901234567890', '']) expect(cell(s)).toBe(s);
  });
  it('tells a heading row from data', () => {
    expect(hasHeader([['id', 'name'], ['1', 'a']])).toBe(true);
    expect(hasHeader([['1', 'a'], ['2', 'b']])).toBe(false);
  });
  it('counts rows of a whole file', async () => {
    const c = await Csv.open(new Blob([bytes('trades.csv')]), 'csv');
    await c.index(() => {});
    expect(c.rows).toBe(5001);
    expect(c.sep).toBe(',');
    expect(c.columns).toBe(5);
  });
});

describe('JSON', () => {
  it('keeps every digit of long numbers', () => {
    const v = parseJson('{"a":12345678901234567890,"b":1.10,"c":5}').value as Map<string, unknown>;
    expect((v.get('a') as Raw).text).toBe('12345678901234567890');
    expect(v.get('c')).toBe(5);
  });
  it('reads comments, trailing commas, single quotes and hex', () => {
    const p = parseLoose("{/*x*/ a: 'b', // y\n n: 0x10, l: [1,2,],}");
    const v = p.value as Map<string, unknown>;
    expect(v.get('a')).toBe('b');
    expect(v.get('l')).toEqual([1, 2]);
    expect(p.loose.length).toBeGreaterThan(0);
  });
  it('says where the mistake is', () => expect(() => parseLoose('{"a":1,\n "b" 2}')).toThrow(/Line 2/));
  it('does not run out of stack on deep nesting', () => expect(() => parseLoose('['.repeat(200_000) + ']'.repeat(200_000))).not.toThrow());
  it('does not touch prototypes', () => {
    const v = parseLoose('{"__proto__":{"x":1}}').value as Map<string, unknown>;
    expect(v.has('__proto__')).toBe(true);
    expect(({} as Record<string, unknown>)['x']).toBeUndefined();
  });
  it('reads one record for each line', () => {
    const l = parseLines(text('lines.jsonl'));
    expect(l.length).toBeGreaterThan(1);
    expect(l.get(0)).toEqual({ t: 0, event: 'close', who: 'user0' });
  });
});

describe('macros', () => {
  // The example in [MS-OVBA] 3.2.3: a run that copies from itself.
  it('unpacks copied runs', () => expect(new TextDecoder().decode(unpackVba(Uint8Array.of(0x01, 0x03, 0xb0, 0x02, 0x61, 0x45, 0x00), 0))).toBe('a'.repeat(73)));
  it('refuses damaged data', () => expect(() => unpackVba(Uint8Array.of(9, 9), 0)).toThrow());
  it('gives nothing for a module without source', () => expect(typeof macroText(new Uint8Array(20))).toBe('string'));
});

describe('maps', () => {
  it('reads features, holes and names', () => {
    const d = geojson(text('ports.geojson'));
    expect(d.features.map((f) => f.kind)).toEqual(['point', 'point', 'area', 'line']);
    expect(d.features[0]!.name).toBe('Leith');
    expect(d.features[2]!.parts).toHaveLength(2);
    expect(d.rows).toContainEqual(['Without a place', '1']);
  });
  it('joins shared lines of TopoJSON in both directions', () => {
    const [west, east] = geojson(text('ports.topojson')).features;
    expect(Array.from(west!.parts[0]!)).toEqual([-10, 50, -8, 50, -8, 52, -10, 52, -10, 50]);
    expect(east!.box).toEqual([-10, 50, -6, 52]);
  });
  it('reads shapefiles', () => {
    const d = shp(bytes('zones.shp'));
    expect(d.features).toHaveLength(2);
    expect(d.features[0]!.parts[0]).toHaveLength(122);
    expect(shp(bytes('zones.shp').subarray(0, 1300)).notes[0]![0]).toBe('warn');
    expect(() => shp(new Uint8Array(200))).toThrow();
  });
  it('measures distance and climbing', () => {
    expect(metres(-0.1278, 51.5074, 2.3522, 48.8566) / 1000).toBeCloseTo(343.6, 0);
    const m = measure(track('t', [0, 10, 11, 0, 20].map((ele, i) => ({ x: i * 0.001, y: 0, ele, time: i * 60000 }))));
    expect(m.length).toBeCloseTo(444.8, 0);
    expect([m.up, m.down, m.low, m.high]).toEqual([30, 10, 0, 20]);
  });
  it('projects there and back', () => {
    for (const y of [-80, -10, 0, 51.5, 84]) expect(unmerc(merc(y))).toBeCloseTo(y, 9);
    expect([round(7), round(49), round(0.03)]).toEqual([5, 20, 0.02]);
  });
});
