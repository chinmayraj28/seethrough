// Opens one file in the real sealed frame, with the real headers, and saves a
// screenshot. Usage: node scripts/shot.mjs <file> [--view id] [--port 4180]
//   [--out shots/x.png] [--invert] [--wait ms] [--size 1280x800] [--as name.ext] [--eval "js"]
import { chromium } from '@playwright/test';
import { readFileSync, mkdirSync } from 'node:fs';
import { basename, dirname } from 'node:path';
import { browser } from './browser.mjs';

const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf(`--${k}`); return i < 0 ? d : args[i + 1]; };
const file = args[0];
const port = opt('port', '4180');
const [width, height] = opt('size', '1280x800').split('x').map(Number);
const name = opt('as', basename(file));
const out = opt('out', `shots/${name}.png`);
const b = await chromium.launch(browser());
const page = await b.newPage({ viewport: { width, height }, deviceScaleFactor: Number(opt('scale', 1)) });
const problems = [];
page.on('console', (m) => ['error', 'warning'].includes(m.type()) && problems.push(`${m.type()}: ${m.text().slice(0, 300)}`));
page.on('pageerror', (e) => problems.push(`pageerror: ${e.message.slice(0, 300)}`));
page.on('request', (r) => { if (!/^(blob|data):/.test(r.url()) && !r.url().startsWith(`http://localhost:${port}/`)) problems.push(`NETWORK: ${r.url()}`); });
await page.goto(`http://localhost:${port}/robots.txt`);
const t0 = Date.now();
await page.evaluate(async ({ b64, name, invert }) => {
  document.body.replaceChildren();
  document.body.style.margin = '0';
  const f = document.createElement('iframe');
  f.setAttribute('sandbox', 'allow-scripts');
  f.setAttribute('allow', 'fullscreen');
  f.src = '/frame.html';
  f.style.cssText = 'border:0;width:100vw;height:100vh;display:block';
  const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
  window.msgs = [];
  await new Promise((done, fail) => {
    setTimeout(() => fail(new Error('timed out waiting for the frame')), 40000);
    addEventListener('message', (e) => {
      if (e.source !== f.contentWindow || e.data !== 'seethrough-frame') return;
      const c = new MessageChannel();
      c.port1.onmessage = (ev) => {
        window.msgs.push(ev.data.t === 'child' ? `child:${ev.data.name}:${ev.data.file.size}` : ev.data.t);
        if (ev.data.t === 'ready') c.port1.postMessage({ t: 'open', file: new File([bytes], name), name, invert });
        if (ev.data.t === 'shown') done();
      };
      f.contentWindow.postMessage('seethrough', '*', [c.port2]);
    });
    document.body.append(f);
  });
}, { b64: readFileSync(file).toString('base64'), name, invert: args.includes('--invert') });
const frame = page.frames().find((x) => x.url().includes('/frame.html'));
const view = opt('view');
if (view) await frame.click(`[data-id="${view}"]`);
await page.waitForTimeout(+opt('wait', '500'));
const js = opt('eval');
if (js) { console.log('eval:', JSON.stringify(await frame.evaluate(js))); await page.waitForTimeout(400); }
mkdirSync(dirname(out), { recursive: true });
await page.screenshot({ path: out });
console.log(JSON.stringify({
  out, ms: Date.now() - t0,
  tabs: await frame.$$eval('.tabs button', (x) => x.map((y) => y.textContent)),
  failed: await frame.$$eval('[data-failed]', (x) => x.map((y) => y.textContent)),
  findings: await frame.$$eval('.panel li', (x) => x.map((y) => `${y.className}: ${y.textContent}`)),
  facts: await frame.$$eval('.panel dl > div', (x) => x.map((y) => `${y.children[0].textContent}: ${y.children[1].textContent}`)),
  text: (await frame.$eval('.stage', (x) => x.innerText)).slice(0, 400),
  drawn: await frame.$$eval('.stage :is(canvas, img, video, audio, iframe, svg)', (x) => x.length),
  messages: await page.evaluate(() => window.msgs),
  problems,
}, null, 1));
await b.close();
