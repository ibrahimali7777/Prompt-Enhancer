// Draws the app icons with the app's own liquid: node web/test/icons.mjs
import { createRequire } from 'node:module';
import path from 'node:path';
import { serve } from './serve.mjs';
const { chromium } = createRequire(import.meta.url)('playwright');
const folder = path.resolve(import.meta.dirname, '../app');
const { url, close } = await serve(folder);
const browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader'] });
for (const size of [180, 192, 512]) {
  const page = await browser.newPage({ viewport: { width: 256, height: 256 }, deviceScaleFactor: size / 256 });
  await page.goto(`${url}enhancer.txt`);
  await page.evaluate(async (base) => {
    document.body.innerHTML = '<canvas style="position:fixed;inset:0;width:100%;height:100%"></canvas><div data-glass="drop" style="position:fixed;left:62px;top:62px;width:132px;height:132px;border-radius:50%"></div>';
    const { createLiquid } = await import(`${base}liquid.js`);
    const { THEMES } = await import(`${base}themes.js`);
    const l = createLiquid(document.querySelector('canvas'));
    l.setCalm(true);
    l.setTheme(THEMES.lagoon);
  }, url);
  await page.waitForTimeout(500);
  await page.screenshot({ path: path.join(folder, 'icons', `${size}.png`) });
}
await browser.close();
close();
