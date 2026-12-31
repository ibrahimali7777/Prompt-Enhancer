// Draws the pictures in docs/: the Windows island over a wallpaper, and the wallpaper itself. NODE_PATH=$(npm root -g) node web/test/pictures.mjs
import fs from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { serve } from './serve.mjs';
const { chromium } = createRequire(import.meta.url)('playwright');
const root = path.resolve(import.meta.dirname, '../..');
const docs = path.join(root, 'docs');
await fs.mkdir(docs, { recursive: true });
const isle = await serve(path.join(root, 'windows/ui-src'));
const browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader'] });

// The wallpaper, our own drawing: dark violet waves, each with a thin line of light.
const WAVES = `
precision highp float;
uniform vec2 size;
uniform float scale;
const vec3 deep = vec3(.027, .027, .075), main_ = vec3(.098, .090, .204), glow = vec3(.302, .278, .600), line = vec3(.765, .737, 1.), blue = vec3(.357, .525, .741);

// One sheet: it covers everything left of its edge. Its edge catches a thin line of light,
// glows inwards, and throws a shadow on what lies below. "x" is where the edge is at this
// height, "lean" how much it leans, "bright" how much light it gets here.
vec3 sheet(vec3 below, vec2 at, float x, float lean, float bright) {
  float d = (at.x - x * size.x) / sqrt(1. + lean * lean); // from the edge, in page pixels
  float big = size.x + size.y;
  vec3 c = below * (1. - .62 * exp(-max(d, 0.) / (big * .035)));
  vec3 self = mix(deep, main_, .35 + .65 * exp(min(d, 0.) / (big * .16)));
  self = mix(self, glow, bright * (.62 * exp(min(d, 0.) / (big * .055)) + .10 * exp(min(d, 0.) / (big * .012))));
  c = mix(self, c, smoothstep(-.7, .7, d));
  c = mix(c, line, bright * .92 * exp(-d * d / .9));
  return c + glow * bright * .20 * exp(-abs(d) / (big * .006));
}

// Dark waves that pour from the top right to the bottom left.
vec3 sheets(vec2 at) {
  float y = at.y / size.y;
  float tall = size.x / size.y;
  float up = 1. - y;
  vec2 q = at / size;
  vec3 c = mix(deep, main_, .25 + .75 * q.x * (.35 + .65 * y));
  c = mix(c, blue, .62 * smoothstep(.55, 1.15, q.x) * (.45 + .55 * sin(y * 3.1)));
  float a = .77 + .37 * up * up + .012 * sin(y * 4.);
  c = sheet(c, at, a, -.74 * up * tall, .30 + .40 * up);
  a = .30 + .80 * up * up + .016 * sin(y * 5. + 1.);
  c = sheet(c, at, a, -1.60 * up * tall, .42 + .50 * sin(y * 3.1));
  // The next two bend back at the top, like a wave about to break.
  float s = clamp((y - .13) / .84, 0., 1.);
  float fall = s * s * (3. - 2. * s);
  float steep = 6. * s * (1. - s) / .84;
  float h = exp(-y * y / .030);
  float turn = 2. * y / .030 * h;
  a = .74 * (1. - fall) - .19 * h - .02 + .016 * sin(y * 4. + 2.);
  c = sheet(c, at, a, (-.74 * steep + .19 * turn) * tall, .40 + .55 * smoothstep(1.05, .15, y));
  s = clamp((y - .10) / .80, 0., 1.);
  fall = s * s * (3. - 2. * s);
  steep = 6. * s * (1. - s) / .80;
  h = exp(-y * y / .022);
  turn = 2. * y / .022 * h;
  a = .385 * (1. - fall) - .11 * h - .015 + .014 * sin(y * 5.);
  return sheet(c, at, a, (-.385 * steep + .11 * turn) * tall, .35 + .55 * smoothstep(.95, .1, y));
}

void main() {
  vec2 at = vec2(gl_FragCoord.x, size.y * scale - gl_FragCoord.y) / scale;
  vec3 c = sheets(at);
  c += (fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - .5) / 160.; // no steps in soft colours
  gl_FragColor = vec4(c, 1.);
}`;

async function wallpaper(width, height, scale, options) {
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: scale });
  await page.setContent('<canvas style="position:fixed;inset:0;width:100%;height:100%"></canvas>');
  await page.evaluate(({ text, scale: s }) => {
    const canvas = document.querySelector('canvas');
    canvas.width = innerWidth * s;
    canvas.height = innerHeight * s;
    const gl = canvas.getContext('webgl', { preserveDrawingBuffer: true });
    const program = gl.createProgram();
    for (const [kind, code] of [[gl.VERTEX_SHADER, 'attribute vec2 p; void main() { gl_Position = vec4(p, 0., 1.); }'], [gl.FRAGMENT_SHADER, text]]) {
      const shader = gl.createShader(kind);
      gl.shaderSource(shader, code);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader));
      gl.attachShader(program, shader);
    }
    gl.linkProgram(program);
    gl.useProgram(program);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.uniform2f(gl.getUniformLocation(program, 'size'), innerWidth, innerHeight);
    gl.uniform1f(gl.getUniformLocation(program, 'scale'), s);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }, { text: WAVES, scale });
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
isle.close();
