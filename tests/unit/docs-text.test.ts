import { describe, expect, it } from 'vitest';
import { htmlFromRtf, parseRtf } from '../../src/renderers/lib/docs-rtf';
import { parseDiff } from '../../src/renderers/lib/docs-diff';
import { clock, parseSubs } from '../../src/renderers/lib/docs-subs';
import { contentLines, moment, pieces, repeats } from '../../src/renderers/lib/docs-lines';
import { claimed, liar, site } from '../../src/renderers/lib/docs-links';
import { parts, partText, splitMbox, unquoteFrom } from '../../src/renderers/lib/docs-mime';
import { shapePath } from '../../src/renderers/lib/docs-shapes';

const enc = (s: string) => new TextEncoder().encode(s);
const dec = (b: Uint8Array) => new TextDecoder().decode(b);
const words = (s: string) => parseRtf(enc(s)).blocks.map((b) => ('p' in b ? b.p.runs.map((r) => r.text).join('') : `[${b.rows.map((r) => r.map((c) => c.paras.map((p) => ('p' in p ? p.p.runs.map((x) => x.text).join('') : '')).join('/')).join('|')).join(';')}]`));

describe('rtf', () => {
  it('reads styles, colours and unicode', () => {
    const r = parseRtf(enc(String.raw`{\rtf1\ansi{\colortbl;\red255\green0\blue0;}\qc Hi {\b bold}{\cf1 red} caf\'e9 \u8364?\par}`));
    const p = (r.blocks[0] as { p: { align?: string; runs: { text: string; b?: boolean; color?: string }[] } }).p;
    expect(p.align).toBe('center');
    expect(p.runs.find((x) => x.b)?.text).toBe('bold');
    expect(p.runs.find((x) => x.color)?.color).toBe('rgb(255,0,0)');
    expect(p.runs.map((x) => x.text).join('')).toBe('Hi boldred café €');
  });
  it('uses the code page of the font', () => expect(words(String.raw`{\rtf1{\fonttbl{\f0 A;}{\f1\fcharset204 B;}}{\f1 \'cf\'f0}\par}`)).toEqual(['Пр']));
  it('reads tables', () => expect(words(String.raw`{\rtf1\trowd\cellx100\cellx200\pard\intbl a\cell b\cell\row\pard after\par}`)).toEqual(['[a|b]', 'after']));
  it('keeps helper groups out of the text', () => expect(words(String.raw`{\rtf1{\*\expandedcolortbl;;\csgray;}{\*\unknown secret}{\stylesheet{\s1 Head;}}shown\par}`)).toEqual(['shown']));
  it('collects footnotes', () => {
    const r = parseRtf(enc(String.raw`{\rtf1 One{\super\chftn}{\*\footnote\chftn {\pard The note\par}} two\par}`));
    expect(r.notes).toEqual(['The note']);
    expect(words(String.raw`{\rtf1 One{\*\footnote note\par} two\par}`)).toEqual(['One1 two']);
  });
  it('counts embedded objects and says when it is not rtf', () => {
    expect(parseRtf(enc(String.raw`{\rtf1{\object\objemb{\*\objdata 0102}}x\par}`)).objects).toBe(1);
    expect(() => parseRtf(enc('hello'))).toThrow(/not a rich text file/);
  });
  it('refuses endless nesting', () => expect(() => parseRtf(enc(`{\\rtf1${'{'.repeat(5000)}`))).toThrow(/nested too deeply/));
  it('takes the web page out of an Outlook wrapper', () => expect(htmlFromRtf(enc(String.raw`{\rtf1\ansi\ansicpg1252\fromhtml1 {\*\htmltag64 <p>}caf\'e9\htmlrtf \par\htmlrtf0 {\*\htmltag72 </p>}}`))).toContain('<p>café</p>'));
});

describe('diff', () => {
  const git = 'diff --git a/x b/x\n--- a/x\n+++ b/x\n@@ -1,2 +1,2 @@ f\n one\n-two\n+2\n--- y\n+++ y\n';
  it('counts lines and keeps numbers', () => {
    const f = parseDiff(git).files[0]!;
    expect([f.added, f.removed]).toEqual([1, 1]);
    expect(f.lines.find((l) => l.kind === '+')).toMatchObject({ text: '2', b: 2 });
  });
  it('does not take removed dashes for a file header', () => {
    const r = parseDiff('--- a/q\n+++ b/q\n@@ -1,2 +1,1 @@\n--- comment\n-x\n+y\n');
    expect(r.files).toHaveLength(1);
    expect(r.files[0]).toMatchObject({ added: 1, removed: 2 });
  });
  it('knows new, deleted and renamed files', () => {
    const r = parseDiff('diff --git a/a b/b\nrename from a\nrename to b\n--- /dev/null\n+++ b/n\n@@ -0,0 +1 @@\n+x\n\n--- a/o\n+++ /dev/null\n@@ -1 +0,0 @@\n-x\n').files;
    expect(r.map((f) => f.status)).toContain('deleted');
  });
});

