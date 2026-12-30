// The island's page in a normal browser, with a pretend program behind it.
// NODE_PATH=$(npm root -g) node --test windows/test/page.test.mjs
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname } from 'node:path';

const { chromium } = createRequire(import.meta.url)(`${process.env.NODE_PATH}/playwright`);
const UI = new URL('../ui-src/', import.meta.url);
const KIND = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2' };
const SHOTS = process.env.SHOTS; // a folder for pictures

let server, browser, page;
const problems = [];

// Runs in the page: remembers every call, and `tell` plays the program's news.
function pretend({ hasKey }) {
  const calls = [];
  const hear = {};
  const answers = {
    state: { note: '', paused: false, keepClear: true, moveAside: false, autoHide: false, startup: true, power: 'high', pace: 'normal', hasKey, wake: false, aloud: true, style: 'auto', target: 'chatgpt' },
    search: [{ id: 1, preview: 'A copied line', pinned: false }], folders: ['Desktop', 'Documents'], usage: [], chatReady: true, checkLimits: '', dewWake: '',
  };
  window.island = new Proxy({}, {
    get: (_, name) => {
      if (name.startsWith('on')) return (fn) => { hear[name] = fn; };
      return async (...args) => {
        calls.push([name, ...args]);
        if (name === 'dewKey') return args[0] === 'good' ? '' : 'Google does not accept this key.';
        if (name === 'glass') { // a colourful wallpaper: blue, green, red, unused
          const [w, h] = [500, 300];
          const data = new Uint8Array(8 + w * h * 4);
          new Uint32Array(data.buffer, 0, 2).set([w, h]);
          for (let i = 0; i < w * h; i++) {
            const [x, y] = [(i % w) / w, Math.floor(i / w) / h];
            data.set([200 - 90 * x, 120 + 60 * Math.sin(x * 7 + y * 4), 90 + 150 * x, 0], 8 + i * 4);
          }
          return data;
        }
        return answers[name];
      };
    },
  });
  window.pretend = { calls, tell: (name, ...args) => hear[name](...args) };
}

async function open(options = {}) {
  await page?.close();
  page = await browser.newPage({ viewport: { width: 500, height: 300 }, deviceScaleFactor: SHOTS ? 2 : 1 });
  page.on('pageerror', (e) => problems.push(e.message));
  page.on('console', (m) => { if (['error', 'warning'].includes(m.type())) problems.push(m.text()); });
  await page.addInitScript(pretend, { hasKey: true, ...options });
  await page.goto(`http://127.0.0.1:${server.address().port}/index.html`);
  await page.addStyleTag({ content: '' }).catch(() => {}); // the page allows no foreign styles
  await page.evaluate(() => { document.documentElement.style.background = 'linear-gradient(100deg, #6a78c8, #a08c90 55%, #dca06e)'; });
  await page.waitForFunction(() => document.querySelector('#island.lens'));
}
const tell = (...args) => page.evaluate((a) => window.pretend.tell(...a), args);
const step = (news) => tell('onDewdrop', news);
const calls = (name) => page.evaluate((n) => window.pretend.calls.filter((c) => c[0] === n).map((c) => c.slice(1)), name);
const state = () => page.locator('#island').getAttribute('data-state');
const shot = async (name) => { if (SHOTS) { await page.waitForTimeout(1000); await page.screenshot({ path: `${SHOTS}/${name}.png` }); } };
async function panel() {
  await tell('onToggle');
  await page.locator('nav [data-tab="dewdrop"]').click();
}

before(async () => {
  server = createServer(async (req, res) => {
    try {
      const file = req.url === '/' ? 'index.html' : req.url.slice(1);
      res.setHeader('content-type', KIND[extname(file)] ?? 'text/plain');
      res.end(await readFile(new URL(file, UI)));
    } catch { res.statusCode = 404; res.end(); }
  }).listen(0, '127.0.0.1');
  await new Promise((go) => server.once('listening', go));
  browser = await chromium.launch();
});
after(async () => {
  await browser.close();
  server.close();
});

