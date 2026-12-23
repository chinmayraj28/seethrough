import { expect, test, type Page } from '@playwright/test';

const frame = (p: Page) => p.frameLocator('.frames iframe:not([hidden])');
const put = (p: Page, name: string, body: string | Buffer) => p.setInputFiles('#pick', { name, mimeType: '', buffer: Buffer.from(body) });

const home = new URL(process.env.BASE_URL ?? 'http://localhost').hostname;
const away = (url: string) => { const u = new URL(url); return /^(https?|wss?):$/.test(u.protocol) && u.hostname !== home; };

/** Records anything that leaves for another host, and any console error. */
function watch(p: Page) {
  const out: string[] = [];
  p.on('request', (r) => { if (away(r.url())) out.push(r.url()); });
  p.on('pageerror', (e) => out.push(`error: ${e.message}`));
  p.on('console', (m) => { if (m.type() === 'error') out.push(`console: ${m.text()}`); });
  return out;
}

test('the sealed frame cannot break out', async ({ page }) => {
  const sent: string[] = [];
  page.on('requestfinished', (r) => { if (away(r.url())) sent.push(r.url()); });
  await page.goto('/');
  await page.click('#attack');
  await expect(page.locator('#attack')).toHaveText('Attack it again', { timeout: 20_000 });
  await expect(page.locator('#attacks .held')).toHaveCount(11);
  await expect(page.locator('#attacks .broke')).toHaveCount(0);
  await expect(page.locator('iframe')).toHaveCount(0);
  expect(sent).toEqual([]);
  expect(page.url()).toBe(new URL('/', page.url()).href);
});

test('the break-in test notices when a wall is missing', async ({ page }) => {
  // Same attacks, but with the policy removed and the frame given its origin.
  await page.route('**/*', async (r) => {
    if (away(r.request().url())) return r.fulfill({ status: 200, body: 'ok' });
    const res = await r.fetch();
    const headers = { ...res.headers() };
    delete headers['content-security-policy'];
    delete headers['connection-allowlist'];
    await r.fulfill({ response: res, headers });
  });
  await page.addInitScript(() => {
    const set = Element.prototype.setAttribute;
    Element.prototype.setAttribute = function (k, v) { set.call(this, k, k === 'sandbox' ? 'allow-scripts allow-same-origin allow-popups' : v); };
  });
  await page.goto('/');
  await page.click('#attack');
  await expect(page.locator('#attack')).toHaveText('Attack it again', { timeout: 25_000 });
  const through = await page.locator('#attacks .broke span').allTextContents();
  for (const t of ['Send your file to another website', 'Send it to this website', 'Read the page around it', 'Use saved site data', 'Read cookies', 'Run text as code', 'Add a script to itself', 'Open a new window']) expect(through).toContain(t);
});

test('opens a file, then Back closes it and destroys the frame', async ({ page }) => {
  const bad = watch(page);
  await page.goto('/');
  await put(page, 'hello.txt', 'hello there');
  await expect(frame(page).locator('.stage')).toContainText('hello there');
  await expect(page).toHaveTitle('hello.txt in Seethrough');
  await page.goBack();
  await expect(page.locator('#view')).toBeHidden();
  await expect(page.locator('iframe')).toHaveCount(0);
  expect(bad).toEqual([]);
});

test('opens boxes inside boxes and walks back out', async ({ page }) => {
  const bad = watch(page);
  await page.goto('/');
  await page.locator('.thing', { hasText: 'parcel.zip' }).dispatchEvent('click');
  for (const n of ['smaller-box.zip', 'even-smaller-box.zip', 'you-found-it.txt']) {
    await frame(page).getByRole('button', { name: n, exact: true }).click();
    await expect(page.locator('.trail [aria-current]')).toHaveText(n);
    await page.waitForTimeout(450);
  }
  await expect(frame(page).locator('.stage')).toContainText('Three boxes deep');
  await expect(page.locator('.frames iframe')).toHaveCount(4);
  await page.locator('.trail button', { hasText: 'smaller-box.zip' }).first().click();
  await expect(page.locator('.frames iframe')).toHaveCount(2);
  await page.keyboard.press('Escape');
  await expect(page.locator('.frames iframe')).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(page.locator('#view')).toBeHidden();
  expect(bad).toEqual([]);
});

