// The liquid: one picture of the wallpaper with every glass shape in it. A shape is any
// visible element with data-glass="name". It springs to wherever that element is, bends
// what is behind it, and flows together with its neighbours when they come close.
// Because the wallpaper is drawn here too, this works on iPhones, where web pages cannot
// bend what is behind them.

const MAX = 10;

// Drawing it costs little, so that it runs smoothly on phones: the wallpaper is drawn small,
// a strip per frame, into a picture that everything else only looks up. The glass is worked
// out only in and around the glass shapes, and nowhere else.
const PAD = 52;   // how far around a shape its shadow reaches
const OVER = 64;  // how much wallpaper there is beyond the screen, for glass near the side

const HEAD = `
precision highp float;
uniform vec2 size;      // of the screen, in page pixels
uniform float scale;    // real pixels per page pixel
uniform float time;
`;

const FULL = 'attribute vec2 p; void main() { gl_Position = vec4(p, 0., 1.); }';

const WALLPAPER = `${HEAD}
uniform vec2 small;     // of the picture
uniform float soft;     // blurred, as seen through thick glass
uniform vec3 sky[4];    // top to bottom
uniform vec4 glow[3];   // soft lights: colour and strength
uniform float silk;     // folds instead of a sky
uniform float dark;

// Folded silk: every fold has one crisp lit edge and falls away softly. "soft" blurs it.
vec3 folds(vec2 at, float soft) {
  vec2 q = at / max(size.x, size.y * .56);
  float t = time * .03;
  q += .16 * vec2(sin(q.y * 2.4 + t * 1.7), cos(q.x * 2.3 - t * 1.3));
  float hill = .5 + .5 * sin(q.x * 1.9 - q.y * 1.7 + 1.0 + t);
  vec3 c = mix(sky[0], sky[1], smoothstep(.05, .9, hill));
  float u = q.y * .62 - q.x * .42 + .17 * sin(q.x * 2.7 + q.y * .9 + t * 2.) + .06 * sin(q.x * 5.3 - t * 3.) + .27;
  float f = fract(u * 1.25);
  float lit = smoothstep(0., mix(.012, .22, soft), f) * pow(1. - f, 2.6);
  float side = .16 + .84 * smoothstep(-.1, 1.35, q.x + .3 * sin(q.y * 3. + t));
  c = mix(c, sky[2], lit * .95 * side);
  c = mix(c, sky[3], pow(lit, 3.2) * .62 * side);
  return c * mix(vec3(1.), mix(sky[0] * .5 + .5, vec3(.66), dark), smoothstep(.45, 1., f) * (1. - soft * .5));
}

// A pale sky with three soft lights that drift slowly.
vec3 air(vec2 at) {
  vec2 q = at / size;
  float t = time * .05;
  q.y += .03 * sin(q.x * 3. + t * 2.);
  vec3 c = mix(sky[0], sky[1], smoothstep(0., .18, q.y));
  c = mix(c, sky[2], smoothstep(.18, .42, q.y));
  c = mix(c, sky[3], smoothstep(.42, .92, q.y));
  vec2 wide = vec2(size.x / size.y, 1.) * 1.55;
  vec2 a = (q - vec2(.86 + .10 * sin(t * 1.3), .16 + .05 * cos(t))) * wide;
  vec2 b = (q - vec2(.04 + .10 * cos(t * 1.1), .47 + .07 * sin(t * .9))) * wide;
  vec2 d = (q - vec2(.92 + .12 * sin(t * .8 + 2.), .82 + .05 * cos(t * 1.2))) * wide;
  c = mix(c, glow[0].rgb, glow[0].a * exp(-dot(a, a) * 7.));
  c = mix(c, glow[1].rgb, glow[1].a * exp(-dot(b, b) * 6.));
  c = mix(c, glow[2].rgb, glow[2].a * exp(-dot(d, d) * 6.));
  return c;
}

void main() {
  vec2 at = gl_FragCoord.xy / small * (size + ${2 * OVER}.) - ${OVER}.;
  vec3 c = silk < .01 ? air(at) : silk > .99 ? folds(at, soft) : mix(air(at), folds(at, soft), silk);
  gl_FragColor = vec4(c, 1.);
}`;

