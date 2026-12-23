import { at, kid, kids, num, type El } from './docs-xml';

const PRESET: Record<string, string> = { black: '000000', white: 'ffffff', red: 'ff0000', green: '008000', blue: '0000ff', yellow: 'ffff00', gray: '808080', grey: '808080', orange: 'ffa500', ltGray: 'd3d3d3', dkGray: 'a9a9a9', cyan: '00ffff', magenta: 'ff00ff', navy: '000080', purple: '800080', silver: 'c0c0c0', teal: '008080', maroon: '800000', lime: '00ff00', olive: '808000', dkBlue: '00008b', dkGreen: '006400', dkRed: '8b0000' };
export type Rgba = [number, number, number, number];
const hex = (s: string): Rgba | null => { const n = /^[0-9a-f]{6}$/i.test(s) ? parseInt(s, 16) : NaN; return Number.isNaN(n) ? null : [n >> 16, (n >> 8) & 255, n & 255, 1]; };

export function toHsl([r, g, b]: Rgba): [number, number, number] {
  const [x, y, z] = [r / 255, g / 255, b / 255];
  const hi = Math.max(x, y, z), lo = Math.min(x, y, z), l = (hi + lo) / 2, d = hi - lo;
  if (!d) return [0, 0, l];
  const s = d / (1 - Math.abs(2 * l - 1));
  const h = hi === x ? ((y - z) / d + 6) % 6 : hi === y ? (z - x) / d + 2 : (x - y) / d + 4;
  return [h * 60, s, l];
}
export function fromHsl(h: number, s: number, l: number, a = 1): Rgba {
  s = Math.min(1, Math.max(0, s)); l = Math.min(1, Math.max(0, l));
  const f = (n: number) => { const k = (n + h / 30) % 12; return Math.round(255 * (l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1)))); };
  return [f(0), f(8), f(4), a];
}
export const paint = (c: Rgba) => (c[3] >= 1 ? `rgb(${c[0]},${c[1]},${c[2]})` : `rgba(${c[0]},${c[1]},${c[2]},${c[3].toFixed(3)})`);

export type Theme = Record<string, string>;
/** Reads an Office colour: the first colour child of `e`, with its adjustments applied. */
export function color(e: El, theme: Theme, map: Record<string, string>, own?: Rgba | null): Rgba | null {
  const c = kids(e).find((x) => /Clr$/.test(x.localName) && x.localName !== 'clrMap');
  if (!c) return null;
  let v: Rgba | null = null;
  const val = at(c, 'val') ?? '';
  switch (c.localName) {
    case 'srgbClr': v = hex(val); break;
    case 'sysClr': v = hex(at(c, 'lastClr') ?? (val === 'window' ? 'ffffff' : '000000')); break;
    case 'schemeClr': v = val === 'phClr' ? own ?? null : hex(theme[map[val] ?? val] ?? ''); break;
    case 'prstClr': v = hex(PRESET[val] ?? ''); break;
    case 'scrgbClr': { const g = (n: string) => Math.round(255 * Math.min(1, (num(at(c, n)) ?? 0) / 100000) ** (1 / 2.2)); v = [g('r'), g('g'), g('b'), 1]; break; }
    case 'hslClr': v = fromHsl((num(at(c, 'hue')) ?? 0) / 60000, (num(at(c, 'sat')) ?? 0) / 100000, (num(at(c, 'lum')) ?? 0) / 100000); break;
    default:
  }
  if (!v) return null;
  for (const m of kids(c)) {
    const k = (num(at(m, 'val')) ?? 100000) / 100000;
    const [h, s, l] = toHsl(v);
    switch (m.localName) {
      case 'lumMod': v = fromHsl(h, s, l * k, v[3]); break;
      case 'lumOff': v = fromHsl(h, s, l + k, v[3]); break;
      case 'satMod': v = fromHsl(h, s * k, l, v[3]); break;
      case 'satOff': v = fromHsl(h, s + k, l, v[3]); break;
      case 'hueOff': v = fromHsl((h + (k * 100000) / 60000 + 360) % 360, s, l, v[3]); break;
      case 'shade': v = [Math.round(v[0] * k), Math.round(v[1] * k), Math.round(v[2] * k), v[3]]; break;
      case 'tint': v = [Math.round(255 - (255 - v[0]) * k), Math.round(255 - (255 - v[1]) * k), Math.round(255 - (255 - v[2]) * k), v[3]]; break;
      case 'alpha': v = [v[0], v[1], v[2], k]; break;
      case 'inv': v = [255 - v[0], 255 - v[1], 255 - v[2], v[3]]; break;
      case 'gray': { const g = Math.round(v[0] * 0.3 + v[1] * 0.59 + v[2] * 0.11); v = [g, g, g, v[3]]; break; }
      default:
    }
  }
  return v;
}
export const themeColors = (theme: Document | null): Theme => {
  const out: Theme = {};
  const s = kid(theme?.documentElement, 'themeElements', 'clrScheme');
  for (const c of kids(s)) { const v = color(c, {}, {}); if (v) out[c.localName] = v.slice(0, 3).map((x) => x.toString(16).padStart(2, '0')).join(''); }
  return out;
};
