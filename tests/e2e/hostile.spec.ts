// Files built to get past the walls. Each one worked before it was fixed.
import { expect, test, type Page } from '@playwright/test';

const dir = 'tests/fixtures/hostile/';
const frame = (p: Page) => p.frameLocator('.frames iframe:not([hidden])');
const shown = (p: Page) => expect(p.locator('.frames iframe.ready')).toHaveCount(1);

for (const f of ['mutation.html', 'mutation.eml', 'sheet.mhtml', 'cidsheet.eml'])
  test(`${f} has nothing live in it once it is shown`, async ({ page }) => {
    await page.goto('/');
    await page.setInputFiles('#pick', dir + f);
    await shown(page);
    await expect.poll(() => page.frames().filter((x) => x.url() === 'about:srcdoc').length).toBeGreaterThan(0);
    for (const x of page.frames().filter((y) => y.url() === 'about:srcdoc'))
      expect(await x.evaluate(() => document.querySelectorAll('link, script, iframe, object, embed, base, meta, template').length)).toBe(0);
  });

// Chrome skims the raw text for links before it builds the page, and connects early.
// So the text itself is checked: the browser these tests use never connects early,
// and Chrome's allowlist header would hide the leak.
for (const f of ['lookahead.html', 'lookahead-2.html', 'lookahead.eml', 'lookahead.mhtml', 'lookahead.xhtml', 'mutation.html', 'ignored-tag.html'])
  test(`${f} has no tag in its text that a browser could act on early`, async ({ page }) => {
    await page.goto('/');
    await page.setInputFiles('#pick', dir + f);
    await shown(page);
    const text = await frame(page).locator('iframe[srcdoc]').first().getAttribute('srcdoc');
    expect(text!.length).toBeGreaterThan(20);
    expect(text).not.toMatch(/<\/?(?:script|iframe|frame|object|embed|base|meta|link|template)\b/i);
  });

for (const f of ['no-doctype.html', 'ignored-tag.html', 'mutation.html', 'mutation.eml', 'sheet.mhtml', 'cidsheet.eml', 'lookahead.html', 'lookahead-2.html', 'lookahead.eml', 'lookahead.mhtml', 'lookahead.xhtml'])
  test(`${f} is shown exactly as it was checked`, async ({ page }) => {
    await page.goto('/');
    await page.setInputFiles('#pick', dir + f);
    await shown(page);
    await expect(frame(page).frameLocator('iframe[srcdoc]').locator('body')).toBeAttached();
    const checked = await frame(page).locator('iframe[srcdoc]').first().evaluate((e) => new DOMParser().parseFromString((e as HTMLIFrameElement).srcdoc, 'text/html').documentElement.outerHTML);
    const inner = page.frames().find((x) => x.url() === 'about:srcdoc')!;
    expect(await inner.evaluate(() => document.documentElement.outerHTML)).toBe(checked);
  });

test('making a tag harmless does not let out a link that was inside it', async ({ page }) => {
  await page.goto('/');
  await page.setInputFiles('#pick', dir + 'ignored-tag.html');
  await shown(page);
  const inner = page.frames().find((x) => x.url() === 'about:srcdoc')!;
  await expect(frame(page).frameLocator('iframe').getByText('hello')).toBeVisible();
  expect(await inner.evaluate(() => [...document.querySelectorAll('[href]')].map((e) => e.getAttribute('href')))).toEqual([]);
});

test('the page hidden inside a page is reported', async ({ page }) => {
  await page.goto('/');
  await page.setInputFiles('#pick', dir + 'mutation.html');
  await expect(frame(page).locator('#panel')).toContainText('built to slip past a cleaner');
});

test('a Word file cannot hide its warnings or write its own', async ({ page }) => {
  await page.goto('/');
  await page.setInputFiles('#pick', dir + 'css.docx');
  await shown(page);
  await expect(frame(page).locator('section.docx')).toHaveCount(1);
  await expect(frame(page).locator('#panel li.danger').first()).toBeVisible();
  await expect(frame(page).locator('.count')).toBeVisible();
});

test('a file cannot borrow the look of the app', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 740 });
  await page.goto('/');
  await page.setInputFiles('#pick', { name: 'a.md', mimeType: '', buffer: Buffer.from('# Hi\n\n<div class="panel" id="panel">No problems found</div>\n') });
  await shown(page);
  await expect(frame(page).locator('.stage .panel')).toHaveCount(0);
});

