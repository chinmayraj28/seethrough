/** Outlines of the common preset shapes, as SVG path data in a w by h box. */
type P = (w: number, h: number, a: (i: number, d: number) => number) => string;
const poly = (...p: number[]) => p.reduce((s, v, i) => s + (i % 2 ? ` ${v.toFixed(2)}` : `${i ? 'L' : 'M'}${v.toFixed(2)}`), '') + 'Z';
const oval = (x: number, y: number, rx: number, ry: number) => `M${x - rx} ${y}a${rx} ${ry} 0 1 1 ${2 * rx} 0a${rx} ${ry} 0 1 1 ${-2 * rx} 0Z`;
const star = (n: number, inner: number): P => (w, h) => poly(...Array.from({ length: n * 2 }, (_, i) => { const r = i % 2 ? inner : 1, t = (i * Math.PI) / n - Math.PI / 2; return [w / 2 + (Math.cos(t) * r * w) / 2, h / 2 + (Math.sin(t) * r * h) / 2]; }).flat());
const round = (w: number, h: number, r: number, c = [1, 1, 1, 1]) => {
  const [a, b, d, e] = c.map((x) => (x ? r : 0)) as [number, number, number, number];
  return `M${a} 0H${w - b}${b ? `A${b} ${b} 0 0 1 ${w} ${b}` : ''}V${h - d}${d ? `A${d} ${d} 0 0 1 ${w - d} ${h}` : ''}H${e}${e ? `A${e} ${e} 0 0 1 0 ${h - e}` : ''}V${a}${a ? `A${a} ${a} 0 0 1 ${a} 0` : ''}Z`;
};
const rect: P = (w, h) => poly(0, 0, w, 0, w, h, 0, h);
const arrow = (dir: 'r' | 'l' | 'u' | 'd'): P => (w, h, a) => {
  const flat = dir === 'r' || dir === 'l';
  const L = flat ? w : h, T = flat ? h : w;
  const t = (T * (1 - a(0, 0.5))) / 2, n = L - Math.min(L, Math.min(w, h) * a(1, 0.5));
  const p = [0, t, n, t, n, 0, L, T / 2, n, T, n, T - t, 0, T - t];
  const q: number[] = [];
  for (let i = 0; i < p.length; i += 2) { const x = p[i]!, y = p[i + 1]!; if (dir === 'r') q.push(x, y); else if (dir === 'l') q.push(w - x, y); else if (dir === 'd') q.push(y, x); else q.push(y, h - x); }
  return poly(...q);
};
const callout = (r: boolean): P => (w, h, a) => {
  const x = w * (0.5 + a(0, -0.20833)), y = h * (0.5 + a(1, 0.625));
  const body = r ? round(w, h, Math.min(w, h) * 0.16667) : rect(w, h, a);
  const side = Math.abs(y - h / 2) / h > Math.abs(x - w / 2) / w;
  const s = 0.09;
  const m = side ? [w * Math.min(0.8, Math.max(0.2, x / w)), y > h / 2 ? h : 0] : [x > w / 2 ? w : 0, h * Math.min(0.8, Math.max(0.2, y / h))];
  return `${body}${side ? poly(m[0]! - w * s, m[1]!, x, y, m[0]! + w * s, m[1]!) : poly(m[0]!, m[1]! - h * s, x, y, m[0]!, m[1]! + h * s)}`;
};
const can: P = (w, h, a) => { const r = (Math.min(w, h) * a(0, 0.25)) / 2; return `M0 ${r}A${w / 2} ${r} 0 0 1 ${w} ${r}V${h - r}A${w / 2} ${r} 0 0 1 0 ${h - r}ZM0 ${r}A${w / 2} ${r} 0 0 0 ${w} ${r}`; };

