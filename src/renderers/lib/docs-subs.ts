export interface Cue { from: number; to?: number; text: string; who?: string }

const secs = (s: string): number => s.replace(',', '.').split(':').reduce((n, x) => n * 60 + parseFloat(x), 0);
const T = '(?:\\d+:)?\\d{1,2}:\\d{2}[.,]\\d{1,3}|(?:\\d+:)?\\d{1,2}:\\d{2}';
const RANGE = new RegExp(`^\\s*(${T})\\s*-->\\s*(${T})`);
const strip = (s: string) => s.replace(/<\/?[a-z][^>]*>|<\d[\d:.]*>/gi, '').replace(/\{\\[^}]*\}/g, '').replace(/&(amp|lt|gt|nbsp|lrm|rlm);/g, (_, e: string) => ({ amp: '&', lt: '<', gt: '>', nbsp: ' ' })[e] ?? '');

/** Reads every common subtitle format into the same list. */
export function parseSubs(text: string, ext: string): { cues: Cue[]; info: [string, string][] } {
  const all = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split('\n');
  const cues: Cue[] = [];
  const info: [string, string][] = [];
  const MAX = 500_000;
  if (ext === 'ass' || ext === 'ssa' || /^\[Script Info\]/im.test(text.slice(0, 2000))) {
    let part = '', keys: string[] = [];
    for (const l of all) {
      const sec = /^\[(.+)\]\s*$/.exec(l);
      if (sec) { part = sec[1]!.toLowerCase(); continue; }
      if (part === 'script info') { const m = /^(Title|PlayResX|PlayResY|Original Script): *(.+)/.exec(l); if (m) info.push([m[1]!, m[2]!]); }
      if (part !== 'events') continue;
      if (/^Format:/i.test(l)) keys = l.slice(7).split(',').map((k) => k.trim().toLowerCase());
      else if (/^Dialogue:/i.test(l) && cues.length < MAX) {
        const k = keys.length ? keys : ['layer', 'start', 'end', 'style', 'name', 'marginl', 'marginr', 'marginv', 'effect', 'text'];
        const v = l.slice(9).split(',');
        const f = (n: string) => (v[k.indexOf(n)] ?? '').trim();
        const body = v.slice(k.indexOf('text')).join(',');
        // Drawings are vector commands, not words.
        const t = /\{[^}]*\\p[1-9]/.test(body) ? '' : strip(body.replace(/\\N/gi, '\n').replace(/\\h/g, ' ').replace(/\{[^}]*\}/g, '')).trim();
        if (t) cues.push({ from: secs(f('start')), to: secs(f('end')), text: t, who: f('name') || f('actor') || undefined });
      }
    }
  } else if (ext === 'lrc' || (!text.includes('-->') && /^\[\d+:\d\d/m.test(text))) {
    for (const l of all) {
      const tag = /^\[(ti|ar|al|by|au):(.*)\]\s*$/i.exec(l);
      if (tag) { info.push([{ ti: 'Title', ar: 'Artist', al: 'Album', by: 'Made by', au: 'Author' }[tag[1]!.toLowerCase()]!, tag[2]!.trim()]); continue; }
      const at = [...l.matchAll(/\[(\d+:\d\d(?:[.:]\d+)?)\]/g)];
      const body = l.replace(/\[[^\]]*\]/g, '').replace(/<\d+:\d\d[^>]*>/g, '').trim();
      for (const m of at) if (cues.length < MAX) cues.push({ from: secs(m[1]!.replace(/^(\d+:\d\d):/, '$1.')), text: body });
    }
    cues.sort((a, b) => a.from - b.from);
  } else if (ext === 'sbv' || /^\d+:\d\d:\d\d\.\d+,\d+:\d\d:\d\d\.\d+/m.test(text.slice(0, 500))) {
    let c: Cue | null = null;
    for (const l of all) {
      const m = /^(\d+:\d\d:\d\d\.\d+),(\d+:\d\d:\d\d\.\d+)\s*$/.exec(l);
      if (m) { c = { from: secs(m[1]!), to: secs(m[2]!), text: '' }; if (cues.length < MAX) cues.push(c); } else if (!l.trim()) c = null; else if (c) c.text += (c.text ? '\n' : '') + strip(l.replace(/\[br\]/g, '\n'));
    }
  } else {
    let c: Cue | null = null;
    for (let i = 0; i < all.length; i++) {
      const m = RANGE.exec(all[i]!);
      if (m) { c = { from: secs(m[1]!), to: secs(m[2]!), text: '' }; if (cues.length < MAX) cues.push(c); continue; }
      if (!all[i]!.trim()) { c = null; continue; }
      if (c) { const v = /^<v(?:\.[^ >]*)? ([^>]+)>/.exec(all[i]!); if (v) c.who = v[1]; c.text += (c.text ? '\n' : '') + strip(all[i]!); }
    }
  }
  return { cues, info };
}

export function clock(s: number): string {
  const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60;
  const t = (s % 60).toFixed(1).padStart(4, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${t}` : `${m}:${t}`;
}