describe('subtitles', () => {
  it('srt', () => expect(parseSubs('1\n00:00:01,500 --> 00:00:03,000\n<i>Hi</i>\nthere\n', 'srt').cues).toEqual([{ from: 1.5, to: 3, text: 'Hi\nthere' }]));
  it('vtt with a speaker', () => expect(parseSubs('WEBVTT\n\n00:01.000 --> 00:02.000 align:start\n<v Ann>Hi &amp; bye', 'vtt').cues).toEqual([{ from: 1, to: 2, text: 'Hi & bye', who: 'Ann' }]));
  it('ass keeps commas and drops drawings', () => {
    const t = '[Script Info]\nTitle: T\n[Events]\nFormat: Start, End, Name, Text\nDialogue: 0:00:01.00,0:00:02.00,Bo,{\\b1}a, b\\Nc\nDialogue: 0:00:01.00,0:00:02.00,,{\\p1}m 0 0 l 1 1';
    expect(parseSubs(t, 'ass')).toEqual({ cues: [{ from: 1, to: 2, text: 'a, b\nc', who: 'Bo' }], info: [['Title', 'T']] });
  });
  it('lrc repeats and sbv', () => {
    expect(parseSubs('[00:10.00][00:05.50]La', 'lrc').cues.map((c) => c.from)).toEqual([5.5, 10]);
    expect(parseSubs('0:00:01.000,0:00:02.000\nHi\n', 'sbv').cues).toEqual([{ from: 1, to: 2, text: 'Hi' }]);
  });
  it('clock', () => expect([clock(5), clock(3725.25)]).toEqual(['0:05.0', '1:02:05.3']));
});

describe('contact and calendar lines', () => {
  it('unfolds, groups and decodes', () => {
    const l = contentLines('item1.TEL;TYPE=CELL;TYPE=HOME:+1\r\nNOTE:a\r\n b\r\nN;ENCODING=QUOTED-PRINTABLE;CHARSET=UTF-8:M=C3=BC=\r\nller;J\r\nX;P="a:b":v');
    expect(l[0]).toMatchObject({ name: 'TEL', group: 'ITEM1', params: { TYPE: 'CELL,HOME' } });
    expect(l.map((x) => x.value)).toEqual(['+1', 'ab', 'Müller;J', 'v']);
    expect(pieces('a\\;b;c\\,d')).toEqual(['a;b', 'c,d']);
  });
  it('dates and rules', () => {
    expect(moment({ name: 'X', params: {}, value: '20260115T093000Z' })).toMatchObject({ allDay: false, zone: 'UTC' });
    expect(moment({ name: 'X', params: {}, value: 'nonsense' })).toBeUndefined();
    expect(repeats('FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,FR;COUNT=4')).toBe('Every 2 weeks on Monday, Friday, 4 times');
    expect(repeats('FREQ=MONTHLY;BYDAY=-1FR')).toBe('Every month on the last Friday');
  });
});

describe('links that lie', () => {
  it('compares sites, not whole addresses', () => {
    expect(site('www.shop.example.co.uk')).toBe(site('example.co.uk'));
    expect(liar('https://www.bank.com', 'https://bank.com/login')).toBeNull();
    expect(liar('www.bank.com', 'https://bank.com.evil.net/')).toMatchObject({ real: 'bank.com.evil.net' });
    expect(liar('Click here', 'https://evil.net')).toBeNull();
    expect(claimed('see report.pdf')).toBe('');
  });
});

describe('mail parts', () => {
  it('splits a saved page', () => {
    const p = parts(enc('MIME-Version: 1.0\r\nContent-Type: multipart/related; boundary="b"\r\n\r\n--b\r\nContent-Type: text/html; charset=utf-8\r\nContent-Transfer-Encoding: quoted-printable\r\n\r\n<p>caf=C3=A9 =\r\nx</p>\r\n--b\r\nContent-Type: image/png\r\nContent-Transfer-Encoding: base64\r\n\r\nAQID\r\n--b--\r\n'));
    expect(p.map((x) => x.type)).toEqual(['text/html', 'image/png']);
    expect(partText(p[0]!)).toContain('<p>café x</p>');
    expect([...p[1]!.body]).toEqual([1, 2, 3]);
  });
  it('splits a mailbox and takes the quoting off', () => {
    const b = enc('From a@b Fri Jan 16 08:00:00 2026\nSubject: 1\n\n>From x\n\nFrom a@b Fri Jan 16 08:00:00 2026\nSubject: 2\n\nhey\n');
    const m = splitMbox(b);
    expect(m).toHaveLength(2);
    expect(dec(unquoteFrom(b.subarray(...m[0]!)))).toContain('\nFrom x');
  });
});

it('every preset outline is a finite path, and unknown ones say so', () => {
  for (const n of ['rect', 'roundRect', 'star5', 'can', 'cloud', 'arc', 'wedgeEllipseCallout', 'leftBrace']) for (const [w, h] of [[100, 50], [0, 0], [1, 900]] as const) expect(shapePath(n, w, h).d).not.toMatch(/NaN|Infinity|undefined/);
  expect(shapePath('gear6', 10, 10).known).toBe(false);
});
