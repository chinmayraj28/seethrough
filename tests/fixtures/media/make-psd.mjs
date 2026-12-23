// Writes layers.psd: a group, a mask, a clipped layer, a blend mode and a hidden layer. Run: node tests/fixtures/media/make-psd.mjs
import { writePsdUint8Array } from 'ag-psd';
import { writeFileSync } from 'node:fs';
const W = 320, H = 200;
const fill = (w, h, f) => { const data = new Uint8ClampedArray(w * h * 4); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) data.set(f(x, y), (y * w + x) * 4); return { width: w, height: h, data }; };
const box = (name, left, top, w, h, f, more = {}) => ({ name, left, top, right: left + w, bottom: top + h, imageData: fill(w, h, typeof f === 'function' ? f : () => f), ...more });
const disc = (c) => (x, y) => (Math.hypot(x - 45, y - 45) < 45 ? c : [0, 0, 0, 0]);
const children = [
  box('Background', 0, 0, W, H, [240, 236, 220, 255]),
  { name: 'Shapes', opened: true, children: [
    box('Blue disc', 30, 50, 90, 90, disc([28, 95, 196, 255])),
    box('Stripes', 30, 50, 90, 90, (x, y) => (y % 12 < 6 ? [255, 255, 255, 255] : [0, 0, 0, 0]), { clipping: true, opacity: 0.6 }),
    box('Masked square', 140, 50, 90, 90, [232, 133, 12, 255], { mask: { left: 140, top: 50, right: 230, bottom: 140, defaultColor: 0, imageData: fill(90, 90, (x) => { const v = Math.round((x / 90) * 255); return [v, v, v, 255]; }) } }),
  ] },
  box('Shade', 0, 120, W, 40, [120, 180, 160, 255], { blendMode: 'multiply' }),
  box('Old price', 220, 20, 80, 30, [212, 33, 58, 255], { hidden: true }),
];
// The flattened copy is what Photoshop would show: drawn by hand here so the test does not trust the viewer.
const over = (px, c, a) => px.map((v, i) => (i < 3 ? v * (1 - a) + c[i] * a : 255));
const flat = fill(W, H, (x, y) => {
  let p = [240, 236, 220, 255];
  if (Math.hypot(x - 75, y - 95) < 45) { let c = [28, 95, 196]; if ((y - 50) % 12 < 6) c = over([...c, 255], [255, 255, 255], 0.6); p = over(p, c, 1); }
  if (x >= 140 && x < 230 && y >= 50 && y < 140) p = over(p, [232, 133, 12], Math.round(((x - 140) / 90) * 255) / 255);
  if (y >= 120 && y < 160) p = [120, 180, 160].map((c, i) => (p[i] * c) / 255).concat(255);
  return p;
});
writeFileSync(new URL('./layers.psd', import.meta.url), writePsdUint8Array({ width: W, height: H, imageData: flat, children }, { noBackground: true }));