test('speaking, the question, and yes', async () => {
  await open();
  await step({ step: 'listening' });
  assert.equal(await state(), 'listen');
  assert.deepEqual((await calls('dewZone')).at(-1), [236, 66]);
  await tell('onVoice', 0.4); await tell('onVoice', 0.8);
  await shot('listening');
  await page.locator('#dew-orb').click();
  assert.deepEqual((await calls('dewOrder')).at(-1), ['done']);
  await step({ step: 'thinking' });
  await shot('thinking');
  await step({ step: 'ask', prompt: 'Create a 3-day gym plan for a beginner.\n\n<b>No machines</b>, only dumbbells. Give each day as a short table with exercise, sets and repeats, and add one line on how to get stronger each week.', heard: 'bhai gym plan', place: 'ChatGPT', listening: true });
  assert.equal(await state(), 'ask');
  assert.match(await page.locator('#dew-say').textContent(), /Is this okay\?.*ChatGPT/);
  assert.match(await page.locator('#dew-prompt').textContent(), /<b>No machines<\/b>/, 'shown as words, not run');
  await shot('ask');
  // The mouse on it lets clicks through to its buttons, and does not open the panel.
  await tell('onCursor', 250, 100);
  await page.waitForTimeout(250);
  assert.equal(await state(), 'ask');
  await page.locator('#dew-yes').click();
  assert.deepEqual((await calls('dewOrder')).at(-1), ['enter']);
  await step({ step: 'sent' });
  assert.equal(await state(), 'message');
  assert.deepEqual((await calls('dewZone')).at(-1), [0, 0]);
});

test('changing it, saying no, and a problem', async () => {
  await open();
  await step({ step: 'ask', prompt: 'One', heard: '', place: 'Claude', listening: false });
  await page.locator('#dew-change').click();
  assert.equal((await calls('focus')).length, 1);
  await page.keyboard.type('shorter');
  await page.keyboard.press('Enter');
  assert.deepEqual((await calls('dewOrder')).at(-1), ['change', 'shorter']);
  await page.locator('#dew-no').click();
  assert.deepEqual((await calls('dewOrder')).at(-1), ['cancel']);
  await step({ step: 'problem', text: 'Your free Gemini limit is used up for now. Wait a minute.' });
  assert.equal(await state(), 'note');
  await shot('problem');
  await page.locator('#dew-stop').click();
  assert.equal(await state(), 'idle');
  const orders = (await calls('dewOrder')).flat();
  assert.ok(!orders.includes('enter'));
});

test('typing on its page', async () => {
  await open();
  await panel();
  await shot('page');
  await page.locator('[data-target="gemini"]').click();
  await page.locator('[data-kind="code"]').click();
  assert.deepEqual((await calls('dewChoose')).at(-1), ['code', 'gemini', true]);
  await page.locator('#dew-text').fill('make me a snake game');
  await page.keyboard.press('Enter');
  assert.deepEqual(await calls('dewStart'), [['make me a snake game']]);
  assert.notEqual(await state(), 'open');
});

test('without a key it asks for one', async () => {
  await open({ hasKey: false });
  await panel();
  await page.locator('#dew-speak').click();
  assert.equal((await calls('dewStart')).length, 0);
  await shot('key');
  await page.locator('#dew-key-text').fill('bad');
  await page.locator('#dew-key-save').click();
  await page.waitForFunction(() => /does not accept/.test(document.querySelector('#dew-key-note').textContent));
  await page.locator('#dew-key-text').fill('good');
  await page.locator('#dew-key-save').click();
  await page.locator('#dew-text').waitFor();
  assert.equal(await page.locator('#dew-key-text').inputValue(), '');
  await page.locator('#dew-speak').click();
  assert.deepEqual(await calls('dewStart'), [[null]]);
});

test('nothing sticks out, and the old pages still work', async () => {
  await open();
  await tell('onToggle');
  for (const name of ['overview', 'dewdrop', 'clipboard', 'ai', 'chat', 'folders', 'settings']) {
    await page.locator(`nav [data-tab="${name}"]`).click();
    const out = await page.evaluate((n) => {
      const panel = document.querySelector('#panel').getBoundingClientRect();
      return [...document.querySelectorAll(`#${n} :is(button, input, textarea, .card)`)].filter((e) => e.checkVisibility()).filter((e) => {
        const r = e.getBoundingClientRect();
        return r.right > panel.right + 1 || r.left < panel.left - 1 || (n !== 'settings' && r.bottom > panel.bottom + 1);
      }).map((e) => e.id || e.textContent);
    }, name);
    assert.deepEqual(out, [], name);
    await shot(`tab-${name}`);
  }
  assert.deepEqual(problems, []);
});
