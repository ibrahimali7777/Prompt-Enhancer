const $ = (id) => document.getElementById(id);
const el = $('island');

/* ---------- Island shape ---------- */
let open = false;
let message = '';
let messageTimer;
let hoverTimer;
let dragging = false;
let hovering = false;
let autoHide = false;
let pace = 1; // how long movements take, 1 is normal
let closed = false; // to the background
let covered = false;
let dew = ''; // what Dewdrop shows: '', 'listen', 'note' or 'ask' (see dewdrop.js)

function render() {
  const live = timer.running;
  const state = dew || (open ? 'open' : message ? 'message' : live ? 'live' : 'idle');
  el.dataset.state = state;
  $('message').textContent = message;
  const split = state === 'message' && live;
  $('bubble').classList.toggle('split', split);
  el.classList.toggle('split', split);
  document.body.classList.toggle('live', live);
  document.body.classList.toggle('out', state === 'open' || state === 'message' || dew !== '');
  $('panel').inert = !open;
  watchUsage();
}

function setOpen(value) {
  clearTimeout(hoverTimer);
  if (open === value) return;
  open = value;
  island.panelOpen(open); // other windows glide aside together with it
  if (!open) {
    document.activeElement?.blur();
    // Drawing glass takes a moment, so do it while nothing moves.
    setTimeout(() => { if (!open) lookBehind(60_000); }, 200 + 600 * pace);
    // A fast PC waits longer, so that opening it again soon is as quick as possible.
    rest(document.documentElement.classList.contains('low') ? 5000 : 15_000);
  }
  // Windows that moved aside are no longer behind the glass.
  else if ($('move-aside').checked) setTimeout(() => { if (open) lookBehind(); }, Math.max(420, 750 * pace));
  render();
}

function flash(text, ms = 1400) {
  clearTimeout(messageTimer);
  message = text;
  render();
  messageTimer = setTimeout(() => { message = ''; render(); }, ms);
}

const isTyping = () => document.hasFocus() && document.activeElement?.matches('input:not([type="checkbox"]), textarea');

function leave() {
  clearTimeout(hoverTimer);
  island.setInteractive(false);
  if (!isTyping()) hoverTimer = setTimeout(() => setOpen(false), 280);
}

function enter() {
  island.setInteractive(true);
  clearTimeout(hoverTimer);
  if (open || dew) return;
  // A short delay stops it opening when the mouse only passes by. The glass uses it to
  // look at what is behind right now.
  const looked = $('move-aside').checked ? null : lookBehind(0, true);
  hoverTimer = setTimeout(async () => {
    const turn = hoverTimer;
    if (looked) await Promise.race([looked, new Promise((go) => setTimeout(go, 90))]);
    if (turn === hoverTimer && hovering && !dragging) setOpen(true);
  }, 100);
}

let middle = 0;
let half = 0;
const measure = () => { middle = el.offsetLeft + el.offsetWidth / 2; half = $('panel').offsetWidth / 2; };
window.addEventListener('resize', measure);
island.onCursor((x, y) => {
  if (dragging) return;
  let over = x !== undefined;
  // Asking the page is slow, so while the panel is open its size is enough.
  if (over && open) over = Math.abs(x - middle) <= half && y <= 250;
  else if (over) over = Boolean(document.elementFromPoint(x, y)?.closest('#island, #handle'));
  if (over === hovering) return;
  hovering = over;
  if (over) enter();
  else leave();
});
window.addEventListener('blur', () => { if (!hovering) setOpen(false); });
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') { setOpen(false); island.blur(); }
});
island.onToggle(() => {
  if (dew) return;
  if (open) { setOpen(false); island.blur(); return; }
  showTab('clipboard');
  setOpen(true);
  island.focus();
  $('search').select();
});

// The island slides up and leaves a small notch when another window is right behind
// it, so tabs can be seen, and also after it was closed or when that is chosen in
// Settings.
const tuck = () => document.body.classList.toggle('tucked', covered || autoHide || closed);
island.onCovered((value) => { covered = Boolean(value); tuck(); });
island.onClosed?.((value) => {
  closed = Boolean(value);
  if (closed) setOpen(false);
  $('close').textContent = closed ? 'Bring the pill back' : 'Close, keep running';
  tuck();
});