const LOOK = `
uniform sampler2D sharp;
vec2 spot(vec2 at) { return (at + ${OVER}.) / (size + ${2 * OVER}.); }
vec2 here() { return vec2(gl_FragCoord.x, size.y * scale - gl_FragCoord.y) / scale; }
// A trace of grain, so wide soft colours show no steps.
vec4 paint(vec3 c) { return vec4(c + (fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - .5) / 160., 1.); }
`;

const PLAIN = `${HEAD}${LOOK}
void main() { gl_FragColor = paint(texture2D(sharp, spot(here())).rgb); }`;

const GLASS = `${HEAD}${LOOK}
uniform sampler2D blurred;
uniform float level;    // how loud the voice is
uniform float stir;     // thinking
uniform vec3 accent;
uniform vec3 other;
uniform float silk;
uniform float dark;
uniform int count;
uniform int drop;           // which shape is the drop
uniform vec4 box[${MAX}];   // middle, half size
uniform vec4 more[${MAX}];  // corner, is the drop, how much it wobbles, 0

// How far a point is from the edge of a shape (inside is less than 0), and which way is out.
vec3 shape(vec2 at, vec4 b, vec4 m) {
  vec2 q = at - b.xy;
  if (m.y > .5) {
    float a = atan(q.y, q.x);
    float r = min(b.z, b.w);
    float high = 1.2 + level * 9. + stir * 4. + m.z;
    float wave = sin(a * 3. + time * 3.1) * .6 + sin(a * 5. - time * 4.3) * .4;
    float turn = cos(a * 3. + time * 3.1) * 1.8 + cos(a * 5. - time * 4.3) * 2.;
    float far = max(length(q), .001);
    vec2 out_ = q / far;
    vec2 n = out_ - vec2(-out_.y, out_.x) * turn * high / max(far, r * .5);
    return vec3(length(q / b.zw) * r - r - wave * high, normalize(n));
  }
  vec2 side = vec2(q.x < 0. ? -1. : 1., q.y < 0. ? -1. : 1.);
  vec2 rim = abs(q) - b.zw;
  // Too far away to matter exactly.
  if (max(rim.x, rim.y) > ${PAD + 12}.) return vec3(length(max(rim, 0.)), side * .7071);
  // Apple's corner, a squircle: it starts 1.6 times further away than a circle would (60%
  // smoothing in Figma), so there is no spot where a straight line suddenly turns. Where
  // there is no room for that it becomes a circle step by step, so pills stay round and
  // nothing jumps while a shape grows.
  float half_ = min(b.z, b.w);
  float circle = max(min(m.x, half_), .5);
  float r = min(circle * 1.6, half_);
  vec2 o = (rim + r) / r;
  if (o.x <= 0. || o.y <= 0.) return rim.x > rim.y ? vec3(rim.x, side.x, 0.) : vec3(rim.y, 0., side.y);
  float k = 2. + 2. * clamp((r / circle - 1.) / .6, 0., 1.);
  float far = max(pow(pow(o.x, k) + pow(o.y, k), 1. / k), .001);
  vec2 steep = pow(o / far, vec2(k - 1.));
  float long_ = length(steep);
  // Divided by how steep it is, so the glass edge is equally thick all around.
  return vec3((far - 1.) * r / mix(1., long_, min(far, 1.)), side * steep / long_);
}

// All shapes together. Two that come close flow into each other.
vec3 all(vec2 at) {
  vec3 d = vec3(1e4, 0., 1.);
  for (int i = 0; i < ${MAX}; i++) {
    if (i >= count) break;
    vec3 s = shape(at, box[i], more[i]);
    float h = max(16. - abs(d.x - s.x), 0.) / 16.;
    vec3 near = d.x < s.x ? d : s;
    vec3 next = d.x < s.x ? s : d;
    d = vec3(near.x - h * h * 4., mix(near.yz, next.yz, h * .5));
  }
  return d;
}

void main() {
  vec2 at = here();
  vec3 edge = all(at);
  float d = edge.x;
  vec3 c = vec3(0.);
  if (d > -1.) {
    c = texture2D(sharp, spot(at)).rgb;
    // A soft shadow in the colour of the sky, never grey. It falls down a little.
    float below = d > 0. ? max(all(at - vec2(0., 10.)).x, 0.) : 0.;
    vec3 shade = c * c * mix(vec3(.62), accent, .12);
    c = mix(c, shade, .30 * exp(-below / 13.) * smoothstep(${PAD}., ${PAD - 22}., below) * step(0., d));
  }

  if (d < 1.) {
    vec2 n = edge.yz / max(length(edge.yz), .0001);
    float deep = max(0., -d);
    // The edge gathers the colours from far around it.
    float bend = mix(exp(-deep / 8.) * 110. + exp(-deep / 30.) * 26., exp(-deep / 9.) * 46. + exp(-deep / 34.) * 12., silk);
    float soft = smoothstep(0., 20., deep);
    vec2 to = at - n * bend;
    vec3 g = texture2D(blurred, spot(to)).rgb;
    if (soft < 1.) {
      vec2 apart = n * bend * .12;
      g = mix(vec3(texture2D(sharp, spot(to - apart)).r, texture2D(sharp, spot(to)).g, texture2D(sharp, spot(to + apart)).b), g, soft);
    }
    vec3 night = mix(g * .66 + .035, g * 1.12, exp(-deep / 7.)); // darker behind white text
    g = mix(mix(g, vec3(1.), .66 - .34 * exp(-deep / 6.)), night, dark);

    // Light comes from the top left and leaves at the bottom right.
    vec2 sun = vec2(-.5025, -.8643);
    if (deep < 12.) {
      float facing = dot(n, sun);
      float lip = exp(-deep * deep / 1.3);
      g = mix(g, vec3(1.), lip * mix(.45 + .55 * abs(facing), .12 + .80 * pow(max(facing, 0.), 2.) + .34 * pow(max(-facing, 0.), 3.), dark));
      g -= .055 * (1. - dark) * exp(-pow(deep - 3.2, 2.) / 5.) * (1. - .7 * max(facing, 0.));
    }

    for (int i = 0; i < ${MAX}; i++) {
      if (i != drop) continue;
      // A ball of coloured water: it gathers the light at the side it leaves.
      float in_ = smoothstep(3., -3., shape(at, box[i], more[i]).x);
      if (in_ <= 0.) break;
      vec2 q = (at - box[i].xy) / box[i].zw;
      float far = min(dot(q, q), 1.);
      float up = dot(q, sun); // 1 where the light comes in
      float swirl = up + .22 * sin(q.x * 2.6 + time * .7) + .16 * sin(q.y * 3.1 - time * .5);
      vec3 w = mix(other, accent, smoothstep(-.75, .55, swirl));
      w = mix(w, w * w * .9, .42 * smoothstep(.1, 1., up)); // deeper where the light comes in
      w += vec3(.95) * pow(max(-up, 0.), 3.) * smoothstep(1., .5, far) * .42;
      w = mix(w, vec3(1.), .20 * pow(far, 7.));
      vec2 s = q - sun * .62;
      s = vec2(dot(s, vec2(-sun.y, sun.x)), dot(s, sun)); // a window's bent reflection
      s.y += s.x * s.x * .55;
      w += .75 * smoothstep(1., .2, length(s / vec2(.32, .12)));
      g = mix(g, min(w, 1.), in_);
      break;
    }
    c = mix(c, g, smoothstep(.6, -.6, d * min(scale, 1.5)));
  }
  gl_FragColor = paint(c);
}`;

