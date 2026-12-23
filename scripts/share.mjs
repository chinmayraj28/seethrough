// Draws the picture shown when someone shares a link to the site, and the app
// icons. node scripts/share.mjs
import { chromium } from '@playwright/test';
import { readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'vite';
import { browser } from './browser.mjs';

const server = await createServer({ server: { port: 5181 }, logLevel: 'error' });
await server.listen();
const base = server.resolvedUrls.local[0];
const b = await chromium.launch({ ...browser(), args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader'] });

// ---- the link picture: the page's own objects, placed so none is cut off
const p = await b.newPage({ viewport: { width: 1200, height: 630 } });
await p.goto(`${base}robots.txt`);
await p.setContent(`<style>
  body { width: 1200px; height: 630px; overflow: hidden; position: relative; }
  h1 { position: absolute; left: 56px; top: 44px; margin: 0; font-size: 112px; line-height: .95; letter-spacing: -.04em; }
  canvas { position: absolute; inset: 0; width: 1200px; height: 630px; mix-blend-mode: multiply; }
  p { position: absolute; left: 60px; right: 60px; bottom: 36px; margin: 0; display: flex; justify-content: space-between; font-size: 27px; }
</style><h1>See what’s<br>inside any file.</h1><canvas></canvas>
<p><b>Seethrough</b><span>by Chinmay Raj Nataraj</span></p>`);
await p.evaluate(async () => {
  await import('/src/styles/tokens.css');
  const { things } = await import('/src/shell/objects.ts');
  const { rotation, Xray } = await import('/src/shell/xray.ts');
  await Promise.all(['400 27px B612', '700 112px B612'].map((f) => document.fonts.load(f)));
  const x = new Xray(document.querySelector('canvas'));
  x.resize(1200, 630);
  const unit = 58;
  // Where the middle of each object goes, in pixels.
  const spots = [['parcel.zip', 200, 412], ['tape.mid', 481, 412], ['teapot.stl', 748, 422], ['photo.jpg', 1010, 400]];
  const list = spots.map(([file, px, py], i) => {
    const t = things.find((o) => o.file === file);
    x.add(t.parts());
    return { turn: rotation(...t.tilt), x: (px - 600) / unit, y: (315 - py) / unit, scale: 1, thing: i };
  });
  x.draw(list, unit, false, 1);
});
await p.screenshot({ path: 'public/og.jpg', type: 'jpeg', quality: 90 });

// ---- icons: phones round the corners themselves, so those two are full squares
const svg = readFileSync('public/icon.svg', 'utf8');
const square = svg.replace(' rx="12"', '');
const roomy = square.replace('viewBox="0 0 64 64"', 'viewBox="-8 -8 80 80"').replace('<rect width="64" height="64"', '<rect x="-8" y="-8" width="80" height="80"');
for (const [name, size, art] of [['icon-192', 192, svg], ['icon-512', 512, svg], ['icon-maskable', 512, roomy], ['apple-touch-icon', 180, square]]) {
  const q = await b.newPage({ viewport: { width: size, height: size } });
  await q.setContent(`<style>body{margin:0}svg{display:block;width:100vw;height:100vh}</style>${art}`);
  await q.screenshot({ path: `public/${name}.png`, omitBackground: art === svg });
  await q.close();
}

// Some apps only ask for /favicon.ico, and without one show the icon of the parent domain.
const small = [];
for (const size of [16, 32, 48]) {
  const q = await b.newPage({ viewport: { width: size, height: size } });
  await q.setContent(`<style>body{margin:0}svg{display:block;width:100vw;height:100vh}</style>${svg}`);
  small.push({ size, png: await q.screenshot({ omitBackground: true }) });
  await q.close();
}
const head = Buffer.alloc(6 + 16 * small.length);
head.writeUInt16LE(1, 2);
head.writeUInt16LE(small.length, 4);
let at = head.length;
small.forEach(({ size, png }, i) => {
  const o = 6 + 16 * i;
  head[o] = head[o + 1] = size;
  head.writeUInt16LE(1, o + 4);
  head.writeUInt16LE(32, o + 6);
  head.writeUInt32LE(png.length, o + 8);
  head.writeUInt32LE(at, o + 12);
  at += png.length;
});
writeFileSync('public/favicon.ico', Buffer.concat([head, ...small.map((x) => x.png)]));
await b.close();
await server.close();
