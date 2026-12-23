import { Lazy, Raw } from './data-values';

const NUM = /[-+]?(?:0[xX][\da-fA-F]+|(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?|Infinity|NaN)/y;
const WORD = /[\p{ID_Start}$_][\p{ID_Continue}$\u200c\u200d]*/uy;
const ESC: Record<string, string> = { n: '\n', t: '\t', r: '\r', b: '\b', f: '\f', v: '\v', 0: '\0' };

export interface Parsed {
  value: unknown;
  /** Ways the text departs from strict JSON. */
  loose: string[];
}

/**
 * Reads JSON, JSON with comments and JSON5 without recursion, so depth is not a problem.
 * Objects become Maps, which keep the order of the file. Long numbers keep their digits.
 */
export function parseLoose(s: string): Parsed {
  const loose = new Set<string>();
  const stack: (unknown[] | Map<string, unknown>)[] = [];
  const keys: string[] = [];
  let i = s.charCodeAt(0) === 0xfeff ? 1 : 0;
  const n = s.length;
  let root: unknown;
  let has = false;
  let after = false; // a value was just finished
  let comma = false; // a comma was just read

  const fail = (what: string, at = i): never => {
    const before = s.slice(0, at);
    const line = before.split('\n').length;
    throw new Error(`Line ${line}, column ${at - before.lastIndexOf('\n')}: ${what}.`);
  };
  const ws = () => {
    for (;;) {
      const c = s.charCodeAt(i);
      if (c === 32 || c === 10 || c === 13 || c === 9) i++;
      else if (c === 47 && s[i + 1] === '/') { loose.add('comments'); const e = s.indexOf('\n', i); i = e < 0 ? n : e; }
      else if (c === 47 && s[i + 1] === '*') { loose.add('comments'); const e = s.indexOf('*/', i + 2); if (e < 0) fail('a comment is never closed'); i = e + 2; }
      else if (c > 127 && /\s/.test(s[i]!)) i++;
      else return;
    }
  };
  const str = (q: string): string => {
    if (q === "'") loose.add('single quotes');
    const from = ++i;
    let end = s.indexOf(q, i);
    if (end < 0) fail('a text value is never closed', from - 1);
    const esc = s.indexOf('\\', i);
    if (esc < 0 || esc > end) { i = end + 1; return s.slice(from, end); }
    let out = '';
    for (;;) {
      if (i >= n) fail('a text value is never closed', from - 1);
      const c = s[i]!;
      if (c === q) { i++; return out; }
      if (c !== '\\') {
        let j = i + 1;
        while (j < n && s[j] !== q && s[j] !== '\\') j++;
        out += s.slice(i, j);
        i = j;
        continue;
      }
      const e = s[++i];
      i++;
      if (e === 'u' || e === 'x') {
        const w = e === 'u' ? 4 : 2;
        const hx = s.slice(i, i + w);
        if (hx.length < w || !/^[\da-f]+$/i.test(hx)) fail('a character code is broken');
        out += String.fromCharCode(parseInt(hx, 16));
        i += w;
      } else if (e === '\r') { if (s[i] === '\n') i++; } else if (e === '\n') { /* joined line */ } else out += (e !== undefined && ESC[e]) || (e ?? '');
    }
  };
  const put = (v: unknown) => {
    const top = stack.at(-1);
    if (!top) { root = v; has = true; } else if (Array.isArray(top)) top.push(v);
    else {
      const k = keys.at(-1)!;
      if (top.has(k)) loose.add('repeated names');
      top.set(k, v);
    }
  };

  for (;;) {
    ws();
    const top = stack.at(-1);
    if (!top && has) { if (i < n) fail('there is extra text after the end'); break; }
    if (i >= n) fail(stack.length ? 'the file stops before every bracket is closed' : 'there is nothing here');
    const c = s[i]!;
    if (top) {
      if (c === (Array.isArray(top) ? ']' : '}')) {
        if (comma) loose.add('trailing commas');
        i++;
        stack.pop();
        if (!Array.isArray(top)) keys.pop();
        after = true;
        comma = false;
        continue;
      }
      if (after) {
        if (c !== ',') fail(`expected a comma but found ${JSON.stringify(c)}`);
        i++;
        after = false;
        comma = true;
        continue;
      }
      if (!Array.isArray(top)) {
        let k: string;
        if (c === '"' || c === "'") k = str(c);
        else {
          WORD.lastIndex = i;
          const w = WORD.exec(s) ?? fail(`expected a name but found ${JSON.stringify(c)}`);
          loose.add('names without quotes');
          k = w[0];
          i += k.length;
        }
        ws();
        if (s[i] !== ':') fail('expected a colon after a name');
        i++;
        ws();
        keys[keys.length - 1] = k;
      }
    }
    comma = false;
    const v = s[i];
    if (v === '{' || v === '[') {
      const box = v === '[' ? [] : new Map<string, unknown>();
      put(box);
      stack.push(box);
      if (v === '{') keys.push('');
      after = false;
      i++;
      continue;
    }
    if (v === '"' || v === "'") put(str(v));
    else if (s.startsWith('true', i)) { put(true); i += 4; }
    else if (s.startsWith('false', i)) { put(false); i += 5; }
    else if (s.startsWith('null', i)) { put(null); i += 4; }
    else {
      NUM.lastIndex = i;
      const w = NUM.exec(s) ?? fail(v === undefined ? 'the file stops before every bracket is closed' : `did not expect ${JSON.stringify(v)}`);
      const t = w[0];
      const x = /^[-+]?0x/i.test(t) ? Number(t.replace(/^[-+]/, '')) * (t[0] === '-' ? -1 : 1) : Number(t);
      put(t.length < 16 && Number.isFinite(x) ? x : String(x) === t ? x : new Raw(t));
      i += t.length;
    }
    after = true;
  }
  return { value: root, loose: [...loose] };
}

/** The browser's own parser when it loses nothing, otherwise the careful one. */
export function parseJson(s: string): Parsed {
  // It would round long numbers and reorder names that are numbers.
  if (!/[\d.]{16}/.test(s) && !/"\d{1,10}"\s*:/.test(s)) {
    try { return { value: JSON.parse(s.charCodeAt(0) === 0xfeff ? s.slice(1) : s), loose: [] }; } catch { /* explain below */ }
  }
  return parseLoose(s);
}

/** One JSON value per line. Lines are read when they are looked at. */
export function parseLines(s: string): Lazy {
  const at: number[] = [];
  for (let i = 0; i < s.length;) {
    let e = s.indexOf('\n', i);
    if (e < 0) e = s.length;
    let a = i;
    while (a < e && s.charCodeAt(a) <= 32) a++;
    if (a < e) at.push(a, e);
    i = e + 1;
  }
  return new Lazy(at.length / 2, (i) => {
    const line = s.slice(at[i * 2], at[i * 2 + 1]);
    try { return parseJson(line).value; } catch (e) { return new Raw(`${(e as Error).message} ${line.slice(0, 200)}`, 'bad'); }
  });
}
