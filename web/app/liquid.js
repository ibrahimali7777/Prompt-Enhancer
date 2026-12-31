// The liquid: one picture of the wallpaper with every glass shape in it. A shape is any
// visible element with data-glass="name". It springs to wherever that element is, bends
// what is behind it, and flows together with its neighbours when they come close.
// Because the wallpaper is drawn here too, this works on iPhones, where web pages cannot
// bend what is behind them.

const MAX = 10;

const VERTEX = 'attribute vec2 p; void main() { gl_Position = vec4(p, 0., 1.); }';
const FRAGMENT = `
precision highp float;
uniform vec2 size;      // of the screen, in page pixels
uniform float scale;    // real pixels per page pixel
uniform float time;
uniform float level;    // how loud the voice is
uniform float stir;     // thinking
uniform vec3 sky[4];    // top to bottom
uniform vec4 glow[3];   // soft lights: colour and strength
uniform vec3 accent;
uniform vec3 other;
uniform float silk;     // folds instead of a sky
uniform float waves;    // sheets with a thin line of light on their edge
uniform float dark;
uniform vec4 box[${MAX}];   // middle, half size
uniform vec4 more[${MAX}];  // corner, is the drop, how much it wobbles, 0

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

// One sheet: it covers everything left of its edge. Its edge catches a thin line of light,
// glows inwards, and throws a shadow on what lies below. "x" is where the edge is at this
// height, "lean" how much it leans, "bright" how much light it gets here.
vec3 sheet(vec3 below, vec2 at, float x, float lean, float bright, float soft) {
  float d = (at.x - x * size.x) / sqrt(1. + lean * lean); // from the edge, in page pixels
  float big = size.x + size.y;
  vec3 c = below * (1. - .62 * exp(-max(d, 0.) / (big * .035)));
  vec3 self = mix(sky[0], sky[1], .35 + .65 * exp(min(d, 0.) / (big * .16)));
  self = mix(self, sky[2], bright * (.62 * exp(min(d, 0.) / (big * .055)) + .10 * exp(min(d, 0.) / (big * .012))));
  c = mix(self, c, smoothstep(-.7 - 9. * soft, .7 + 9. * soft, d));
  float wide = mix(.95, 7., soft);
  c = mix(c, sky[3], bright * mix(.92, .34, soft) * exp(-d * d / (wide * wide)));
  return c + sky[2] * bright * .20 * exp(-abs(d) / (big * .006));
}

// Dark waves that pour from the top right to the bottom left.
vec3 sheets(vec2 at, float soft) {
  float y = at.y / size.y;
  float t = time * .06;
  float tall = size.x / size.y;
  float up = 1. - y;
  vec2 q = at / size;
  vec3 c = mix(sky[0], sky[1], .25 + .75 * q.x * (.35 + .65 * y));
  c = mix(c, glow[0].rgb, glow[0].a * smoothstep(.55, 1.15, q.x) * (.45 + .55 * sin(y * 3.1)));
  float a = .77 + .37 * up * up + .012 * sin(t + y * 4.);
  c = sheet(c, at, a, -.74 * up * tall, .30 + .40 * up, soft);
  a = .30 + .80 * up * up + .016 * sin(t * 1.2 + y * 5. + 1.);
  c = sheet(c, at, a, -1.60 * up * tall, .42 + .50 * sin(y * 3.1), soft);
  // The next two bend back at the top, like a wave about to break.
  float s = clamp((y - .13) / .84, 0., 1.);
  float fall = s * s * (3. - 2. * s);
  float steep = 6. * s * (1. - s) / .84;
  float h = exp(-y * y / .030);
  float turn = 2. * y / .030 * h;
  a = .74 * (1. - fall) - .19 * h - .02 + .016 * sin(t * .9 + y * 4. + 2.);
  c = sheet(c, at, a, (-.74 * steep + .19 * turn) * tall, .40 + .55 * smoothstep(1.05, .15, y), soft);
  s = clamp((y - .10) / .80, 0., 1.);
  fall = s * s * (3. - 2. * s);
  steep = 6. * s * (1. - s) / .80;
  h = exp(-y * y / .022);
  turn = 2. * y / .022 * h;
  a = .385 * (1. - fall) - .11 * h - .015 + .014 * sin(t * 1.1 + y * 5.);
  return sheet(c, at, a, (-.385 * steep + .11 * turn) * tall, .35 + .55 * smoothstep(.95, .1, y), soft);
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

vec3 wallpaper(vec2 at, float soft) {
  if (waves > .99) return sheets(at, soft);
  vec3 c = silk < .01 ? air(at) : silk > .99 ? folds(at, soft) : mix(air(at), folds(at, soft), silk);
  return waves < .01 ? c : mix(c, sheets(at, soft), waves);
}

float shape(vec2 at, vec4 b, vec4 m) {
  if (b.z < .5 || b.w < .5) return 1e4;
  vec2 q = at - b.xy;
  if (m.y > .5) {
    float a = atan(q.y, q.x);
    float wave = sin(a * 3. + time * 3.1) * .6 + sin(a * 5. - time * 4.3) * .4;
    return length(q / b.zw) * min(b.z, b.w) - min(b.z, b.w) - wave * (1.2 + level * 9. + stir * 4. + m.z);
  }
  // Apple's corner, a squircle: it starts 1.6 times further away than a circle would (60%
  // smoothing in Figma), so there is no spot where a straight line suddenly turns. Where
  // there is no room for that it becomes a circle step by step, so pills stay round and
  // nothing jumps while a shape grows.
  float half_ = min(b.z, b.w);
  float circle = max(min(m.x, half_), .5);
  float r = min(circle * 1.6, half_);
  float k = 2. + 2. * clamp((r / circle - 1.) / .6, 0., 1.);
  vec2 d = abs(q) - b.zw + r;
  vec2 o = max(d, 0.) / r;
  float far = pow(pow(o.x, k) + pow(o.y, k), 1. / k);
  // Divided by how steep it is, so the glass edge is equally thick all around.
  vec2 steep = far > .001 ? pow(o / far, vec2(k - 1.)) : vec2(1., 0.);
  return min(max(d.x, d.y), 0.) + (d.x > 0. || d.y > 0. ? (far - 1.) * r / mix(1., length(steep), min(far, 1.)) : -r);
}

float join(float a, float b, float k) {
  float h = max(k - abs(a - b), 0.) / k;
  return min(a, b) - h * h * k * .25;
}

float all(vec2 at) {
  float d = 1e4;
  for (int i = 0; i < ${MAX}; i++) d = join(d, shape(at, box[i], more[i]), 16.);
  return d;
}

void main() {
  vec2 at = vec2(gl_FragCoord.x, size.y * scale - gl_FragCoord.y) / scale;
  float d = all(at);
  float below = all(at - vec2(0., 10.)); // its shadow falls down a little
  vec3 c = wallpaper(at, 0.);
  // A soft shadow in the colour of the sky, never grey.
  vec3 shade = c * c * mix(vec3(.62), accent, .12);
  c = mix(c, shade, .30 * exp(-max(below, 0.) / 13.) * step(0., d));

  if (d < 1.) {
    float e = .75;
    vec2 n = vec2(all(at + vec2(e, 0.)) - d, all(at + vec2(0., e)) - d);
    n /= max(length(n), .0001);
    float deep = max(0., -d);
    // The edge gathers the colours from far around it.
    float bend = mix(exp(-deep / 8.) * 110. + exp(-deep / 30.) * 26., exp(-deep / 9.) * 46. + exp(-deep / 34.) * 12., max(silk, waves));
    float soft = smoothstep(0., 20., deep);
    vec2 to = at - n * bend;
    vec3 g = vec3(wallpaper(to - n * bend * .12, soft).r, wallpaper(to, soft).g, wallpaper(to + n * bend * .12, soft).b);
    vec3 night = mix(g * .66 + .035, g * 1.12, exp(-deep / 7.)); // darker behind white text
    g = mix(mix(g, vec3(1.), .66 - .34 * exp(-deep / 6.)), night, dark);

    // Light comes from the top left and leaves at the bottom right.
    vec2 sun = normalize(vec2(-.5, -.86));
    float facing = dot(n, sun);
    float lip = exp(-deep * deep / 1.3);
    g = mix(g, vec3(1.), lip * mix(.45 + .55 * abs(facing), .12 + .80 * pow(max(facing, 0.), 2.) + .34 * pow(max(-facing, 0.), 3.), dark));
    g -= .055 * (1. - dark) * exp(-pow(deep - 3.2, 2.) / 5.) * (1. - .7 * max(facing, 0.));

    for (int i = 0; i < ${MAX}; i++) {
      if (more[i].y < .5 || box[i].z < 1.) continue;
      // A ball of coloured water: it gathers the light at the side it leaves.
      float in_ = smoothstep(3., -3., shape(at, box[i], more[i]));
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
    }
    c = mix(c, g, smoothstep(.6, -.6, d * min(scale, 1.5)));
  }
  // A trace of grain, so wide soft colours show no steps.
  c += (fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - .5) / 160.;
  gl_FragColor = vec4(c, 1.);
}`;