/* ---------- Glass ---------- */
let lookedAt = -Infinity;
let looking = false;
const PILL = 2.38;
const SQUIRCLE = [45, 4]; // the corner of the big shapes, as in style.css
const PANE = { idle: [108, 30, 15, PILL], live: [152, 30, 15, PILL], message: [168, 30, 15, PILL], listen: [236, 52, 26, 2], note: [400, 52, 26, 2], ask: [420, 178, ...SQUIRCLE] };

// Gives back the memory that starting or drawing needed, once nothing moves any more.
// Never while the mouse is on the island: then it has to react at once.
let restTimer;
function rest(after = 5000) {
  clearTimeout(restTimer);
  restTimer = setTimeout(() => {
    if (hovering || dragging) rest(after);
    else if (!open) island.rest?.();
  }, after);
}

// Redraws the glass when its picture of the desktop is older than `age`.
async function lookBehind(age = 0, panelOnly = false) {
  const low = document.documentElement.classList.contains('low');
  if (low || looking || !island.glass || performance.now() - lookedAt < age) return;
  looking = true;
  try {
    const data = await island.glass();
    const behind = data && await Glass.read(data, window.devicePixelRatio);
    lookedAt = panelOnly ? -Infinity : performance.now(); // the small shapes still need a new look
    if (!behind) { el.classList.remove('lens'); return; }
    const panel = $('panel');
    for (const canvas of el.querySelectorAll(panelOnly ? '[data-for="open"] .glass' : '.glass')) {
      const pane = PANE[canvas.parentElement.dataset.for] ?? [panel.offsetWidth, panel.offsetHeight, ...SQUIRCLE];
      await Glass.draw(canvas, behind, ...pane, 14);
    }
    if (!document.documentElement.classList.contains('low')) el.classList.add('lens');
  } catch (err) {
    console.warn('No glass:', err);
  } finally {
    looking = false;
    rest();
  }
}
island.onDesktop?.(() => lookBehind());

/* ---------- Slide left or right ---------- */
for (const grip of [$('bar'), $('handle')]) grip.addEventListener('pointerdown', (e) => {
  if (e.button !== 0) return;
  dragging = true;
  clearTimeout(hoverTimer);
  el.classList.add('dragging');
  $('bar').setPointerCapture(e.pointerId);
  island.dragStart(e.clientX);
});
$('bar').addEventListener('pointermove', () => { if (dragging) island.dragMove(); });
$('bar').addEventListener('lostpointercapture', () => {
  if (!dragging) return;
  dragging = false;
  island.dragEnd();
  lookBehind().then(() => el.classList.remove('dragging'));
});

/* ---------- Icons that swell under the mouse ---------- */
// Moves a little closer to where things should be on every frame, however long a frame takes.
const closer = (from, to, passed, time) => from + (to - from) * (1 - Math.exp(-passed / time));

// Like a Mac's dock: the nearest icon grows most, and the others move over for it.
// `room` is how far the first icon may move to the left.
function dock(row, grow, reach, room = Infinity) {
  let items = [];
  let rowLeft = 0;
  let mouse = 0; // on the page
  let x = 0; // in the row, following the mouse
  let size = 0; // 0: all small, 1: fully swollen
  let nextX = 0; // each follows a value that follows the real one, so it starts and stops softly
  let nextSize = 0;
  let rest;
  let inside = false;
  let frame = 0;
  let last = 0;
  row.classList.add('dock');

  // Places are read once, because reading them between changes is slow.
  function look() {
    items = [...row.children].map((item) => {
      const tile = item.querySelector('.app');
      return { item, art: tile ?? item, small: tile ? item.offsetWidth / tile.offsetWidth : 1, left: item.offsetLeft, width: item.offsetWidth };
    });
    rowLeft = 0;
    for (let node = row; node; node = node.offsetParent) rowLeft += node.offsetLeft;
  }

  function step(time) {
    const passed = last ? Math.min(40, time - last) : 16;
    last = time;
    const target = mouse - rowLeft + row.scrollLeft;
    const full = inside ? 1 : 0;
    nextX = closer(nextX, target, passed, 22);
    x = closer(x, nextX, passed, 22);
    nextSize = closer(nextSize, full, passed, 45);
    size = closer(size, nextSize, passed, 45);
    const still = Math.abs(x - target) < 0.05 && Math.abs(size - full) < 0.002 && Math.abs(nextSize - full) < 0.002;
    if (still) size = nextSize = full;
    const sizes = items.map(({ left, width }) => 1 + size * grow * Math.cos((Math.min(1, Math.abs(x - left - width / 2) / reach) * Math.PI) / 2) ** 2);
    // The spot under the mouse stays where it is.
    let shift = 0;
    items.forEach(({ left, width }, i) => { shift -= width * (sizes[i] - 1) * Math.min(1, Math.max(0, (x - left) / width)); });
    shift = Math.max(shift, -room);
    items.forEach(({ art, small, width }, i) => {
      art.style.transform = size ? `translateX(${shift.toFixed(3)}px) scale(${(sizes[i] * small).toFixed(5)})` : '';
      shift += width * (sizes[i] - 1);
    });
    frame = still ? 0 : requestAnimationFrame(step);
    // Drawing them again takes a moment, so only do it once the mouse has clearly stopped.
    if (still) rest = setTimeout(() => row.classList.remove('moving'), 400);
  }

  function go() {
    if (frame || document.documentElement.classList.contains('low')) return;
    clearTimeout(rest);
    row.classList.add('moving');
    last = 0;
    frame = requestAnimationFrame(step);
  }

  row.addEventListener('pointermove', (e) => {
    mouse = e.clientX;
    if (!inside || items[0]?.item.parentNode !== row) {
      look();
      if (!size) x = nextX = mouse - rowLeft + row.scrollLeft;
    }
    inside = true;
    go();
  });
  row.addEventListener('pointerleave', () => { inside = false; go(); });
  row.addEventListener('scroll', () => { if (inside) go(); }, { passive: true });
}

