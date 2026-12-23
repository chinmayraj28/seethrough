/** Line formats shared by contact cards and calendars. */
export interface Line { name: string; params: Record<string, string>; value: string; group?: string }

export function contentLines(text: string): Line[] {
  // vCard 2.1 breaks quoted-printable values with a trailing "=".
  const joined = text.replace(/\r\n?/g, '\n').replace(/\n[ \t]/g, '').replace(/^([^\n:]*ENCODING=QUOTED-PRINTABLE[^\n:]*:(?:[^\n]*=\n)+[^\n]*)/gim, (m) => m.replace(/=\n/g, ''));
  const out: Line[] = [];
  for (const l of joined.split('\n')) {
    let q = false, cut = -1;
    for (let i = 0; i < l.length; i++) { if (l[i] === '"') q = !q; else if (l[i] === ':' && !q) { cut = i; break; } }
    if (cut < 1) continue;
    const bits = l.slice(0, cut).match(/(?:[^;"]|"[^"]*")+/g) ?? [];
    let name = bits[0]!.toUpperCase(), group: string | undefined;
    const dot = name.indexOf('.');
    if (dot > 0) { group = name.slice(0, dot); name = name.slice(dot + 1); }
    const params: Record<string, string> = {};
    for (const b of bits.slice(1)) {
      const e = b.indexOf('=');
      const k = e < 0 ? 'TYPE' : b.slice(0, e).toUpperCase(), v = (e < 0 ? b : b.slice(e + 1)).replace(/"/g, '');
      if (e < 0 && /^(QUOTED-PRINTABLE|BASE64)$/i.test(v)) params.ENCODING = v; else params[k] = params[k] ? `${params[k]},${v}` : v;
    }
    let value = l.slice(cut + 1);
    if (/quoted-printable/i.test(params.ENCODING ?? '')) {
      const b: number[] = [];
      for (let i = 0; i < value.length; i++) {
        const m = value[i] === '=' ? /^[0-9A-F]{2}/i.exec(value.slice(i + 1, i + 3)) : null;
        if (m) { b.push(parseInt(m[0], 16)); i += 2; } else b.push(...new TextEncoder().encode(value[i]));
      }
      try { value = new TextDecoder(params.CHARSET || 'utf-8').decode(Uint8Array.from(b)); } catch { value = new TextDecoder().decode(Uint8Array.from(b)); }
    }
    out.push({ name, params, value, group });
  }
  return out;
}
export const unescape = (s: string) => s.replace(/\\n/gi, '\n').replace(/\\([,;:\\])/g, '$1').trim();
/** Splits on a separator that is not escaped. */
export const pieces = (s: string, by = ';') => s.split(new RegExp(`(?<!\\\\)${by}`)).map(unescape);

export interface Moment { date: Date; allDay: boolean; zone: string; text: string }
/** Reads 20260115T093000Z and friends. The clock time is kept as written, with its zone. */
export function moment(l: Line | undefined): Moment | undefined {
  const m = /^(\d{4})-?(\d\d)-?(\d\d)(?:T(\d\d):?(\d\d):?(\d\d)?(Z)?)?/.exec(l?.value.trim() ?? '');
  if (!m) return undefined;
  const date = new Date(Date.UTC(+m[1]!, +m[2]! - 1, +m[3]!, +(m[4] ?? 0), +(m[5] ?? 0), +(m[6] ?? 0)));
  if (Number.isNaN(+date)) return undefined;
  const allDay = m[4] === undefined;
  const day = date.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
  return { date, allDay, zone: m[7] ? 'UTC' : l!.params.TZID ?? '', text: allDay ? day : `${day}, ${m[4]}:${m[5]}` };
}

const DAYS: Record<string, string> = { MO: 'Monday', TU: 'Tuesday', WE: 'Wednesday', TH: 'Thursday', FR: 'Friday', SA: 'Saturday', SU: 'Sunday' };
/** A repeat rule in words. */
export function repeats(rule: string): string {
  const r = Object.fromEntries(rule.toUpperCase().split(';').map((x) => x.split('=') as [string, string]));
  const n = +(r.INTERVAL ?? 1);
  const unit = { DAILY: 'day', WEEKLY: 'week', MONTHLY: 'month', YEARLY: 'year', HOURLY: 'hour', MINUTELY: 'minute' }[r.FREQ ?? ''];
  if (!unit) return '';
  let s = n > 1 ? `Every ${n} ${unit}s` : `Every ${unit}`;
  if (r.BYDAY) s += ` on ${r.BYDAY.split(',').map((d) => { const m = /^([+-]?\d+)?(\w\w)$/.exec(d); const k = m?.[1]; const day = DAYS[m?.[2] ?? ''] ?? d; return k ? `the ${k === '-1' ? 'last' : ({ 1: 'first', 2: 'second', 3: 'third', 4: 'fourth' } as Record<string, string>)[+k] ?? `${k}th`} ${day}` : day; }).join(', ')}`;
  if (r.BYMONTHDAY) s += ` on day ${r.BYMONTHDAY.replace(/,/g, ', ')}`;
  if (r.COUNT) s += `, ${r.COUNT} times`;
  if (r.UNTIL) s += ` until ${moment({ name: '', params: {}, value: r.UNTIL.slice(0, 8) })?.text ?? r.UNTIL}`;
  return s;
}
