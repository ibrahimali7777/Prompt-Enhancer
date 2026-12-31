// Uses the real app in a browser with a made-up microphone and a made-up Gemini.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { createRequire } from 'node:module';
import { serve } from './serve.mjs';
const { chromium } = createRequire(import.meta.url)('playwright');

let site, browser;
before(async () => {
  site = await serve(path.resolve(import.meta.dirname, '../app'));
  browser = await chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--use-gl=swiftshader', '--enable-unsafe-swiftshader'] });
});
after(async () => { await browser.close(); site.close(); });

const PROMPT = 'Write a gym plan for three days a week without machines.';
async function start(saved = { met: true, key: 'AIza-test' }, { glass = false, moving = false } = {}) {
  const context = await browser.newContext({ viewport: { width: 393, height: 760 }, hasTouch: true, isMobile: true, reducedMotion: moving ? 'no-preference' : 'reduce', serviceWorkers: 'block' });
  const page = await context.newPage();
  page.setDefaultTimeout(6000);
  const t = { page, asked: [], opened: [], errors: [], next: { heard: '', target: 'here', action: 'prompt', prompt: PROMPT }, status: 200 };
  page.on('pageerror', (e) => t.errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/status of (4|5)/.test(m.text())) t.errors.push(m.text()); });
  await context.route((url) => url.origin !== new URL(site.url).origin, (route) => {
    const r = route.request();
    if (r.url().includes('generativelanguage')) {
      if (r.method() === 'OPTIONS') return route.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' } });
      if (r.method() === 'POST') t.asked.push({ body: r.postDataJSON(), key: r.headers()['x-goog-api-key'] });
      const json = t.status === 200 ? { candidates: [{ content: { parts: [{ text: JSON.stringify(t.next) }] } }] } : { error: { status: t.status === 400 ? 'API_KEY_INVALID' : 'RESOURCE_EXHAUSTED' } };
      return route.fulfill({ status: t.status, headers: { 'access-control-allow-origin': '*' }, json });
    }
    t.opened.push(r.url());
    return route.fulfill({ status: 200, contentType: 'text/html', body: 'other site' });
  });
  await page.addInitScript(([values, noGlass]) => {
    if (!sessionStorage.seeded) { sessionStorage.seeded = '1'; for (const [k, v] of Object.entries(values)) localStorage.setItem(`dewdrop.${k}`, JSON.stringify(v)); }
    if (noGlass) HTMLCanvasElement.prototype.getContext = () => null;
  }, [saved, !glass]);
  await page.goto(site.url);
  t.state = (s) => page.waitForSelector(`#app[data-state=${s}]`);
  t.says = (words) => page.waitForFunction((w) => document.getElementById('say').textContent === w, words);
  t.done = async () => { assert.deepEqual(t.errors, []); await context.close(); };
  return t;
}

test('first start: theme, a wrong key, then the right one', { concurrency: true }, async () => {
  const t = await start({});
  await t.page.tap('#next');
  await t.page.tap('#step-2 [data-theme=sakura]');
  await t.page.tap('#next');
  t.status = 400;
  await t.page.fill('#welcome .key', 'wrong');
  await t.page.tap('#next');
  await t.says('Google does not accept this key. Check it in Settings.');
  t.status = 200;
  await t.page.fill('#welcome .key', ' AIza-right ');
  await t.page.tap('#next');
  await t.page.waitForSelector('#home', { state: 'visible' });
  assert.deepEqual(await t.page.evaluate(() => [localStorage['dewdrop.key'], localStorage['dewdrop.theme']]), ['"AIza-right"', '"sakura"']);
  await t.done();
});

test('typing: nothing opens until the drop is pressed on the finished prompt', { concurrency: true }, async () => {
  const t = await start();
  await t.page.tap('#targets [data-target=claude]');
  await t.page.fill('#text', 'gym plan 3 days');
  await t.page.tap('#drop');
  await t.state('ready');
  assert.equal(await t.page.textContent('#prompt'), PROMPT);
  assert.equal(t.asked[0].key, 'AIza-test');
  assert.deepEqual(t.opened, []);
  // Change it with words, by hand, then open it.
  t.next.prompt = 'Shorter.';
  await t.page.fill('#text', 'shorter');
  await t.page.press('#text', 'Enter');
  await t.page.waitForFunction(() => document.getElementById('prompt').textContent === 'Shorter.');
  assert.ok(JSON.stringify(t.asked[1].body).includes(PROMPT));
  await t.page.fill('#prompt', 'Mine & better.');
  assert.deepEqual(t.opened, []);
  const popup = t.page.waitForEvent('popup');
  await t.page.tap('#drop');
  await popup;
  await t.page.waitForTimeout(200);
  assert.deepEqual(t.opened, ['https://claude.ai/new?q=Mine%20%26%20better.']);
  await t.done();
});

