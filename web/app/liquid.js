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
uniform float paper;    // 1 for the light theme
uniform vec3 wall[4];
uniform vec3 accent;
uniform vec4 box[${MAX}];   // middle, half size
uniform vec4 more[${MAX}];  // corner, is the drop, 0, 0

// Folded silk under water: every fold has one crisp lit edge and falls away softly.
// "soft" blurs it, which is how the glass looks frosted without a real blur.
vec3 wallpaper(vec2 at, float soft) {
  vec2 q = at / max(size.x, size.y * .56);
  float t = time * .03;
  q += .16 * vec2(sin(q.y * 2.4 + t * 1.7), cos(q.x * 2.3 - t * 1.3));
  float hill = .5 + .5 * sin(q.x * 1.9 - q.y * 1.7 + 1.0 + t);
  vec3 c = mix(wall[0], wall[1], smoothstep(.05, .9, hill));
  float u = q.y * .62 - q.x * .42 + .17 * sin(q.x * 2.7 + q.y * .9 + t * 2.) + .06 * sin(q.x * 5.3 - t * 3.) + .27;
  float f = fract(u * 1.25);
  float edge = mix(.012, .22, soft);
  float lit = smoothstep(0., edge, f) * pow(1. - f, 2.6);
  float side = .16 + .84 * smoothstep(-.1, 1.35, q.x + .3 * sin(q.y * 3. + t));
  c = mix(c, wall[2], lit * .95 * side);
  c = mix(c, wall[3], pow(lit, 3.2) * .62 * side);
  c *= mix(vec3(1.), mix(vec3(.66), wall[0], paper), smoothstep(.45, 1., f) * (1. - soft * .5));
  return c;
}