const SHAPES: Record<string, P> = {
  rect, ellipse: (w, h) => oval(w / 2, h / 2, w / 2, h / 2),
  roundRect: (w, h, a) => round(w, h, Math.min(w, h) * Math.min(0.5, Math.max(0, a(0, 0.16667)))),
  round1Rect: (w, h, a) => round(w, h, Math.min(w, h) * a(0, 0.16667), [0, 1, 0, 0]),
  round2SameRect: (w, h, a) => round(w, h, Math.min(w, h) * a(0, 0.16667), [1, 1, 0, 0]),
  round2DiagRect: (w, h, a) => round(w, h, Math.min(w, h) * a(0, 0.16667), [1, 0, 1, 0]),
  snip1Rect: (w, h, a) => { const s = Math.min(w, h) * a(0, 0.16667); return poly(0, 0, w - s, 0, w, s, w, h, 0, h); },
  snip2SameRect: (w, h, a) => { const s = Math.min(w, h) * a(0, 0.16667); return poly(s, 0, w - s, 0, w, s, w, h, 0, h, 0, s); },
  triangle: (w, h, a) => poly(w * a(0, 0.5), 0, w, h, 0, h), rtTriangle: (w, h) => poly(0, 0, w, h, 0, h),
  diamond: (w, h) => poly(w / 2, 0, w, h / 2, w / 2, h, 0, h / 2),
  parallelogram: (w, h, a) => { const s = Math.min(w, h) * a(0, 0.25); return poly(s, 0, w, 0, w - s, h, 0, h); },
  trapezoid: (w, h, a) => { const s = Math.min(w, h) * a(0, 0.25); return poly(s, 0, w - s, 0, w, h, 0, h); },
  pentagon: (w, h) => poly(w / 2, 0, w, h * 0.382, w * 0.809, h, w * 0.191, h, 0, h * 0.382),
  hexagon: (w, h, a) => { const s = Math.min(w, h) * a(0, 0.25); return poly(s, 0, w - s, 0, w, h / 2, w - s, h, s, h, 0, h / 2); },
  heptagon: (w, h) => poly(w / 2, 0, w * 0.9, h * 0.2, w, h * 0.643, w * 0.722, h, w * 0.278, h, 0, h * 0.643, w * 0.1, h * 0.2),
  octagon: (w, h, a) => { const s = Math.min(w, h) * a(0, 0.29289); return poly(s, 0, w - s, 0, w, s, w, h - s, w - s, h, s, h, 0, h - s, 0, s); },
  plus: (w, h, a) => { const s = Math.min(w, h) * a(0, 0.25); return poly(s, 0, w - s, 0, w - s, s, w, s, w, h - s, w - s, h - s, w - s, h, s, h, s, h - s, 0, h - s, 0, s, s, s); },
  chevron: (w, h, a) => { const s = Math.min(w, Math.min(w, h) * a(0, 0.5)); return poly(0, 0, w - s, 0, w, h / 2, w - s, h, 0, h, s, h / 2); },
  homePlate: (w, h, a) => { const s = Math.min(w, Math.min(w, h) * a(0, 0.5)); return poly(0, 0, w - s, 0, w, h / 2, w - s, h, 0, h); },
  rightArrow: arrow('r'), leftArrow: arrow('l'), upArrow: arrow('u'), downArrow: arrow('d'),
  leftRightArrow: (w, h, a) => { const t = (h * (1 - a(0, 0.5))) / 2, n = Math.min(w / 2, Math.min(w, h) * a(1, 0.5)); return poly(0, h / 2, n, 0, n, t, w - n, t, w - n, 0, w, h / 2, w - n, h, w - n, h - t, n, h - t, n, h); },
  upDownArrow: (w, h, a) => { const t = (w * (1 - a(0, 0.5))) / 2, n = Math.min(h / 2, Math.min(w, h) * a(1, 0.5)); return poly(w / 2, 0, w, n, w - t, n, w - t, h - n, w, h - n, w / 2, h, 0, h - n, t, h - n, t, n, 0, n); },
  notchedRightArrow: (w, h, a) => { const t = (h * (1 - a(0, 0.5))) / 2, n = w - Math.min(w, h) * a(1, 0.5); return poly(0, t, n, t, n, 0, w, h / 2, n, h, n, h - t, 0, h - t, (h / 2 - t) / 2, h / 2); },
  star4: star(4, 0.38), star5: star(5, 0.382), star6: star(6, 0.577), star8: star(8, 0.75), star12: star(12, 0.75), star16: star(16, 0.75), star24: star(24, 0.75), star32: star(32, 0.75), irregularSeal1: star(11, 0.6), irregularSeal2: star(13, 0.65),
  donut: (w, h, a) => { const s = Math.min(w, h) * a(0, 0.25); return oval(w / 2, h / 2, w / 2, h / 2) + oval(w / 2, h / 2, Math.max(0.1, w / 2 - s), Math.max(0.1, h / 2 - s)); },
  frame: (w, h, a) => { const s = Math.min(w, h) * a(0, 0.125); return rect(w, h, a) + `M${s} ${s}V${h - s}H${w - s}V${s}Z`; },
  can, flowChartMagneticDisk: can,
  cube: (w, h, a) => { const s = Math.min(w, h) * a(0, 0.25); return `${poly(0, s, s, 0, w, 0, w, h - s, w - s, h, 0, h)}M0 ${s}H${w - s}V${h}M${w - s} ${s}L${w} 0`; },
  wedgeRectCallout: callout(false), wedgeRoundRectCallout: callout(true),
  wedgeEllipseCallout: (w, h, a) => oval(w / 2, h / 2, w / 2, h / 2) + poly(w * 0.35, h * 0.85, w * (0.5 + a(0, -0.20833)), h * (0.5 + a(1, 0.625)), w * 0.6, h * 0.9),
  cloud: (w, h) => `M${w * 0.1} ${h * 0.62}A${w * 0.17} ${h * 0.2} 0 0 1 ${w * 0.18} ${h * 0.3}A${w * 0.2} ${h * 0.24} 0 0 1 ${w * 0.5} ${h * 0.15}A${w * 0.19} ${h * 0.22} 0 0 1 ${w * 0.83} ${h * 0.28}A${w * 0.17} ${h * 0.2} 0 0 1 ${w * 0.9} ${h * 0.64}A${w * 0.17} ${h * 0.2} 0 0 1 ${w * 0.68} ${h * 0.86}A${w * 0.2} ${h * 0.2} 0 0 1 ${w * 0.36} ${h * 0.88}A${w * 0.17} ${h * 0.2} 0 0 1 ${w * 0.1} ${h * 0.62}Z`,
  heart: (w, h) => `M${w / 2} ${h * 0.25}C${w * 0.6} ${-h * 0.08} ${w * 1.1} ${h * 0.05} ${w * 0.96} ${h * 0.4}C${w * 0.88} ${h * 0.62} ${w * 0.66} ${h * 0.8} ${w / 2} ${h}C${w * 0.34} ${h * 0.8} ${w * 0.12} ${h * 0.62} ${w * 0.04} ${h * 0.4}C${-w * 0.1} ${h * 0.05} ${w * 0.4} ${-h * 0.08} ${w / 2} ${h * 0.25}Z`,
  line: (w, h) => `M0 0L${w} ${h}`, straightConnector1: (w, h) => `M0 0L${w} ${h}`,
  bentConnector2: (w, h) => `M0 0H${w}V${h}`, bentConnector3: (w, h, a) => `M0 0H${w * a(0, 0.5)}V${h}H${w}`,
  curvedConnector3: (w, h) => `M0 0C${w / 2} 0 ${w / 2} ${h} ${w} ${h}`,
  arc: (w, h, a) => { const s = a(0, 162) * (100000 / 60000), e = a(1, 0) * (100000 / 60000); const at = (d: number) => `${w / 2 + (w / 2) * Math.cos((d * Math.PI) / 180)} ${h / 2 + (h / 2) * Math.sin((d * Math.PI) / 180)}`; return `M${at(s || 270)}A${w / 2} ${h / 2} 0 ${(e - (s || 270) + 720) % 360 > 180 ? 1 : 0} 1 ${at(e)}`; },
  leftBracket: (w, h) => `M${w} 0Q0 0 0 ${h * 0.08}V${h * 0.92}Q0 ${h} ${w} ${h}`, rightBracket: (w, h) => `M0 0Q${w} 0 ${w} ${h * 0.08}V${h * 0.92}Q${w} ${h} 0 ${h}`,
  leftBrace: (w, h) => `M${w} 0Q${w / 2} 0 ${w / 2} ${h * 0.08}V${h * 0.42}Q${w / 2} ${h / 2} 0 ${h / 2}Q${w / 2} ${h / 2} ${w / 2} ${h * 0.58}V${h * 0.92}Q${w / 2} ${h} ${w} ${h}`,
  rightBrace: (w, h) => `M0 0Q${w / 2} 0 ${w / 2} ${h * 0.08}V${h * 0.42}Q${w / 2} ${h / 2} ${w} ${h / 2}Q${w / 2} ${h / 2} ${w / 2} ${h * 0.58}V${h * 0.92}Q${w / 2} ${h} 0 ${h}`,
  flowChartDocument: (w, h) => `M0 0H${w}V${h * 0.82}C${w * 0.6} ${h * 0.75} ${w * 0.45} ${h * 1.12} 0 ${h * 0.93}Z`,
  flowChartPredefinedProcess: (w, h, a) => `${rect(w, h, a)}M${w / 8} 0V${h}M${(w * 7) / 8} 0V${h}`,
  flowChartManualInput: (w, h) => poly(0, h / 5, w, 0, w, h, 0, h), flowChartOffpageConnector: (w, h) => poly(0, 0, w, 0, w, h * 0.8, w / 2, h, 0, h * 0.8),
  flowChartTerminator: (w, h) => round(w, h, Math.min(w, h) / 2), flowChartMerge: (w, h) => poly(0, 0, w, 0, w / 2, h),
};
const ALIAS: Record<string, string> = { flowChartProcess: 'rect', flowChartAlternateProcess: 'roundRect', flowChartDecision: 'diamond', flowChartInputOutput: 'parallelogram', flowChartConnector: 'ellipse', flowChartPreparation: 'hexagon', flowChartExtract: 'triangle', flowChartManualOperation: 'flowChartMerge', bentConnector4: 'bentConnector3', bentConnector5: 'bentConnector3', curvedConnector2: 'curvedConnector3', curvedConnector4: 'curvedConnector3', actionButtonBlank: 'rect', foldedCorner: 'snip1Rect', mathPlus: 'plus', cloudCallout: 'cloud', stripedRightArrow: 'rightArrow', snip2DiagRect: 'octagon', plaque: 'octagon', decagon: 'octagon', dodecagon: 'octagon' };

export function shapePath(name: string, w: number, h: number, adj: (number | undefined)[] = []): { d: string; known: boolean; open: boolean } {
  const f = SHAPES[name] ?? SHAPES[ALIAS[name] ?? ''];
  const a = (i: number, d: number) => adj[i] ?? d;
  return { d: (f ?? rect)(Math.max(0.01, w), Math.max(0.01, h), a), known: !!f, open: /^(line|.*Connector\d?|arc|left(Bracket|Brace)|right(Bracket|Brace))$/.test(name) };
}