// Makes each step of the mouse wheel glide instead of jump. `side` is the way it scrolls.
function glide(box, side) {
  const [length, shown] = side === 'scrollLeft' ? ['scrollWidth', 'clientWidth'] : ['scrollHeight', 'clientHeight'];
  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  let target = 0;
  let at = 0;
  let frame = 0;
  let last = 0;
  const step = (time) => {
    frame = 0;
    if (Math.abs(box[side] - at) > 2) return; // something else has scrolled it
    at = closer(at, target, last ? Math.min(40, time - last) : 16, 70);
    last = time;
    if (Math.abs(target - at) < 0.5) at = target;
    box[side] = at;
    if (at !== target) frame = requestAnimationFrame(step);
  };
  box.addEventListener('wheel', (e) => {
    // Touchpads send many small steps, which are smooth already.
    if (e.ctrlKey || (side === 'scrollTop' && (calm.matches || Math.abs(e.deltaY) < 40))) return;
    e.preventDefault();
    if (!frame) { target = at = box[side]; last = 0; }
    target = Math.min(box[length] - box[shown], Math.max(0, target + (e.deltaY || e.deltaX)));
    if (!frame && target !== at) frame = requestAnimationFrame(step);
  }, { passive: false });
}
for (const id of ['list', 'ai-sessions', 'chat-log', 'settings']) glide($(id), 'scrollTop');
dock(document.querySelector('nav'), 0.55, 62, 9);

/* ---------- Tabs ---------- */
const tabs = [...document.querySelectorAll('[role="tab"]')];
let tabNow;
const homePages = ['overview', 'note', 'timer'];
function showTab(name) {
  for (const tab of tabs) {
    tab.setAttribute('aria-selected', tab.dataset.tab === name || Boolean(tab.dataset.also?.split(' ').includes(name)));
    $(tab.dataset.tab).hidden = tab.dataset.tab !== name;
  }
  $('chips').hidden = !homePages.includes(name);
  tabNow = name;
  watchUsage();
  if (name === 'chat' || name === 'ai') findClaude().then(() => { if (name === 'ai') showUsage(); });
}
for (const tab of tabs) tab.addEventListener('click', () => showTab(tab.dataset.tab));
$('to-folders').addEventListener('click', () => showTab('folders'));

function refresh() {
  refreshList();
  refreshFolders();
}

/* ---------- Clipboard ---------- */
const ICONS = {
  pin: 'M5.5 2h5l-.6 4.2L12 8.5H4l2.1-2.3zM8 8.5V14',
  remove: 'M4 4l8 8M12 4l-8 8',
};
let searchCount = 0;

function make(tag, className, text) {
  const node = document.createElement(tag);
  node.className = className;
  if (text !== undefined) node.textContent = text; // never run as HTML
  return node;
}