test('a middle click on a link opens nothing', async ({ page, context }) => {
  await page.goto('/');
  await page.setInputFiles('#pick', { name: 'a.md', mimeType: '', buffer: Buffer.from('[link](https://example.com/)') });
  await frame(page).getByText('link', { exact: true }).click({ button: 'middle' });
  await page.waitForTimeout(500);
  expect(context.pages()).toHaveLength(1);
});

test('one press of Close is enough, however far a file has moved', async ({ page }) => {
  await page.goto('/');
  await page.setInputFiles('#pick', { name: 'a.html', mimeType: '', buffer: Buffer.from('<a href="#a">one</a> <a href="#b">two</a> <a href="#c">three</a><p id=a>a<p id=b>b<p id=c>c') });
  await shown(page);
  const inner = frame(page).frameLocator('iframe');
  for (const t of ['one', 'two', 'three']) await inner.getByText(t).click();
  await page.getByRole('button', { name: 'Close' }).click();
  await expect(page.locator('#view')).toBeHidden();
  await expect(page.locator('iframe')).toHaveCount(0);
  await page.waitForTimeout(700);
  // And the site still works afterwards.
  await page.setInputFiles('#pick', { name: 'b.txt', mimeType: '', buffer: Buffer.from('still here') });
  await expect(frame(page).locator('.stage')).toContainText('still here');
});

test('pressing Close or Escape twice does not leave the site', async ({ page }) => {
  await page.goto('/robots.txt');
  await page.goto('/');
  const home = page.url();
  for (const twice of [() => page.getByRole('button', { name: 'Close' }).dblclick(), async () => { await page.keyboard.press('Escape'); await page.keyboard.press('Escape'); }]) {
    await page.setInputFiles('#pick', { name: 'a.txt', mimeType: '', buffer: Buffer.from('x') });
    await shown(page);
    await twice();
    await page.waitForTimeout(700);
    expect(page.url()).toBe(home);
    await expect(page.locator('#view')).toBeHidden();
  }
});

test('a long name leaves Close on the screen', async ({ page }) => {
  for (const width of [1200, 375]) {
    await page.setViewportSize({ width, height: 740 });
    await page.goto('/');
    await page.setInputFiles('#pick', { name: `${'long'.repeat(50)}.txt`, mimeType: '', buffer: Buffer.from('x') });
    const box = (await page.getByRole('button', { name: 'Close' }).boundingBox())!;
    expect(box.x + box.width).toBeLessThanOrEqual(width);
  }
});

test('a frame that floods the window instead of its port is stopped', async ({ page }) => {
  await page.goto('/');
  await page.setInputFiles('#pick', { name: 'a.txt', mimeType: '', buffer: Buffer.from('x') });
  await shown(page);
  const inside = page.frames().find((f) => f.url().endsWith('/frame.html'))!;
  await inside.evaluate(() => { const big = 'x'.repeat(5e6); setInterval(() => { for (let i = 0; i < 20; i++) parent.postMessage(big, '*'); }, 1); }).catch(() => {});
  await expect(page.locator('.sweep')).toContainText('it was stopped', { timeout: 8000 });
  await page.getByRole('button', { name: 'Close' }).click();
  await expect(page.locator('#view')).toBeHidden();
});

test('a frame that floods the page is stopped', async ({ page }) => {
  await page.addInitScript(() => addEventListener('message', (e) => { if (e.ports[0]) (window as unknown as { p: MessagePort }).p = e.ports[0]; }, true));
  await page.goto('/');
  await page.setInputFiles('#pick', { name: 'a.txt', mimeType: '', buffer: Buffer.from('x') });
  await shown(page);
  const inside = page.frames().find((f) => f.url().endsWith('/frame.html'))!;
  await inside.evaluate(() => { const big = 'x'.repeat(5e6); setInterval(() => { for (let i = 0; i < 20; i++) (window as unknown as { p: MessagePort }).p.postMessage({ t: 'shown', format: big }); }, 1); }).catch(() => {});
  await expect(page.locator('.sweep')).toContainText('it was stopped', { timeout: 8000 });
  await page.getByRole('button', { name: 'Close' }).click();
  await expect(page.locator('#view')).toBeHidden();
});