test('speaking: the recording is sent, a named AI is chosen, and yes sends it', { concurrency: true }, async () => {
  const t = await start();
  t.next = { heard: 'tell perplexity gym plan', target: 'perplexity', action: 'prompt', prompt: PROMPT };
  await t.page.tap('#drop');
  await t.state('listening');
  await t.page.waitForTimeout(1600);
  await t.page.tap('#drop');
  await t.state('ready');
  const sound = Buffer.from(t.asked[0].body.contents[0].parts[1].inlineData.data, 'base64');
  assert.equal(sound.toString('latin1', 0, 4), 'RIFF');
  assert.ok(sound.length > 25_000, `${sound.length} bytes`);
  assert.equal(await t.page.textContent('#heard'), '“tell perplexity gym plan”');
  assert.equal(await t.page.getAttribute('#targets [data-target=perplexity]', 'aria-checked'), 'true');
  t.next = { heard: 'yes', target: 'here', action: 'send', prompt: '' };
  await t.page.tap('#mic');
  await t.state('listening');
  await t.page.waitForTimeout(1300);
  assert.deepEqual(t.opened, []);
  await t.page.tap('#drop');
  await t.page.waitForURL('https://www.perplexity.ai/**');
  assert.ok(t.opened[0].startsWith('https://www.perplexity.ai/search?q=Write%20a%20gym'));
  await t.done();
});

test('cancelling, errors, recent prompts and strange text', { concurrency: true }, async () => {
  const t = await start();
  await t.page.tap('#drop');
  await t.state('listening');
  await t.page.tap('#right');
  await t.state('idle');
  assert.equal(t.asked.length, 0);
  t.status = 429;
  await t.page.fill('#text', 'x');
  await t.page.tap('#drop');
  await t.says('Your free Gemini limit is used up for now. Wait a minute and try again.');
  assert.equal(await t.page.inputValue('#text'), 'x', 'the wish is not lost');
  t.status = 200;
  t.next.prompt = '<img src=x onerror=alert(1)>';
  await t.page.tap('#drop');
  await t.state('ready');
  assert.equal(await t.page.locator('#card img').count(), 0);
  await t.page.tap('#left');
  await t.state('idle');
  await t.page.tap('#right');
  await t.page.tap('#recent button');
  await t.state('ready');
  assert.equal(await t.page.textContent('#prompt'), t.next.prompt);
  await t.done();
});

test('the liquid runs, and keeps its shapes where the buttons are', { concurrency: true }, async () => {
  const t = await start({ met: true }, { glass: true });
  assert.equal(await t.page.evaluate(() => document.documentElement.classList.contains('plain')), false);
  await t.page.tap('#open-settings');
  await t.page.waitForSelector('#sheet', { state: 'visible' });
  await t.page.keyboard.press('Escape');
  await t.page.waitForSelector('#sheet', { state: 'hidden' });
  assert.equal(await t.page.evaluate(() => window.dewdropBack()), false);
  await t.done();
});

test('every theme can be read, and the movements never draw a frame twice', { concurrency: true }, async () => {
  const { THEMES } = await import('../app/themes.js');
  const light = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.04 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)).reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i], 0);
  const contrast = (a, b) => (Math.max(light(a), light(b)) + 0.05) / (Math.min(light(a), light(b)) + 0.05);
  for (const t of Object.values(THEMES)) assert.ok(contrast(t.accent, t.on ?? '#ffffff') >= 2.9, `${t.name}: ${contrast(t.accent, t.on ?? '#ffffff')}`);

  const t = await start({ met: true, key: 'AIza-test' }, { glass: true, moving: true });
  await t.page.tap('#open-settings');
  await t.page.tap('#sheet [data-theme=aurora]');
  assert.equal(await t.page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--ink')), '#ffffff');
  await t.page.tap('#close');
  await t.page.waitForSelector('#sheet', { state: 'hidden' });
  await t.page.touchscreen.tap(200, 150); // a ring on the water
  await t.page.fill('#text', 'gym plan'); // its words fly into the drop, and make a ring there
  await t.page.press('#text', 'Enter');
  await t.state('ready');
  await t.page.waitForTimeout(900);
  const times = await t.page.evaluate(() => new Promise((done) => { // two loops would both run at the same time
    const real = window.requestAnimationFrame;
    const all = [];
    window.requestAnimationFrame = (f) => real((now) => { all.push(now); f(now); });
    setTimeout(() => { window.requestAnimationFrame = real; done(all); }, 700);
  }));
  assert.ok(times.length > 1);
  assert.equal(new Set(times).size, times.length);
  await t.done();
});