function iconButton(kind, label, onClick) {
  const button = make('button', 'small');
  button.title = label;
  button.setAttribute('aria-label', label);
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 16 16');
  const shape = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  shape.setAttribute('d', ICONS[kind]);
  svg.append(shape);
  button.append(svg);
  button.addEventListener('click', onClick);
  return button;
}

function copyRow(item) {
  const row = make('li', '');
  const text = make('button', 'text', item.preview);
  text.addEventListener('click', async () => {
    if (!(await island.copy(item.id))) return;
    setOpen(false);
    flash('Copied');
    island.blur();
    setTimeout(refreshList, 600); // it is the newest now
  });
  row.append(text);
  return row;
}

async function refreshList() {
  const turn = ++searchCount;
  const query = $('search').value;
  const [items, all] = await Promise.all([island.search(query), island.search('')]);
  if (turn !== searchCount) return; // a newer search has started
  $('list').replaceChildren(...items.map((item) => {
    const row = copyRow(item);
    const pin = iconButton('pin', item.pinned ? 'Unpin' : 'Pin', async () => { await island.pin(item.id); refreshList(); });
    pin.classList.toggle('pinned', item.pinned);
    row.append(pin, iconButton('remove', 'Remove', async () => { await island.remove(item.id); refreshList(); }));
    return row;
  }));
  $('empty').hidden = items.length > 0;
  $('empty').textContent = query.trim() ? 'Nothing matches your search.' : 'Copy some text and it will appear here.';
  // Ids do not follow time once something is copied again, so use the list's own order.
  $('recent-list').replaceChildren(...all.slice(0, 3).map(copyRow));
  $('recent-empty').hidden = all.length > 0;
}

$('list').classList.add('copies');
$('recent-list').classList.add('copies');
$('search').addEventListener('input', refreshList);
$('clear').addEventListener('click', async () => { await island.clear(); refreshList(); });
// The lists are kept ready, so opening the panel has nothing to build.
island.onCopied(() => { flash('Copied'); if (open) refreshList(); else setTimeout(refreshList, 600); });

/* ---------- Folders ---------- */
async function refreshFolders() {
  const query = $('folder-search').value.trim().toLowerCase();
  const names = await island.folders();
  const shown = names.map((name, index) => ({ name, index })).filter((f) => f.name.toLowerCase().includes(query));
  $('folder-list').replaceChildren(...shown.map(({ name, index }) => {
    const item = make('li', '');
    const button = make('button', 'open-folder');
    const art = make('span', 'folder');
    art.append(make('i', ''));
    button.append(art, make('span', 'name', name));
    button.addEventListener('click', async () => {
      if (await island.openFolder(index)) setOpen(false);
      else flash('Not found');
    });
    item.append(button, iconButton('remove', `Remove ${name} from the island`, async () => { await island.removeFolder(index); refreshFolders(); }));
    return item;
  }));
  $('folder-empty').hidden = shown.length > 0;
  $('folder-empty').textContent = query ? 'No folder matches your search.' : 'Add a folder to open it from here.';
}
$('folder-search').addEventListener('input', refreshFolders);
$('add-folder').addEventListener('click', async () => {
  if (!(await island.addFolder())) return;
  showTab('folders');
  setOpen(true);
  refreshFolders();
});
dock($('folder-list'), 0.2, 130);
glide($('folder-list'), 'scrollLeft');

/* ---------- Claude Code and Codex ---------- */
let usageTimer;
let toolNow = '';
let tools = [];