float shape(vec2 at, vec4 b, vec4 m) {
  if (b.z < .5 || b.w < .5) return 1e4;
  vec2 q = at - b.xy;
  if (m.y > .5) {
    float a = atan(q.y, q.x);
    float wave = sin(a * 3. + time * 3.1) * .6 + sin(a * 5. - time * 4.3) * .4;
    return length(q / b.zw) * min(b.z, b.w) - min(b.z, b.w) - wave * (1.2 + level * 9. + stir * 4.);
  }
  // Rounder than a circle at the corners, like Apple's.
  float r = min(m.x, min(b.z, b.w));
  vec2 d = abs(q) - b.zw + r;
  vec2 o = max(d, 0.);
  float k = r > min(b.z, b.w) - 1. ? 2. : 2.4; // pills and circles stay truly round
  float round = pow(pow(o.x, k) + pow(o.y, k), 1. / k);
  return min(max(d.x, d.y), 0.) + round - r;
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
  c *= 1. - mix(.34, .13, paper) * exp(-max(below, 0.) / 15.) * step(0., d);

  if (d < 1.) {
    float e = .75;
    vec2 n = vec2(all(at + vec2(e, 0.)) - d, all(at + vec2(0., e)) - d);
    n /= max(length(n), .0001);
    float deep = max(0., -d);
    float bend = exp(-deep / 9.) * 46. + exp(-deep / 34.) * 12.;
    vec2 to = at - n * bend;
    float soft = smoothstep(0., 20., deep);
    vec3 g = vec3(wallpaper(to - n * bend * .10, soft).r, wallpaper(to, soft).g, wallpaper(to + n * bend * .10, soft).b);

    // Dark themes get a little darker behind white text, the light one a little whiter.
    float edge = exp(-deep / 7.);
    g = mix(mix(g * .66 + .035, g * 1.12, edge), mix(g, vec3(1.), .55), paper);

    // Light comes from the top left and leaves at the bottom right.
    vec2 sun = normalize(vec2(-.5, -.86));
    float facing = dot(n, sun);
    float lip = exp(-deep * deep / 1.1);
    float shine = lip * (.10 + .85 * pow(max(facing, 0.), 2.2) + .38 * pow(max(-facing, 0.), 3.)) + exp(-deep / 9.) * .12 * max(facing, 0.);
    g += shine * mix(vec3(1.), wall[3], .25) * mix(1., .75, paper);
    g -= paper * lip * .09;

    for (int i = 0; i < ${MAX}; i++) {
      if (more[i].y < .5 || box[i].z < 1.) continue;
      // A ball of coloured water: it gathers the light at the side it leaves.
      float in_ = smoothstep(3., -3., shape(at, box[i], more[i]));
      vec2 q = (at - box[i].xy) / box[i].zw;
      float far = min(dot(q, q), 1.);
      float up = dot(q, sun); // 1 where the light comes in
      vec3 deepest = accent * accent * .42 + accent * .10;
      vec3 w = mix(deepest, accent, smoothstep(.85, -.15, up));
      w += (wall[3] * .5 + .5) * pow(max(-up, 0.), 3.) * smoothstep(1., .55, far) * .55;
      w = mix(w, g, .10 + .30 * pow(far, 5.));
      w += .20 * smoothstep(.72, .98, up) * smoothstep(1.02, .8, far);
      vec2 s = q - sun * .60;
      s = vec2(dot(s, vec2(-sun.y, sun.x)), dot(s, sun)); // a window's bent reflection
      s.y += s.x * s.x * .55;
      w += .85 * smoothstep(1., .35, length(s / vec2(.30, .115)));
      w += lip * .30;
      g = mix(g, w, in_);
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
  const U = Object.fromEntries(['size', 'scale', 'time', 'level', 'stir', 'paper', 'wall', 'accent', 'box', 'more'].map((n) => [n, at(n)]));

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

  // Where every shape should be. One without a visible element drains into the drop.
  function look() {
    const seen = new Set();
    for (const node of document.querySelectorAll('[data-glass]')) {
      const r = node.getBoundingClientRect();
      const css = getComputedStyle(node);
      if (!r.width || css.visibility === 'hidden') continue;
      const name = node.dataset.glass;
      seen.add(name);
      const goal = [r.left + r.width / 2, r.top + r.height / 2, r.width / 2, r.height / 2, parseFloat(css.borderTopLeftRadius) || 0];
      let s = shapes.get(name);
      if (!s) {
        if (shapes.size >= MAX) continue;
        const from = shapes.get('drop')?.now ?? [goal[0], goal[1], 0, 0, 0];
        s = { now: calm ? [...goal] : [from[0], from[1], 0, 0, goal[4]], speed: [0, 0, 0, 0, 0], drop: name === 'drop' };
        shapes.set(name, s);
      }
      s.goal = goal;
    }
    const home = shapes.get('drop')?.goal;
    for (const [name, s] of shapes) if (!seen.has(name)) s.goal = [home?.[0] ?? s.now[0], home?.[1] ?? s.now[1], 0, 0, s.now[4]];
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
      more.set([s.now[4], s.drop ? 1 : 0, 0, 0], i * 4);
      i++;
    }
    gl.uniform2f(U.size, innerWidth, innerHeight);
    gl.uniform1f(U.scale, detail);
    gl.uniform1f(U.time, clock);
    gl.uniform1f(U.level, level);
    gl.uniform1f(U.stir, stir);
    gl.uniform1f(U.paper, paint[15]);
    gl.uniform3fv(U.wall, new Float32Array(paint.slice(0, 12)));
    gl.uniform3fv(U.accent, new Float32Array(paint.slice(12, 15)));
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
    setTheme(t) { wantPaint = [...t.wall.flatMap(rgb), ...rgb(t.accent), t.light ? 1 : 0]; paint ??= [...wantPaint]; wake(); },
    // Puts a shape somewhere at once, from where it then springs to its element.
    put(name, x, y, w, h, speed = [0, 0]) {
      shapes.set(name, { now: [x, y, w, h, Math.min(w, h)], speed: [speed[0], speed[1], 0, 0, 0], goal: [x, y, w, h, 0], drop: name === 'drop' });
      wake();
    },
  };
}