const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);

export function createLiquid(canvas) {
  const gl = canvas.getContext('webgl', { alpha: false, antialias: false, powerPreference: 'low-power' });
  if (!gl) return null;
  function build(text, names) {
    const program = gl.createProgram();
    for (const [kind, code] of [[gl.VERTEX_SHADER, FULL], [gl.FRAGMENT_SHADER, text]]) {
      const shader = gl.createShader(kind);
      gl.shaderSource(shader, code);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) { console.warn(gl.getShaderInfoLog(shader)); return null; }
      gl.attachShader(program, shader);
    }
    gl.bindAttribLocation(program, 0, 'p');
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null;
    return { program, ...Object.fromEntries(names.map((n) => [n, gl.getUniformLocation(program, n)])) };
  }
  const back = build(WALLPAPER, ['size', 'time', 'small', 'soft', 'sky', 'glow', 'silk', 'dark']);
  const plain = build(PLAIN, ['size', 'scale', 'sharp']);
  const glass = build(GLASS, ['size', 'scale', 'time', 'sharp', 'blurred', 'level', 'stir', 'accent', 'other', 'silk', 'dark', 'count', 'drop', 'box', 'more']);
  if (!back || !plain || !glass) return null;
  // First the whole screen, then a rectangle around every shape.
  const corners = new Float32Array((MAX + 1) * 12);
  corners.set([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, corners, gl.DYNAMIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  gl.depthFunc(gl.LESS); // so that where rectangles overlap, every pixel is drawn once

  // The wallpaper's pictures: one that is shown while the next one is being drawn.
  function picture(filter) {
    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, filter], [gl.TEXTURE_MAG_FILTER, filter], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
    return { texture, target: gl.createFramebuffer(), w: 0, h: 0 };
  }
  const pictures = [0, 1].map(() => ({ sharp: picture(gl.LINEAR), blurred: picture(gl.LINEAR) }));
  let shown = 0;
  let strip = 0; // how much of the next one is done
  let drawnAt = 0; // the clock when the next one was begun
  let drawn = '';

  const shapes = new Map(); // name → { now, speed, goal, drop }
  let detail = Math.min(devicePixelRatio || 1, 1.75);
  let level = 0;
  let wantLevel = 0;
  let stir = 0;
  let wantStir = 0;
  let calm = false;
  let changing = false; // the colours are
  let paint = null; // the colours now
  let wantPaint = null;
  let clock = 0;
  let last = 0;
  let slow = 0;
  let frame = 0;
  let awake = 0; // until when to draw every frame

  function fit() {
    canvas.width = Math.round(innerWidth * detail);
    canvas.height = Math.round(innerHeight * detail);
    if (paint) draw();
    wake();
  }

  // Where every shape should be. data-from names the shape it pours out of, and flows back
  // into when it goes. Others shrink where they are.
  function look() {
    const seen = new Set();
    for (const node of document.querySelectorAll('[data-glass]')) {
      const r = node.getBoundingClientRect();
      const css = getComputedStyle(node);
      if (!r.width || css.visibility === 'hidden' || node.classList.contains('leaving')) continue;
      const name = node.dataset.glass;
      seen.add(name);
      const goal = [r.left + r.width / 2, r.top + r.height / 2, r.width / 2, r.height / 2, parseFloat(css.borderTopLeftRadius) || 0];
      let s = shapes.get(name);
      const small = s && s.now[2] < 3;
      if (!s || (small && node.dataset.from)) {
        if (!s && shapes.size >= MAX) continue;
        const from = shapes.get(node.dataset.from ?? 'drop')?.now;
        const now = !from ? [goal[0], goal[1], 0, 0, goal[4]] : node.dataset.from ? [...from] : [from[0], from[1], 0, 0, goal[4]];
        s = { now: calm ? [...goal] : now, speed: [0, 0, 0, 0, 0], drop: name === 'drop', wobble: 0, home: node.dataset.from ? [...now] : null };
        shapes.set(name, s);
      }
      s.goal = goal;
    }
    for (const [name, s] of shapes) if (!seen.has(name)) s.goal = [s.home?.[0] ?? s.now[0], s.home?.[1] ?? s.now[1], 0, 0, s.home?.[4] ?? s.now[4]];
  }

  function step(passed) {
    let moving = false;
    // Small steps keep a stiff spring steady after a slow frame.
    for (let left = passed; left > 0; left -= 0.008) {
      const dt = Math.min(left, 0.008);
      for (const s of shapes.values()) {
        for (let i = 0; i < 5; i++) {
          if (calm) { s.now[i] = s.goal[i]; s.speed[i] = 0; continue; }
          const [pull, brake] = i < 2 ? [190, 21] : [230, 20];
          s.speed[i] += ((s.goal[i] - s.now[i]) * pull - s.speed[i] * brake) * dt;
          s.now[i] += s.speed[i] * dt;
          if (i === 2 || i === 3) s.now[i] = Math.max(0, s.now[i]);
          if (Math.abs(s.speed[i]) > 1 || Math.abs(s.goal[i] - s.now[i]) > 0.3) moving = true;
        }
      }
    }
    for (const s of shapes.values()) { s.wobble *= Math.exp(-passed / 0.28); if (s.wobble > 0.1) moving = true; }
    const ease = calm ? 1 : 1 - Math.exp(-passed / 0.08);
    level += (wantLevel - level) * ease;
    stir += (wantStir - stir) * ease;
    const drift = calm ? 1 : 1 - Math.exp(-passed / 0.35);
    const before = paint;
    paint = paint.map((v, i) => (Math.abs(wantPaint[i] - v) > 0.004 ? v + (wantPaint[i] - v) * drift : wantPaint[i]));
    changing = paint.some((v, i) => v !== before[i]);
    if (changing) moving = true;
    return moving || level > 0.01 || stir > 0.01;
  }

  // Draws the next part of the wallpaper. It moves slowly, so it is spread over four frames.
  function drawWallpaper() {
    const silk = paint[30];
    const fine = silk > 0.01 ? 0.8 : 0.2; // the folds have crisp edges, the sky has none
    const kind = `${innerWidth} ${innerHeight} ${fine}`;
    const whole = calm || changing || drawn !== kind;
    if (whole) strip = 0;
    if (!strip) drawnAt = clock;
    const next = pictures[1 - shown];
    gl.useProgram(back.program);
    gl.uniform2f(back.size, innerWidth, innerHeight);
    gl.uniform1f(back.time, drawnAt);
    gl.uniform3fv(back.sky, new Float32Array(paint.slice(0, 12)));
    gl.uniform4fv(back.glow, new Float32Array(paint.slice(12, 24)));
    gl.uniform1f(back.silk, silk);
    gl.uniform1f(back.dark, paint[31]);
    for (const [to, share, soft] of silk > 0.01 ? [[next.sharp, fine, 0], [next.blurred, 0.4, 1]] : [[next.sharp, fine, 0]]) {
      const w = Math.ceil((innerWidth + 2 * OVER) * share);
      const h = Math.ceil((innerHeight + 2 * OVER) * share);
      gl.bindFramebuffer(gl.FRAMEBUFFER, to.target);
      if (to.w !== w || to.h !== h) {
        gl.bindTexture(gl.TEXTURE_2D, to.texture);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, to.texture, 0);
        [to.w, to.h] = [w, h];
      }
      gl.viewport(0, 0, w, h);
      gl.uniform2f(back.small, w, h);
      gl.uniform1f(back.soft, soft);
      if (!whole) {
        const from = Math.floor(h * strip / 4);
        gl.enable(gl.SCISSOR_TEST);
        gl.scissor(0, from, w, Math.floor(h * (strip + 1) / 4) - from);
      }
      gl.drawArrays(gl.TRIANGLES, 0, 6);
      gl.disable(gl.SCISSOR_TEST);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    strip = whole ? 0 : (strip + 1) % 4;
    if (!strip) { shown = 1 - shown; drawn = kind; }
  }

  function draw() {
    drawWallpaper();
    const box = new Float32Array(MAX * 4);
    const more = new Float32Array(MAX * 4);
    let count = 0;
    let drop = -1;
    for (const s of shapes.values()) {
      const grow = s.drop ? 1 + level * 0.16 : 1;
      const [x, y, w, h] = [s.now[0], s.now[1], s.now[2] * grow, s.now[3] * grow];
      if (w < 0.5 || h < 0.5) continue;
      if (s.drop) drop = count;
      box.set([x, y, w, h], count * 4);
      more.set([s.now[4], s.drop ? 1 : 0, calm ? 0 : s.wobble, 0], count * 4);
      const pad = PAD + (s.drop ? 12 + s.wobble : 0);
      const l = (x - w - pad) / innerWidth * 2 - 1;
      const r = (x + w + pad) / innerWidth * 2 - 1;
      const t = 1 - (y - h - pad) / innerHeight * 2;
      const b = 1 - (y + h + pad + 10) / innerHeight * 2;
      count++;
      corners.set([l, b, r, b, l, t, l, t, r, b, r, t], count * 12);
    }
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, corners);
    const { sharp, blurred } = pictures[shown];
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, (paint[30] > 0.01 ? blurred : sharp).texture);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, sharp.texture);
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.enable(gl.DEPTH_TEST);
    gl.clear(gl.DEPTH_BUFFER_BIT);
    if (count) {
      gl.useProgram(glass.program);
      gl.uniform2f(glass.size, innerWidth, innerHeight);
      gl.uniform1f(glass.scale, detail);
      gl.uniform1f(glass.time, clock);
      gl.uniform1i(glass.sharp, 0);
      gl.uniform1i(glass.blurred, 1);
      gl.uniform1f(glass.level, level);
      gl.uniform1f(glass.stir, stir);
      gl.uniform3fv(glass.accent, new Float32Array(paint.slice(24, 27)));
      gl.uniform3fv(glass.other, new Float32Array(paint.slice(27, 30)));
      gl.uniform1f(glass.silk, paint[30]);
      gl.uniform1f(glass.dark, paint[31]);
      gl.uniform1i(glass.count, count);
      gl.uniform1i(glass.drop, drop);
      gl.uniform4fv(glass.box, box);
      gl.uniform4fv(glass.more, more);
      gl.drawArrays(gl.TRIANGLES, 6, count * 6);
    }
    gl.useProgram(plain.program);
    gl.uniform2f(plain.size, innerWidth, innerHeight);
    gl.uniform1f(plain.scale, detail);
    gl.uniform1i(plain.sharp, 0);
    gl.drawArrays(gl.TRIANGLES, 0, 6);
    gl.disable(gl.DEPTH_TEST);
  }

  function run(now) {
    frame = 0;
    if (document.hidden || !paint) return;
    const since = now - last;
    // The drop moves all the time. After half a minute without a touch it is drawn less often,
    // for the battery.
    if (now > awake + 30_000 && since < 30) { frame = requestAnimationFrame(run); return; }
    const passed = Math.min(0.1, since / 1000);
    if (last && since < 250) {
      // A slow phone gets fewer pixels, never fewer movements.
      slow = slow * 0.92 + (since > 24 && now < awake + 30_000 ? 1 : 0) * 0.08;
      if (slow > 0.7 && detail > 0.8) { slow = 0; detail = Math.max(0.75, detail * 0.8); fit(); }
    }
    last = now;
    clock += calm ? 0 : passed * (1 + stir * 1.4);
    look();
    if (step(passed)) awake = now + 250;
    draw();
    if (!calm || now < awake) frame = requestAnimationFrame(run);
  }

  function wake() {
    awake = performance.now() + 400;
    if (!frame) { last = performance.now() - 16; frame = requestAnimationFrame(run); }
  }

  fit();
  addEventListener('resize', fit);
  document.addEventListener('visibilitychange', wake);
  canvas.addEventListener('webglcontextlost', () => document.documentElement.classList.add('plain'));

  return {
    wake,
    fit,
    setLevel(v) { wantLevel = Math.min(1, Math.max(0, v)); wake(); },
    setStir(on) { wantStir = on ? 1 : 0; wake(); },
    setCalm(on) { calm = on; wake(); },
    setTheme(t) { wantPaint = [...t.sky.flatMap(rgb), ...t.glow.flatMap(([c, a]) => [...rgb(c), a]), ...rgb(t.accent), ...rgb(t.other), Number(Boolean(t.silk)), Number(Boolean(t.dark))]; paint ??= [...wantPaint]; wake(); },
    // A tap: the glass gives way like jelly.
    tap(name) {
      const s = shapes.get(name);
      if (!s || calm) return;
      const push = Math.min(s.now[2], s.now[3]) * 5.5;
      s.speed[2] += push;
      s.speed[3] -= push;
      s.wobble = 7;
      wake();
    },
    // Puts a shape somewhere at once, from where it then springs to its element.
    put(name, x, y, w, h, speed = [0, 0]) {
      shapes.set(name, { now: [x, y, w, h, Math.min(w, h)], speed: [speed[0], speed[1], 0, 0, 0], goal: [x, y, w, h, 0], drop: name === 'drop', wobble: 5, home: null });
      wake();
    },
  };
}
