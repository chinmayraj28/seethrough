import { expect, test } from '@playwright/test';
import { headersFor } from '../../server/headers.mjs';

test('every kind of page is served with its exact headers', async ({ request }) => {
  const html = await (await request.get('/')).text();
  const asset = html.match(/\/assets\/[^"]+\.js/)![0];
  for (const path of ['/', '/frame.html', asset, '/samples/walk.gpx']) {
    const r = await request.get(path);
    expect(r.status(), path).toBe(200);
    for (const [k, v] of Object.entries(headersFor(path, new URL(r.url()).host))) expect(r.headers()[k.toLowerCase()], `${path} ${k}`).toBe(v);
  }
});

test('the server only hands out files', async ({ request }) => {
  test.skip(!process.env.BASE_URL?.includes('8088'), 'only the real container');
  expect((await request.post('/', { data: 'x' })).status()).toBe(405);
  expect((await request.get('/nope')).status()).toBe(404);
  expect((await request.get('/.env')).status()).toBe(404);
  expect((await request.get('/')).headers().server).toBe('nginx');
});
