// Draws the pictures in docs/: the Windows island over the Dusk wallpaper, and the wallpaper
// itself. NODE_PATH=$(npm root -g) node web/test/pictures.mjs
import fs from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { serve } from './serve.mjs';
const { chromium } = createRequire(import.meta.url)('playwright');
const root = path.resolve(import.meta.dirname, '../..');
const docs = path.join(root, 'docs');
await fs.mkdir(docs, { recursive: true });
const [app, isle] = await Promise.all([serve(path.join(root, 'web/app')), serve(path.join(root, 'windows/ui-src'))]);
const browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader'] });

async function wallpaper(width, height, scale, options) {
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: scale });
  await page.goto(`${app.url}enhancer.txt`);
  await page.evaluate(async (base) => {
    document.body.innerHTML = '<canvas style="position:fixed;inset:0;width:100%;height:100%"></canvas>';
    const { createLiquid } = await import(`${base}liquid.js`);
    const { THEMES } = await import(`${base}themes.js`);
    const liquid = createLiquid(document.querySelector('canvas'));
    liquid.setCalm(true);
    liquid.setTheme(THEMES.dusk);
  }, app.url);
  await page.waitForTimeout(600);
  const picture = await page.screenshot(options);
  await page.close();
  return picture;
}

// Runs in the island's page: plays the program, with the wallpaper as the desktop behind it.
function program(picture) {
  const hear = {};
  const answers = {
    state: { note: '', paused: false, keepClear: true, moveAside: false, autoHide: false, startup: true, power: 'high', pace: 'normal', hasKey: true, wake: true, aloud: true, style: 'auto', target: 'chatgpt' },
    search: ['Send the final design to the team', 'Meeting is at 5 pm tomorrow', 'hello@example.com'].map((preview, i) => ({ id: i + 1, preview, pinned: false })),
    folders: ['Desktop', 'Documents'], usage: [], chatReady: true, checkLimits: '', dewWake: '',
  };
  const glass = async () => {
    const image = new Image();
    image.src = picture;
    await image.decode();
    const pen = Object.assign(document.createElement('canvas'), { width: image.width, height: image.height }).getContext('2d');
    pen.drawImage(image, 0, 0);
    const { data } = pen.getImageData(0, 0, image.width, image.height);
    const out = new Uint8Array(8 + data.length);
    new Uint32Array(out.buffer, 0, 2).set([image.width, image.height]);
    for (let i = 0; i < data.length; i += 4) out.set([data[i + 2], data[i + 1], data[i], 0], 8 + i);
    return out;
  };
  window.island = new Proxy({}, { get: (_, name) => name.startsWith('on') ? (fn) => { hear[name] = fn; } : async () => name === 'glass' ? glass() : answers[name] });
  window.tell = (name, ...args) => hear[name](...args);
}

async function island(name, width, height, play) {
  const behind = `data:image/png;base64,${(await wallpaper(width, height, 2, {})).toString('base64')}`;
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 2, bypassCSP: true });
  await page.addInitScript(program, behind);
  await page.goto(`${isle.url}index.html`);
  await page.evaluate((b) => { document.documentElement.style.background = `url(${b}) 0 0 / 100% 100%`; }, behind);
  await page.waitForFunction(() => document.querySelector('#island.lens'));
  await play(page, (...a) => page.evaluate((x) => window.tell(...x), a));
  await page.waitForTimeout(1200);
  await page.screenshot({ path: path.join(docs, `${name}.jpg`), quality: 88 });
  await page.close();
}

const prompt = 'Create a 3-day gym plan for a beginner, with dumbbells and no machines.\n\nGive each day as a short table with exercise, sets and repeats. Add one line on how to get stronger each week.';
await Promise.all([
  wallpaper(1920, 1080, 2, { path: path.join(docs, 'wallpaper.jpg'), quality: 92 }),
  island('banner', 820, 320, async (page, tell) => {
    await tell('onDewdrop', { step: 'ask', prompt, heard: '', place: 'ChatGPT', listening: true });
    for (const v of [0.4, 0.8, 0.5]) await tell('onVoice', v);
  }),
  island('listening', 520, 260, async (page, tell) => { await tell('onDewdrop', { step: 'listening' }); await tell('onVoice', 0.8); }),
  island('home', 520, 260, async (page, tell) => { await tell('onToggle'); await page.locator('nav [data-tab]').first().click(); await page.mouse.move(1, 1); }),
]);
await browser.close();
app.close();
isle.close();
