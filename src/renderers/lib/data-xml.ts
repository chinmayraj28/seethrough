import { Raw, type Kid, type Model } from './data-values';

export function xmlRoot(text: string): Element {
  const doc = new DOMParser().parseFromString(text.replace(/^\s+(?=<\?xml)/, ''), 'text/xml');
  const err = doc.querySelector('parsererror');
  if (err) {
    const m = /line (\d+) at column (\d+): ([^\n]+)/.exec(err.textContent ?? '');
    throw new Error(m ? `This is not valid XML. Line ${m[1]}, column ${m[2]}: ${m[3]!.trim().replace(/\.?$/, '.')} The Source tab still works.` : 'This is not valid XML.');
  }
  return doc.documentElement;
}

type Part = Node;
const cache = new WeakMap<Element, Kid[]>();
const only = (e: Element): string | null => {
  for (let c = e.firstChild; c; c = c.nextSibling) if (c.nodeType !== 3 && c.nodeType !== 4) return null;
  return e.textContent ?? '';
};
const attrs = (e: Element) => {
  let s = '';
  for (const a of e.attributes) { s += ` ${a.name}="${a.value.length > 80 ? `${a.value.slice(0, 80)}…` : a.value}"`; if (s.length > 300) return `${s}…`; }
  return s;
};

/** Elements as rows: the name, its attributes, and its text when that is all it holds. */
export const xmlModel: Model = {
  describe(v) {
    const n = v as Part;
    if (n.nodeType === 1) {
      const e = n as Element, t = only(e);
      const text = t?.trim() ?? '';
      return { text: `${text.length > 200 ? `${text.slice(0, 200)}…` : text}`, cls: 'str', type: attrs(e).trim(), full: text || attrs(e).trim() || undefined };
    }
    const s = (n.nodeValue ?? '').trim();
    return { text: s.length > 300 ? `${s.slice(0, 300)}…` : s, cls: n.nodeType === 8 ? 'dim' : 'str', full: s };
  },
  words(v) {
    const n = v as Part;
    if (n.nodeType !== 1) return n.nodeValue ?? '';
    return `${only(n as Element) ?? ''}${attrs(n as Element)}`;
  },
  kids(v) {
    const n = v as Part;
    if (n.nodeType !== 1) return null;
    const e = n as Element;
    let list = cache.get(e);
    if (!list) {
      list = [];
      for (const a of e.attributes) list.push({ key: `@${a.name}`, value: a, seg: `/@${a.name}` });
      if (only(e) === null) {
        const seen = new Map<string, number>(), total = new Map<string, number>();
        for (let c = e.firstElementChild; c; c = c.nextElementSibling) total.set(c.nodeName, (total.get(c.nodeName) ?? 0) + 1);
        for (let c = e.firstChild; c; c = c.nextSibling) {
          if (c.nodeType === 1) {
            const k = (seen.get(c.nodeName) ?? 0) + 1;
            seen.set(c.nodeName, k);
            list.push({ key: c.nodeName, value: c, seg: `/${c.nodeName}${total.get(c.nodeName)! > 1 ? `[${k}]` : ''}` });
          } else if (c.nodeType === 8) list.push({ key: 'comment', value: c, seg: '/comment()' });
          else if (c.nodeType === 7) list.push({ key: `?${c.nodeName}`, value: c, seg: '/processing-instruction()' });
          else if (c.nodeValue?.trim()) list.push({ key: 'text', value: c, seg: '/text()' });
        }
      }
      cache.set(e, list);
    }
    const l = list;
    return l.length ? { n: l.length, at: (i) => l[i]! } : null;
  },
};

/** An XML property list as plain values. */
export function parsePlist(text: string): unknown {
  const root = xmlRoot(text);
  const top = root.nodeName === 'plist' ? root.firstElementChild : root;
  if (!top) throw new Error('This property list is empty.');
  const go = (e: Element, d: number): unknown => {
    if (d > 500) return new Raw('nested too deeply to show', 'bad');
    const t = e.textContent ?? '';
    switch (e.nodeName) {
      case 'dict': {
        const out = new Map<string, unknown>();
        for (let k = e.firstElementChild; k; k = k.nextElementSibling) {
          if (k.nodeName !== 'key') continue;
          const v = k.nextElementSibling;
          if (v) { out.set(k.textContent ?? '', go(v, d + 1)); k = v; }
        }
        return out;
      }
      case 'array': return [...e.children].map((c) => go(c, d + 1));
      case 'string': return t;
      case 'integer': return Number.isSafeInteger(Number(t)) ? Number(t) : new Raw(t.trim());
      case 'real': return Number(t);
      case 'true': return true;
      case 'false': return false;
      case 'date': return new Date(t.trim());
      case 'data': try { return Uint8Array.from(atob(t.replace(/\s+/g, '')), (c) => c.charCodeAt(0)); } catch { return new Raw('damaged data', 'bad'); }
    }
    return new Raw(`<${e.nodeName}> is not part of a property list`, 'bad');
  };
  return go(top, 0);
}
