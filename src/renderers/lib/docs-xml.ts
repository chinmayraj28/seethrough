/** Small helpers for reading XML by local name, whatever prefix the writer chose. */
export function parseXml(text: string, what = 'The file'): Document {
  const d = new DOMParser().parseFromString(text.replace(/^[\uFEFF\s]+/, ''), 'application/xml');
  if (d.getElementsByTagName('parsererror').length) throw new Error(`${what} is damaged. Its XML breaks off or does not add up.`);
  return d;
}

export type El = Element | null | undefined;

export function kids(e: El, name?: string): Element[] {
  if (!e) return [];
  return name === undefined ? [...e.children] : [...e.children].filter((c) => c.localName === name);
}

/** Follows a path of child names: kid(sp, 'spPr', 'xfrm'). */
export function kid(e: El, ...path: string[]): Element | undefined {
  let at: El = e;
  for (const n of path) {
    let next: Element | undefined;
    for (let c = at?.firstElementChild; c; c = c.nextElementSibling) if (c.localName === n) { next = c; break; }
    if (!next) return undefined;
    at = next;
  }
  return at ?? undefined;
}

export const all = (e: Element | Document, name: string): Element[] => [...e.getElementsByTagNameNS('*', name)];

/** Attribute by local name. With `ns`, only one with that prefix. */
export function at(e: El, name: string, ns?: string): string | undefined {
  if (!e) return undefined;
  for (const a of e.attributes) if (a.localName === name && (ns === undefined || a.prefix === ns)) return a.value;
  return undefined;
}
export const num = (s: string | null | undefined): number | undefined => {
  if (s === undefined || s === null || s === '') return undefined;
  const n = Number(s);
  return Number.isFinite(n) ? n : undefined;
};
