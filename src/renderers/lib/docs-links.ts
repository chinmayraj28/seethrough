const SECOND = new Set(['co', 'com', 'org', 'net', 'gov', 'edu', 'ac', 'gob', 'or', 'ne', 'go', 'nhs', 'ltd', 'plc', 'sch']);

/** The part of a host name that somebody registered: "mail.shop.co.uk" gives "shop.co.uk". */
export function site(host: string): string {
  const p = host.toLowerCase().replace(/\.$/, '').split('.');
  const n = p.length > 2 && p.at(-1)!.length === 2 && SECOND.has(p.at(-2)!) ? 3 : 2;
  return p.slice(-n).join('.');
}

/** The address a piece of link text claims to be, or ''. */
export function claimed(text: string): string {
  const m = /^\s*(?:https?:\/\/)?(?:[\w.-]+@)?((?:[a-z0-9\u00a1-\uffff-]+\.)+[a-z\u00a1-\uffff]{2,})(?::\d+)?(?:[/?#]\S*)?\s*$/i.exec(text);
  // "report.pdf" and "index.html" are file names, not addresses.
  if (!m || (!/^\s*https?:/i.test(text) && /\.(pdf|docx?|xlsx?|pptx?|html?|txt|zip|jpe?g|png|csv|md|js|ts|py|sh|rs)$/i.test(m[1]!))) return '';
  return m[1]!.toLowerCase();
}

/** Says when a link shows one site and opens another. */
export function liar(text: string, href: string): { shown: string; real: string } | null {
  const shown = claimed(text);
  if (!shown || !/^https?:/i.test(href)) return null;
  let real: string;
  try { real = new URL(href).hostname; } catch { return null; }
  return site(shown) !== site(real) && asciiHost(shown) !== real ? { shown, real } : null;
}
const asciiHost = (h: string) => { try { return new URL(`http://${h}`).hostname; } catch { return h; } };