const short = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(2)} M` : n >= 1e3 ? `${(n / 1e3).toFixed(1)} k` : String(n));
const many = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const duration = (seconds) => {
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} min`;
  if (minutes < 24 * 60) return `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
  return `${Math.floor(minutes / 1440)} d ${Math.floor((minutes % 1440) / 60)} h`;
};

function bar(percent, className = '') {
  const track = make('span', `track ${className}`);
  const fill = make('i', '');
  fill.style.width = `${percent}%`;
  track.append(fill);
  return track;
}

function sessionRow(s) {
  const row = make('li', s.working ? 'working' : '');
  const words = make('div', 'words');
  const parts = [s.working && s.activity ? s.activity : s.project !== s.title && s.project, `${short(s.tokens)} tokens`];
  words.append(make('b', '', s.title), make('small', '', parts.filter(Boolean).join(' · ')));
  if (s.total) {
    const steps = bar((s.done / s.total) * 100, 'steps');
    steps.title = `${s.done} of ${many(s.total, 'step')} done`;
    words.append(steps);
  }
  const now = make('div', 'now');
  now.append(make('span', '', s.working ? 'working' : 'idle'),
    make('small', '', s.working ? duration(s.minutes * 60) : `${duration(s.ago)} ago`));
  row.append(words, now);
  return row;
}

function meter(name, value, percentLeft, note) {
  const item = make('div', 'meter');
  const line = make('div', 'line');
  const words = make('span', '', name);
  if (note) words.append(make('small', '', note));
  line.append(words, make('b', '', value));
  item.append(line);
  if (percentLeft !== null) item.append(bar(percentLeft, percentLeft < 15 ? 'little' : ''));
  return item;
}

function limitMeter(l) {
  const name = l.minutes >= 1440 ? (l.minutes === 10080 ? 'Weekly' : `${Math.round(l.minutes / 1440)} days`) : 'Session';
  const wait = l.resets - Date.now() / 1000;
  const left = Math.round(100 - l.percent);
  const item = meter(name, `${left}% left`, left, wait > 0 ? `↻ ${duration(wait)}` : '');
  item.title = wait > 0 ? `Resets in ${duration(wait)}` : 'Not used since the reset';
  return item;
}

// The little Claude Code figure, drawn as one strip of pictures that slides along in
// steps, so nothing has to be drawn again while it moves.
const BODY = ['..#########..', '..#########..', '..##o###o##..', '#############', '#############', '..#########..', '..#########..', '..#.#...#.#..', '..#.#...#.#..'];
const row = (i, text) => (pose) => pose.map((line, n) => (n === i ? text : line));
const lower = (pose) => ['.............', ...pose.slice(0, 8)]; // the knees bend
const leftUp = (pose) => row(4, '..###########')(pose);
const rightUp = (pose) => row(4, '###########..')(pose);
const asleep = row(2, '..##-###-##..');
const POSES = {
  working: [BODY, leftUp(lower(BODY)), BODY, rightUp(lower(BODY))],
  asleep: [asleep(BODY), lower(asleep(BODY))],
  hello: [BODY, row(2, '..##o###o##.#')(row(3, '#############')(row(4, '###########..')(BODY)))],
};
function figure(place, name) {
  if (place.dataset.pose === name) return;
  place.dataset.pose = name;
  const NS = 'http://www.w3.org/2000/svg';
  const strip = document.createElementNS(NS, 'svg');
  const poses = POSES[name];
  strip.setAttribute('viewBox', `0 0 ${poses.length * 13} 9`);
  strip.style.width = `${poses.length * 100}%`;
  const part = (x, y, w, h, color) => {
    const box = document.createElementNS(NS, 'rect');
    for (const [key, value] of Object.entries({ x, y, width: w, height: h, fill: color })) box.setAttribute(key, value);
    strip.append(box);
  };
  poses.forEach((pose, p) => pose.forEach((line, y) => {
    for (const run of line.matchAll(/[^.]+/g)) part(p * 13 + run.index, y, run[0].length, 1.03, 'var(--skin)');
    for (const eye of line.matchAll(/[o-]/g)) part(p * 13 + eye.index, eye[0] === 'o' ? y - 0.2 : y + 0.6, 1, eye[0] === 'o' ? 1.4 : 0.35, '#2a120b');
  }));
  place.replaceChildren(strip);
}
figure(document.querySelector('.hello'), 'hello');

const hourText = (n, ago) => `${short(n)} tokens, ${ago ? `${ago} h ago` : 'this hour'}`;

function showUsage() {
  const tool = tools.find((t) => t.name === toolNow) ?? tools[0];
  const isClaude = !tool || tool.name === 'Claude Code';
  const busy = tool?.sessions.filter((s) => s.working).length ?? 0;
  $('ai-tools').replaceChildren(...(tools.length ? tools : [{ name: 'Claude Code' }]).map((t) => {
    const button = make('button', '', t.name);
    button.setAttribute('aria-pressed', !tool || t === tool);
    button.addEventListener('click', () => { toolNow = t.name; showUsage(); });
    return button;
  }));
  $('limits').dataset.tool = isClaude ? 'claude' : 'codex';
  $('stage').classList.toggle('busy', busy > 0);
  figure($('stage').querySelector('.figure'), busy ? 'working' : 'asleep');
  const status = busy ? `Working on ${many(busy, 'task')}` : 'Resting';
  $('ai-now').textContent = status;
  const limits = tool?.limits ?? [];
  const tokens = [meter('Last 5 hours', `${short(tool?.five ?? 0)} tokens`, null), meter('Last 7 days', `${short(tool?.week ?? 0)} tokens`, null)];
  $('ai-limits').replaceChildren(...(limits.length ? limits.map(limitMeter) : tokens));
  $('check-limits').hidden = !isClaude || !chatReady;
  limitsButton(limits.length > 0);
  $('ai-count').textContent = tool ? `${tool.sessions.length} today` : '';
  $('ai-empty').hidden = Boolean(tool?.sessions.length);
  $('ai-empty').textContent = tool ? 'No sessions in the last 24 hours.' : 'Use Claude Code or Codex on this PC and its sessions appear here.';
  $('ai-sessions').replaceChildren(...(tool?.sessions ?? []).map(sessionRow));
  const hours = tool?.hours ?? [];
  const most = Math.max(1, ...hours);
  $('ai-hours').hidden = !hours.length;
  $('ai-hours').setAttribute('aria-label', `Tokens in each of the last 24 hours. Now: ${short(hours.at(-1) ?? 0)}. Most in one hour: ${short(most)}.`);
  $('ai-hours').replaceChildren(...hours.map((n, i) => {
    const column = make('span', '');
    const fill = make('i', n ? '' : 'none');
    fill.style.height = `${n ? Math.max(14, (n / most) * 100) : 7}%`;
    column.append(fill);
    const ago = 23 - i;
    column.addEventListener('pointerenter', () => { $('ai-now').textContent = hourText(n, ago); });
    column.addEventListener('pointerleave', () => { $('ai-now').textContent = status; });
    return column;
  }));
}

// Once the limits are known, there is only room for a small round button.
function limitsButton(again) {
  const button = $('check-limits');
  const text = again ? 'Check again' : 'Check my limits';
  button.classList.toggle('again', again);
  button.textContent = again ? '↻' : text;
  button.ariaLabel = text;
  button.title = `${text}. Sends one tiny message with Claude Code on this PC`;
}

// The logs are only read while this page is on screen.
function watchUsage() {
  const wanted = open && tabNow === 'ai';
  if (!wanted) { clearTimeout(usageTimer); usageTimer = 0; return; }
  if (usageTimer) return;
  usageTimer = -1;
  readUsage();
}
async function readUsage() {
  try {
    const news = await island.usage();
    // Rebuilding the page would disturb scrolling, so only do it for real news.
    if (JSON.stringify(news) !== JSON.stringify(tools)) { tools = news; showUsage(); }
  } catch (err) { console.warn(err); }
  if (usageTimer) usageTimer = setTimeout(readUsage, 5000);
}
$('check-limits').addEventListener('click', async () => {
  $('check-limits').disabled = true;
  if (!$('check-limits').classList.contains('again')) $('check-limits').textContent = 'Checking…';
  const problem = await island.checkLimits();
  $('check-limits').disabled = false;
  if (problem) flash(problem, 3000);
  tools = await island.usage();
  showUsage();
});

/* ---------- Chat ---------- */
// Runs the Claude Code that is installed on this PC, which signs in by itself.
let chatReady = false;
let answer = null; // the reply being written

const chatInfo = () => {
  $('chat-info').textContent = chatReady ? 'Uses Claude Code on this PC and your own plan. It cannot open files here.'
    : 'Chat needs Claude Code on this PC. Install it, sign in once by running "claude" in a terminal, then come back.';
  $('chat-ideas').hidden = $('chat-form').hidden = !chatReady;
  $('open-claude').hidden = chatReady;
};

async function findClaude() {
  if (!chatReady && island.chatReady) chatReady = await island.chatReady();
  chatInfo();
}

function chatButtons() {
  $('chat-start').hidden = Boolean($('chat-log').childElementCount);
  $('chat-new').hidden = !$('chat-log').childElementCount;
  $('chat-send').classList.toggle('stop', Boolean(answer));
  $('chat-send').title = answer ? 'Stop' : 'Send';
  $('chat-send').setAttribute('aria-label', answer ? 'Stop' : 'Send');
}

function ask(text, copied = false) {
  if (answer || !text.trim()) return;
  $('chat-log').append(make('div', 'mine', copied ? `${text}\n(the text I copied last)` : text));
  const box = make('div', 'theirs waiting');
  const words = make('p', '');
  box.append(words);
  answer = { box, words };
  $('chat-log').append(box);
  $('chat-log').scrollTop = 1e6;
  chatButtons();
  island.ask(text, copied, $('chat-log').childElementCount === 2);
}

function finishAnswer(problem) {
  const { box, words } = answer;
  answer = null;
  box.classList.remove('waiting');
  if (problem) {
    box.classList.add('problem');
    words.textContent += `${words.textContent ? '\n\n' : ''}${problem}`;
  } else {
    const copy = make('button', 'copy-answer', 'Copy');
    copy.addEventListener('click', async () => { await island.copyText(words.textContent); copy.textContent = 'Copied'; });
    box.append(copy);
  }
  $('chat-log').scrollTop = 1e6;
  chatButtons();
  if (!open && !problem) flash('Claude replied', 3000);
}

island.onChat?.((event) => {
  if (!answer) return;
  if (event.text) {
    const log = $('chat-log');
    const atEnd = log.scrollHeight - log.scrollTop - log.clientHeight < 30;
    answer.box.classList.remove('waiting');
    answer.words.append(event.text); // as text, never run as HTML
    if (atEnd) log.scrollTop = 1e6;
  }
  if (event.done) finishAnswer(event.problem);
});
$('chat-form').addEventListener('submit', (e) => {
  e.preventDefault();
  if (answer) { island.stopChat(); return; }
  ask($('chat-text').value);
  $('chat-text').value = '';
});
$('chat-new').addEventListener('click', () => {
  if (answer) island.stopChat();
  answer = null;
  $('chat-log').replaceChildren();
  chatButtons();
});
for (const button of document.querySelectorAll('[data-ask]')) button.addEventListener('click', () => ask(button.dataset.ask, true));
$('open-claude').addEventListener('click', () => island.openClaude());

/* ---------- Music and battery ---------- */
$('media').hidden = !island.media;
for (const button of document.querySelectorAll('[data-media]')) {
  button.addEventListener('click', () => island.media(button.dataset.media));
}
navigator.getBattery?.().then((battery) => {
  const show = () => {
    // A desktop PC without a battery reports a full one that is always charging.
    $('battery').hidden = battery.charging && battery.level === 1 && battery.chargingTime === 0;
    $('battery').textContent = `${Math.round(battery.level * 100)}%`;
    $('battery').classList.toggle('charging', battery.charging);
    $('battery').title = battery.charging ? 'Charging' : 'Battery';
  };
  show();
  for (const change of ['levelchange', 'chargingchange', 'chargingtimechange']) battery.addEventListener(change, show);
}).catch(() => {});

/* ---------- Settings ---------- */
function showPower(power) {
  const low = power === 'low';
  document.documentElement.classList.toggle('low', low);
  for (const b of document.querySelectorAll('[data-power]')) b.setAttribute('aria-pressed', b.dataset.power === power);
  if (low) for (const canvas of el.querySelectorAll('.glass')) canvas.width = canvas.height = 0; // give the memory back
  else lookBehind();
}
for (const button of document.querySelectorAll('[data-power]')) {
  button.addEventListener('click', () => { showPower(button.dataset.power); island.setPower(button.dataset.power); });
}
const PACES = { slow: 1.7, normal: 1, fast: 0.55, off: 0 };
function showPace(name) {
  pace = PACES[name] ?? 1;
  document.documentElement.style.setProperty('--pace', pace);
  document.documentElement.classList.toggle('still', !pace);
  for (const b of document.querySelectorAll('[data-pace]')) b.setAttribute('aria-pressed', b.dataset.pace === name);
}
for (const button of document.querySelectorAll('[data-pace]')) {
  button.addEventListener('click', () => { showPace(button.dataset.pace); island.setPace?.(button.dataset.pace); });
}
$('auto-hide').addEventListener('change', () => { autoHide = $('auto-hide').checked; tuck(); island.setAutoHide(autoHide); });
$('startup').addEventListener('change', () => island.setStartup($('startup').checked));
$('recording').addEventListener('change', () => island.pause(!$('recording').checked));
$('keep-clear').addEventListener('change', () => island.setKeepClear($('keep-clear').checked));
$('move-aside').addEventListener('change', () => island.setMoveAside($('move-aside').checked));
$('centre').addEventListener('click', () => island.centre());
$('close').addEventListener('click', () => {
  saveNote();
  if (!island.hide) { island.quit(); return; }
  if (closed) { island.show(); return; }
  island.hide();
  flash('In background', 1300);
});

/* ---------- Note ---------- */
let noteTimer;
function saveNote() {
  if (!noteTimer) return;
  clearTimeout(noteTimer);
  noteTimer = null;
  island.saveNote($('note-text').value);
}
$('note-text').addEventListener('input', () => { clearTimeout(noteTimer); noteTimer = setTimeout(saveNote, 400); });
window.addEventListener('pagehide', saveNote);

/* ---------- Timer ---------- */
const timer = { total: 25 * 60_000, left: 25 * 60_000, endsAt: 0, running: false };

function renderTimer() {
  const seconds = Math.ceil(timer.left / 1000);
  const text = `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
  $('timer-time').textContent = text;
  $('live-time').textContent = text;
  $('focus-time').textContent = text;
  const action = timer.running ? 'Pause' : timer.left < timer.total ? 'Resume' : 'Start';
  $('timer-go').textContent = action;
  $('focus-go').textContent = action;
  $('timer-bar').firstChild.style.transform = `scaleX(${timer.left / timer.total})`;
  for (const ring of document.querySelectorAll('.progress')) {
    ring.style.strokeDashoffset = 100 - (timer.left / timer.total) * 100;
  }
}

