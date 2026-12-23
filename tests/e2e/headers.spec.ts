import { expect, test } from '@playwright/test';
import { headersFor } from '../../server/headers.mjs';

test('every kind of page is served with its exact headers', async ({ request }) => {
  const html = await (await request.get('/')).text();
  const asset = html.match(/\/assets\/[^"]+\.js/)![0];
  for (const path of ['/', '/frame.html', asset, '/samples/walk.gpx']) {
    const r = await request.get(path);
    expect(r.status(), path).toBe(200);
    for (const [k, v] of Object.entries(headersFor(path, new URL(r.url()).host))) {
      const got = r.headers()[k.toLowerCase()];
      // The public site lists each of its addresses; a local one lists only its own.
      if (k === 'Connection-Allowlist' && r.url().startsWith('https:')) expect(got, path).toContain(v.slice(1, -1));
      else expect(got, `${path} ${k}`).toBe(v);
    }
  }
});

test('the server only hands out files', async ({ request }) => {
  test.skip(!process.env.BASE_URL?.includes('8088'), 'only the real container');
  expect((await request.post('/', { data: 'x' })).status()).toBe(405);
  expect((await request.get('/nope')).status()).toBe(404);
  expect((await request.get('/.env')).status()).toBe(404);
  expect((await request.get('/')).headers().server).toBe('nginx');
});

test('no other spelling of the frame address serves it without its walls', async ({ request, baseURL }) => {
  for (const path of ['/frame.html?x', '//frame.html', '/./frame.html', '/frame%2Ehtml', '/%66rame.html', '/assets/../frame.html', '/assets/%2e%2e/frame.html', '/FRAME.html', '/frame', '/frame.html/']) {
    const r = await request.get(baseURL!.replace(/\/$/, '') + path);
    if (r.status() !== 200 || !(await r.text()).includes('/assets/frame-')) continue;
    expect(r.headers()['content-security-policy'], path).toContain('sandbox allow-scripts');
  }
});