test('several files can be paged through', async ({ page }) => {
  await page.goto('/');
  await page.setInputFiles('#pick', ['one', 'two', 'three'].map((n) => ({ name: `${n}.txt`, mimeType: '', buffer: Buffer.from(`body ${n}`) })));
  await expect(page.locator('.turns')).toContainText('1 of 3');
  await page.getByRole('button', { name: 'Next' }).click();
  await expect(frame(page).locator('.stage')).toContainText('body two');
  await page.getByRole('button', { name: 'Previous' }).click();
  await expect(frame(page).locator('.stage')).toContainText('body one');
  await expect(page.locator('.frames iframe')).toHaveCount(1);
});

test('drop and paste both open a file', async ({ page }) => {
  await page.goto('/');
  const fire = (type: string, target: string) => page.evaluate(([t, s]) => {
    const d = new DataTransfer();
    d.items.add(new File([`via ${t}`], `${t}.txt`));
    const e = t === 'paste' ? new ClipboardEvent('paste', { clipboardData: d, bubbles: true, cancelable: true }) : new DragEvent(t!, { dataTransfer: d, bubbles: true, cancelable: true });
    document.querySelector(s!)!.dispatchEvent(e);
  }, [type, target]);
  await fire('dragenter', '.hero');
  await expect(page.locator('#drop')).toBeVisible();
  await fire('drop', '.hero');
  await expect(page.locator('#drop')).toBeHidden();
  await expect(frame(page).locator('.stage')).toContainText('via drop');
  await page.goBack();
  await fire('paste', 'body');
  await expect(frame(page).locator('.stage')).toContainText('via paste');
});

test('a script named like a photo is called out', async ({ page }) => {
  await page.goto('/');
  await page.locator('.thing', { hasText: 'holiday.jpg' }).dispatchEvent('click');
  await expect(frame(page).locator('#panel')).toContainText('The name ends in .jpg, but the contents are');
});

test('hostile file names are shown safely', async ({ page }) => {
  await page.goto('/');
  await put(page, 'photo\u202egnp.<img src=x onerror=alert(1)>.exe', 'x');
  await expect(page.locator('.trail [aria-current]')).toContainText('<img src=x');
  await expect(page.locator('.trail img')).toHaveCount(0);
  await expect(page.locator('.trail [aria-current]')).not.toContainText('\u202e');
});

test('save a copy gives back the same bytes', async ({ page }) => {
  await page.goto('/');
  await put(page, 'page.html', '<script>alert(1)</script>');
  const [d] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Save a copy' }).click()]);
  expect(d.suggestedFilename()).toBe('page.html');
  const chunks: Buffer[] = [];
  for await (const c of await d.createReadStream()) chunks.push(c as Buffer);
  expect(Buffer.concat(chunks).toString()).toBe('<script>alert(1)</script>');
});

test('every sample on the belt can be reached by keyboard', async ({ page }) => {
  await page.goto('/');
  const n = await page.locator('.thing').count();
  expect(n).toBe(9);
  await page.locator('#pick').focus();
  const seen = new Set<string>();
  for (let i = 0; i < n; i++) { await page.keyboard.press('Tab'); seen.add(await page.evaluate(() => document.activeElement?.className.split(' ')[0] + ':' + document.activeElement?.textContent)); }
  expect([...seen].filter((s) => s.startsWith('thing:'))).toHaveLength(n);
});

test('finds a file type by name', async ({ page }) => {
  await page.goto('/');
  await page.fill('#find', '.docx');
  await expect(page.locator('#found')).toContainText('Yes.');
  await page.fill('#find', 'qqqq');
  await expect(page.locator('#found')).toContainText('shown as bytes');
});