function resetTimer(ms = timer.total) {
  Object.assign(timer, { total: ms, left: ms, running: false });
  renderTimer();
  render();
}

function chime() {
  const audio = new AudioContext();
  [660, 880].forEach((pitch, i) => {
    const tone = audio.createOscillator();
    const volume = audio.createGain();
    const start = audio.currentTime + i * 0.22;
    tone.frequency.value = pitch;
    volume.gain.setValueAtTime(0.15, start);
    volume.gain.exponentialRampToValueAtTime(0.001, start + 0.5);
    tone.connect(volume).connect(audio.destination);
    tone.start(start);
    tone.stop(start + 0.5);
    if (i === 1) tone.onended = () => audio.close();
  });
}

function tick() {
  const now = new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  if ($('clock').textContent !== now) $('clock').textContent = now;
  if (!timer.running) return;
  timer.left = Math.max(0, timer.endsAt - Date.now());
  if (timer.left > 0) return renderTimer();
  resetTimer();
  flash("Time's up", 6000);
  chime();
}

function toggleTimer() {
  if (timer.running) timer.left = Math.max(0, timer.endsAt - Date.now());
  else timer.endsAt = Date.now() + timer.left;
  timer.running = !timer.running;
  renderTimer();
  render();
}
$('timer-go').addEventListener('click', toggleTimer);
$('focus-go').addEventListener('click', toggleTimer);
$('timer-reset').addEventListener('click', () => resetTimer());
for (const button of document.querySelectorAll('[data-minutes]')) {
  button.addEventListener('click', () => {
    document.querySelector('.chosen')?.classList.remove('chosen');
    button.classList.add('chosen');
    resetTimer(button.dataset.minutes * 60_000);
  });
}

/* ---------- Start ---------- */
showTab('overview');
island.state().then((state) => {
  $('note-text').value = state.note;
  $('recording').checked = !state.paused;
  $('keep-clear').checked = state.keepClear;
  $('move-aside').checked = state.moveAside;
  $('auto-hide').checked = autoHide = Boolean(state.autoHide);
  $('startup').checked = state.startup;
  $('startup-row').hidden = !island.setStartup;
  $('auto-hide-row').hidden = !island.setAutoHide;
  if (!island.hide) $('close').textContent = 'Quit';
  tuck();
  // Until something is chosen, a PC with little memory gets the light version.
  const small = (navigator.deviceMemory ?? 8) <= 4 || navigator.hardwareConcurrency <= 2;
  showPace(state.pace ?? 'normal');
  if (!state.power) island.setPower(small ? 'low' : 'high');
  showPower(state.power ?? (small ? 'low' : 'high'));
  setTimeout(() => { if (!open) island.panelOpen(false); }, 3000); // give back what starting needed
});
renderTimer();
render();
measure();
refresh();
rest();
tick();
setInterval(tick, 250);
