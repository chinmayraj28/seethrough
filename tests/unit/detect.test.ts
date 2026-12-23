import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { detect, extOf } from '../../src/core/detect';
import { byExt, FORMATS } from '../../src/core/formats';
import { VIEWS } from '../../src/frame/registry';

const b = (s: string | number[]) => (typeof s === 'string' ? Uint8Array.from(s, (c) => c.charCodeAt(0)) : Uint8Array.from(s));
const id = (name: string, s: string | number[]) => detect(name, b(s)).format.id;

describe('detect', () => {
  it('goes by contents when the name lies', () => {
    const d = detect('holiday.jpg', b('#!/bin/sh\necho hi\n'));
    expect(d.format.id).toBe('code');
    expect(d.mismatch).toBeTruthy();
    expect(detect('invoice.pdf', b(`MZ\x90\0${'\0'.repeat(80)}`)).mismatch).toBe('a Windows program');
  });
  it('does not call honest files liars', () => {
    for (const [n, s] of [['a.ts', "const pdf = '%PDF-1.4';"], ['a.md', '# Hi'], ['a.csv', 'a,b\n1,2'], ['a.svg', '<svg xmlns="x"></svg>'], ['a.json', '{"a":1}'], ['notes', 'plain words'], ['a.txt', 'BM is a word'], ['a.py', '#!/usr/bin/env python\n']] as const)
      expect(detect(n, b(s)).mismatch, n).toBeUndefined();
  });
  it('accepts a PDF with junk before its header', () => { expect(id('a.pdf', 'junk\n%PDF-1.7')).toBe('pdf'); });
  it('tells apart endings with two meanings', () => {
    const packets = new Array(600).fill(1); packets[0] = packets[188] = packets[376] = 0x47;
    expect(id('a.ts', packets)).toBe('video');
    expect(id('a.ts', 'export const a = 1;')).toBe('code');
    expect(id('a.key', '-----BEGIN PRIVATE KEY-----\n')).toBe('cert');
    expect(id('a.key', 'just words')).toBe('text');
    expect(id('a.key', 'PK\x03\x04 Index/Document.iwa')).toBe('iwork');
  });
  it('names files that have no ending', () => {
    expect(id('x', [0x89, 0x50, 0x4e, 0x47, 13, 10])).toBe('image');
    expect(id('x', 'SQLite format 3\0')).toBe('sqlite');
    expect(id('x', '-----BEGIN CERTIFICATE-----\n')).toBe('cert');
    expect(id('x', [1, 2, 3, 0, 255, 254, 0, 9])).toBe('binary');
  });
  it('handles odd names', () => {
    expect(extOf('a.tar.gz')).toBe('gz');
    expect(extOf('Dockerfile.dev')).toBe('dockerfile');
    expect(extOf('trailing.')).toBe('');
    expect(detect('constructor', b('x')).format.id).toBe('text');
    expect(detect('a.__proto__', b('x')).format.id).toBe('text');
  });
  it('never throws on rubbish', () => {
    for (let n = 0; n < 400; n++) {
      const r = Uint8Array.from({ length: n % 40 }, (_, i) => (n * 7919 + i * 104729) & 255);
      for (const e of ['pdf', 'zip', 'png', 'xyz', 'numbers']) expect(() => detect(`f.${e}`, r)).not.toThrow();
    }
  });
  it('recognises every sample honestly, apart from the one that lies', () => {
    for (const f of readdirSync('public/samples')) {
      const d = detect(f, new Uint8Array(readFileSync(`public/samples/${f}`)));
      expect(!!d.mismatch, f).toBe(f === 'holiday.jpg');
    }
  });
});

describe('format list', () => {
  it('gives every listed type a way to be seen', () => { for (const f of FORMATS) expect(VIEWS[f.id], f.id).toBeDefined(); });
  it('only shares endings that detection tells apart', () => {
    const all = FORMATS.flatMap((f) => f.exts);
    expect(all.filter((e, i) => all.indexOf(e) !== i).sort()).toEqual(['key', 'ts', 'vhd']);
    expect(byExt.size).toBe(500);
  });
});
