// Screenshots the home page. node scripts/page.mjs out.png [--size 1440x900] [--invert] [--full] [--eval js] [--wait ms] [--port 4180] [--gl]
import { chromium } from '@playwright/test';
import { browser } from './browser.mjs';
const a = process.argv.slice(2);
const opt = (k, d) => { const i = a.indexOf(`--${k}`); return i < 0 ? d : a[i + 1]; };
const [width, height] = opt('size', '1440x900').split('x').map(Number);
const b = await chromium.launch({ ...browser(), args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader'] });
const p = await b.newPage({ viewport: { width, height }, colorScheme: a.includes('--invert') ? 'dark' : 'light', hasTouch: width < 600, isMobile: width < 600 });
const log = [];
p.on('console', (m) => log.push(`${m.type()}: ${m.text()}`));
p.on('pageerror', (e) => log.push(`error: ${e.message}`));
await p.goto(`http://localhost:${opt('port', '4180')}/`);
await p.waitForTimeout(Number(opt('wait', 900)));
if (opt('eval')) console.log(await p.evaluate(opt('eval')));
if (opt('eval')) await p.waitForTimeout(Number(opt('after', 700)));
await p.screenshot({ path: a[0], fullPage: a.includes('--full') });
console.log(log.join('\n') || 'no console output');
await b.close();
