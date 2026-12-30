// The website with the downloads.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { createRequire } from 'node:module';
import { serve } from './serve.mjs';
const { chromium } = createRequire(import.meta.url)('playwright');
const SHOTS = process.env.SHOTS;

test('the website fits, names the right download and changes its theme', async () => {
  const site = await serve(path.resolve(import.meta.dirname, '..'));
  const browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader'] });
  const errors = [];
  for (const [name, width, height, agent, words] of [['windows', 1280, 760, 'Windows NT 10.0', 'Run anyway'], ['iphone', 390, 700, 'iPhone', 'Home Screen'], ['small', 320, 480, 'Android 14', 'Android asks once']]) {
    const page = await browser.newPage({ viewport: { width, height }, userAgent: agent });
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    await page.goto(site.url);
    assert.match(await page.locator('#how').textContent(), new RegExp(words));
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, name);
    assert.equal(await page.evaluate(() => document.documentElement.classList.contains('plain')), name === 'small');
    if (SHOTS) { await page.waitForTimeout(2500); await page.screenshot({ path: `${SHOTS}/site-${name}.png` }); }
    const before = await page.evaluate(() => document.documentElement.style.getPropertyValue('--accent'));
    await page.locator('#drop').click();
    assert.notEqual(await page.evaluate(() => document.documentElement.style.getPropertyValue('--accent')), before);
    await page.close();
  }
  assert.deepEqual(errors, []);
  await browser.close();
  site.close();
});