const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);

export function createLiquid(canvas) {
  const gl = canvas.getContext('webgl', { alpha: false, antialias: false, powerPreference: 'low-power' });
  if (!gl) return null;
  const program = gl.createProgram();
  for (const [kind, text] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]]) {
    const shader = gl.createShader(kind);
    gl.shaderSource(shader, text);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) { console.warn(gl.getShaderInfoLog(shader)); return null; }
    gl.attachShader(program, shader);
  }
  gl.bindAttribLocation(program, 0, 'p');
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null;
  gl.useProgram(program);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  const at = (name) => gl.getUniformLocation(program, name);
  const U = Object.fromEntries(['size', 'scale', 'time', 'level', 'stir', 'sky', 'glow', 'accent', 'other', 'silk', 'dark', 'waves', 'box', 'more'].map((n) => [n, at(n)]));

  const shapes = new Map(); // name → { now, speed, goal, drop }
  let detail = Math.min(devicePixelRatio || 1, 2);
  let level = 0;
  let wantLevel = 0;
  let stir = 0;
  let wantStir = 0;
  let calm = false;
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
    gl.viewport(0, 0, canvas.width, canvas.height);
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
    paint = paint.map((v, i) => { const d = wantPaint[i] - v; if (Math.abs(d) > 0.004) moving = true; return v + d * drift; });
    return moving || level > 0.01 || stir > 0.01;
  }

  function draw() {
    const box = new Float32Array(MAX * 4);
    const more = new Float32Array(MAX * 4);
    let i = 0;
    for (const s of shapes.values()) {
      const grow = s.drop ? 1 + level * 0.16 : 1;
      box.set([s.now[0], s.now[1], s.now[2] * grow, s.now[3] * grow], i * 4);
      more.set([s.now[4], s.drop ? 1 : 0, calm ? 0 : s.wobble, 0], i * 4);
      i++;
    }
    gl.uniform2f(U.size, innerWidth, innerHeight);
    gl.uniform1f(U.scale, detail);
    gl.uniform1f(U.time, clock);
    gl.uniform1f(U.level, level);
    gl.uniform1f(U.stir, stir);
    gl.uniform3fv(U.sky, new Float32Array(paint.slice(0, 12)));
    gl.uniform4fv(U.glow, new Float32Array(paint.slice(12, 24)));
    gl.uniform3fv(U.accent, new Float32Array(paint.slice(24, 27)));
    gl.uniform1f(U.silk, paint[30]);
    gl.uniform1f(U.dark, paint[31]);
    gl.uniform1f(U.waves, paint[32]);
    gl.uniform3fv(U.other, new Float32Array(paint.slice(27, 30)));
    gl.uniform4fv(U.box, box);
    gl.uniform4fv(U.more, more);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  function run(now) {
    frame = 0;
    if (document.hidden || !paint) return;
    const since = now - last;
    // While nothing happens the wallpaper drifts at a third of the speed, for the battery.
    if (now > awake && since < 45) { frame = requestAnimationFrame(run); return; }
    const passed = Math.min(0.1, since / 1000);
    if (last && now < awake) {
      // A slow phone gets fewer pixels, never fewer movements.
      slow = slow * 0.92 + (since > 24 ? 1 : 0) * 0.08;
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
    setTheme(t) { wantPaint = [...t.sky.flatMap(rgb), ...t.glow.flatMap(([c, a]) => [...rgb(c), a]), ...rgb(t.accent), ...rgb(t.other), Number(Boolean(t.silk)), Number(Boolean(t.dark)), Number(Boolean(t.waves))]; paint ??= [...wantPaint]; wake(); },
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
