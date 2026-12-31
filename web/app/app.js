import { createLiquid } from './liquid.js';
import { THEMES } from './themes.js';
import { record } from './voice.js';
import { TARGETS, STYLES, enhance, checkKey, handOver } from './engine.js';

const $ = (id) => document.getElementById(id);
const root = document.documentElement;
const app = $('app');
const native = window.DewdropApp ?? null; // only inside the Android app

// ---------- What stays on this device ----------

const store = {
  get(name, other) { try { return JSON.parse(localStorage.getItem(`dewdrop.${name}`)) ?? other; } catch { return other; } },
  set(name, value) { try { localStorage.setItem(`dewdrop.${name}`, JSON.stringify(value)); } catch { /* private window: forget at the end */ } },
};
let key = store.get('key', '');
let target = store.get('target', 'chatgpt');
let style = store.get('style', 'auto');
let theme = store.get('theme', 'light');
let recent = store.get('recent', []);
if (!(target in TARGETS)) target = 'chatgpt';
if (!(style in STYLES)) style = 'auto';
if (!(theme in THEMES)) theme = 'light';

// ---------- Look ----------

const liquid = createLiquid($('liquid'));
if (!liquid) root.classList.add('plain');
const wake = () => liquid?.wake();

const sky = (t) => t.silk ? `linear-gradient(150deg, ${t.sky[0]}, ${t.sky[1]} 45%, ${t.sky[2]} 80%, ${t.sky[3]})` : `linear-gradient(${t.sky[0]}, ${t.sky[1]} 18%, ${t.sky[2]} 42%, ${t.sky[3]} 92%)`;

function setTheme(name, from) {
  theme = name;
  store.set('theme', name);
  const t = THEMES[name];
  root.style.setProperty('--accent', t.accent);
  root.style.setProperty('--ink', t.text);
  root.style.setProperty('--soft', t.soft);
  root.style.setProperty('--on', t.on ?? '#ffffff');
  root.classList.toggle('dark', Boolean(t.dark));
  root.style.setProperty('--sky', sky(t));
  document.querySelector('meta[name=theme-color]').content = t.sky[0];
  for (const b of document.querySelectorAll('.theme')) b.setAttribute('aria-checked', b.dataset.theme === name);
  liquid?.setTheme(t, from);
  native?.dark?.(Boolean(t.dark)); // the phone's clock and buttons
}

function setCalm(on) {
  root.classList.toggle('calm', on);
  $('calm').checked = on;
  liquid?.setCalm(on);
}

for (const place of document.querySelectorAll('.themes')) {
  place.setAttribute('role', 'radiogroup');
  place.setAttribute('aria-label', 'Theme');
  for (const [name, t] of Object.entries(THEMES)) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'theme';
    b.dataset.theme = name;
    b.setAttribute('role', 'radio');
    const swatch = document.createElement('i');
    const light = ([c, strong], at) => `radial-gradient(circle at ${at}, ${c}${Math.round(strong * 255).toString(16).padStart(2, '0')}, transparent 60%)`;
    const places = t.aurora ? ['70% 45%', '10% 25%', '100% 0'] : ['90% 10%', '0 50%', '100% 100%'];
    swatch.style.background = [...t.glow.map((g, i) => light(g, places[i])), sky(t)].join(', ');
    const drop = document.createElement('u');
    drop.style.background = `linear-gradient(150deg, ${t.accent} 30%, ${t.other})`;
    swatch.append(drop);
    b.append(swatch, t.name);
    b.onclick = () => { // the new colours pour out of the little drop that was tapped
      const r = drop.getBoundingClientRect();
      setTheme(name, [r.left + r.width / 2, r.top + r.height / 2]);
      b.scrollIntoView({ block: 'nearest', inline: 'center', behavior: root.classList.contains('calm') ? 'auto' : 'smooth' });
    };
    place.append(b);
  }
}

// ---------- Island ----------

let resting = 'Dewdrop';
let sayTimer;
function say(text, ms) {
  clearTimeout(sayTimer);
  if (!ms) resting = text;
  if ($('say').textContent !== text) {
    $('say').textContent = text;
    $('say').classList.remove('new');
    void $('say').offsetWidth;
    $('say').classList.add('new');
  }
  if (ms) sayTimer = setTimeout(() => say(resting), ms);
  wake();
}

const bars = [...document.querySelectorAll('.waves i')];
let nextRing = 0;
function hear(level) { // a loud voice makes rings around the drop
  liquid?.setLevel(level);
  if (level > 0.3 && performance.now() > nextRing) { nextRing = performance.now() + 380; liquid?.ripple('drop', 0.4 + level * 0.6); }
  bars.forEach((bar, i) => bar.style.setProperty('--v', String(Math.min(1, 0.18 + level * [0.7, 1.2, 1, 0.6][i] * (0.75 + Math.random() * 0.5)))));
}

// ---------- The four states: idle, listening, thinking, ready ----------

let state = 'idle';
let recording = null;
let job = 0; // counts up, so a late answer to a cancelled wish is dropped
let editable = Boolean(native?.canReplace?.()); // started from selected text in another app

// One picture turns into the next.
function icon(node, name) {
  const use = node.querySelector('use');
  if (use.getAttribute('href') === `#i-${name}`) return;
  use.setAttribute('href', `#i-${name}`);
  if (!root.classList.contains('calm')) {
    use.parentNode.animate([{ transform: 'scale(.3) rotate(-50deg)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 420, easing: 'cubic-bezier(.2, 1.4, .4, 1)' });
  }
}

// Every glass button answers a tap: the glass wobbles and its picture moves once.
document.addEventListener('pointerdown', (e) => {
  const button = e.target.closest('button');
  const glass = button?.dataset.glass ?? button?.querySelector('[data-glass]')?.dataset.glass;
  if (glass) liquid?.tap(glass);
  else if (!e.target.closest('button, a, input, textarea, label, #prompt, #sheet, [data-glass]')) liquid?.ripple([e.clientX, e.clientY]);
});
document.addEventListener('click', (e) => {
  const button = e.target.closest('button');
  const picture = button?.querySelector('use')?.getAttribute('href').slice(3);
  if (!picture) return;
  button.classList.remove('tapped');
  void button.offsetWidth;
  button.dataset.picture = picture;
  button.classList.add('tapped');
}, true);

function show(next) {
  state = next;
  app.dataset.state = next;
  const busy = next === 'listening' || next === 'thinking';
  const card = $('prompt').textContent !== '';
  $('hello').hidden = card;
  $('card').hidden = !card;
  liquid?.setStir(next === 'thinking');
  $('text').placeholder = next === 'listening' ? 'Listening' : card ? 'Change something' : 'Or type it';
  const typed = $('text').value.trim() !== '';
  const [dropIcon, dropName] =
    next === 'listening' ? ['stop', 'Done']
    : next === 'thinking' ? ['new', 'Cancel']
    : typed ? ['go', card ? 'Change it' : 'Enhance']
    : !card ? ['mic', 'Speak']
    : editable ? ['back', 'Put it back']
    : ['open', `Open ${TARGETS[target].name}`];
  icon($('drop'), dropIcon);
  $('drop').lastElementChild.textContent = dropName;
  icon($('left'), card ? 'new' : 'style');
  $('left').lastElementChild.textContent = card ? 'Discard' : style === 'auto' ? 'Style' : STYLES[style];
  icon($('right'), next === 'listening' ? 'new' : card ? 'copy' : 'recent');
  $('right').lastElementChild.textContent = next === 'listening' ? 'Cancel' : card ? 'Copy' : 'Recent';
  if (!busy) say(card ? 'Is this okay?' : 'Dewdrop');
  wake();
}

function pour(prompt, heard) {
  $('prompt').textContent = prompt;
  $('heard').textContent = heard ? `“${heard}”` : '';
  $('prompt').scrollTop = 0;
  $('prompt').classList.remove('new');
  void $('prompt').offsetWidth;
  $('prompt').classList.add('new');
}

function setTarget(name) {
  target = name;
  store.set('target', name);
  const before = $('targets').querySelector('[aria-checked=true]');
  for (const b of $('targets').children) b.setAttribute('aria-checked', b.dataset.target === name);
  const now = $('targets').querySelector('[aria-checked=true]');
  if (before && before !== now && now.offsetWidth && !root.classList.contains('calm')) { // its pill glides over
    now.animate({ transform: [`translateX(${before.offsetLeft - now.offsetLeft}px) scaleX(${before.offsetWidth / now.offsetWidth})`, 'none'] }, { duration: 460, easing: 'cubic-bezier(.3, 1.25, .4, 1)', pseudoElement: '::before' });
  }
  now?.scrollIntoView({ block: 'nearest', inline: 'center', behavior: root.classList.contains('calm') ? 'auto' : 'smooth' });
}

async function work(input) {
  if (!key) { openSheet('settings'); say('Add your key first', 2600); return; }
  const mine = ++job;
  const current = $('prompt').textContent.trim();
  show('thinking');
  if (input.text) liquid?.fly('tray', 'drop'); // the drop takes the words in
  say('Thinking');
  try {
    const answer = await enhance({ ...input, style, target, current }, key);
    if (mine !== job) return;
    if (answer.target) setTarget(answer.target);
    if (answer.action === 'prompt') {
      $('text').value = '';
      fitText();
      pour(answer.prompt, answer.heard);
      remember(answer.prompt);
      navigator.vibrate?.(12);
      show('ready');
      liquid?.ripple('drop');
    } else if (answer.action === 'send') { show('ready'); send(true); } else if (answer.action === 'cancel') discard();
    else { show(current ? 'ready' : 'idle'); say('I did not catch that', 2600); }
  } catch (err) {
    if (mine !== job) return;
    show(current ? 'ready' : 'idle');
    say(err.message, 4200);
  }
}

async function listen() {
  if (!key) { openSheet('settings'); say('Add your key first', 2600); return; }
  const mine = ++job;
  $('text').blur();
  show('listening');
  say('Listening');
  recording = record(hear);
  try {
    const sound = await recording.result;
    recording = null;
    if (mine !== job) return;
    if (sound) work({ sound }); else { back(); say('I heard nothing', 2200); }
  } catch (err) {
    recording = null;
    hear(0);
    if (mine === job) { back(); say(err.message, 4200); }
  }
}

function back() { show($('prompt').textContent ? 'ready' : 'idle'); }
function stopAll() { job++; recording?.cancel(); recording = null; hear(0); back(); }
function discard() { job++; pour('', ''); $('text').value = ''; fitText(); show('idle'); }

async function copy(text) {
  if (native?.copy) { native.copy(text); return true; }
  try { await navigator.clipboard.writeText(text); return true; } catch { return false; }
}

// Nothing leaves without this: the person pressed the drop, or said yes to the prompt.
function send(spoken) {
  const prompt = $('prompt').textContent.trim();
  if (editable) { native.replace(prompt); return; }
  const go = handOver(target, prompt);
  copy(prompt).then((copied) => say(go.filled ? 'Opening' : copied ? 'Copied. Paste it there' : 'Copy it first', 3200));
  liquid?.fly('drop', 'island', 46);
  if (native?.open) { setTimeout(() => native.open(go.url), liquid && !root.classList.contains('calm') ? 420 : 0); return; }
  if (spoken) { location.href = go.url; return; } // browsers only open new tabs after a tap
  const link = Object.assign(document.createElement('a'), { href: go.url, target: '_blank', rel: 'noopener' });
  link.click();
}

// ---------- Buttons ----------

$('drop').onclick = () => {
  if (state === 'listening') recording?.stop();
  else if (state === 'thinking') stopAll();
  else if ($('text').value.trim()) work({ text: $('text').value.trim() });
  else if (state === 'ready') send(false);
  else listen();
};
$('left').onclick = () => (state === 'ready' ? discard() : openSheet('style'));
$('right').onclick = async () => {
  if (state === 'listening') stopAll();
  else if (state !== 'ready') openSheet('recent');
  else if (await copy($('prompt').textContent.trim())) {
    say('Copied', 1800);
    icon($('right'), 'check');
    setTimeout(() => { if (state === 'ready') icon($('right'), 'copy'); }, 1600);
  } else say('Hold the text to copy it', 1800);
};
$('mic').onclick = listen;
$('tray').onsubmit = (e) => e.preventDefault();

function fitText() {
  $('text').style.height = 'auto';
  $('text').style.height = `${Math.min(144, $('text').scrollHeight)}px`;
  wake();
}
$('text').oninput = () => { fitText(); if (state === 'idle' || state === 'ready') show(state); };
$('text').onkeydown = (e) => {
  if (e.key !== 'Enter' || e.shiftKey || e.isComposing) return;
  e.preventDefault();
  if ($('text').value.trim() && state !== 'thinking') { $('text').blur(); $('drop').click(); }
};
$('prompt').onpaste = (e) => { // plain words only, also in browsers that ignore "plaintext-only"
  e.preventDefault();
  document.execCommand('insertText', false, e.clipboardData.getData('text/plain'));
};
$('prompt').oninput = () => { if (!$('prompt').textContent.trim()) discard(); };

for (const [name, t] of Object.entries(TARGETS)) {
  const b = document.createElement('button');
  b.type = 'button';
  b.dataset.target = name;
  b.setAttribute('role', 'radio');
  b.textContent = t.name;
  b.onclick = () => { setTarget(name); if (state === 'ready') show('ready'); };
  $('targets').append(b);
}

// ---------- Recent and first ideas ----------

const IDEAS = ['a gym plan, 3 days, no machines', 'mail to my boss, friday off', 'explain black holes to my sister, she’s 9'];

function remember(prompt) {
  recent = [{ prompt, target, at: Date.now() }, ...recent.filter((r) => r.prompt !== prompt)].slice(0, 30);
  store.set('recent', recent);
  listStarts();
}

function reopen(r) {
  closeSheet();
  setTarget(r.target in TARGETS ? r.target : target);
  pour(r.prompt, '');
  show('ready');
}

function listStarts() {
  $('starts').replaceChildren(...(recent.length ? recent.slice(0, 3).map((r) => [r.prompt, () => reopen(r)]) : IDEAS.map((t) => [t, () => { $('text').value = t; fitText(); show(state); }])).map(([text, act]) => {
    const b = Object.assign(document.createElement('button'), { textContent: text, onclick: act });
    const li = document.createElement('li');
    li.append(b);
    return li;
  }));
}

function listRecent() {
  $('clear').hidden = !recent.length;
  if (!recent.length) {
    $('recent').replaceChildren(Object.assign(document.createElement('li'), { className: 'none', textContent: 'Prompts you make are kept here, on this phone.' }));
    return;
  }
  $('recent').replaceChildren(...recent.map((r) => {
    const b = document.createElement('button');
    b.append(Object.assign(document.createElement('span'), { textContent: r.prompt }), Object.assign(document.createElement('small'), { textContent: TARGETS[r.target]?.name ?? '' }));
    b.onclick = () => reopen(r);
    const li = document.createElement('li');
    li.append(b);
    return li;
  }));
}
$('clear').onclick = () => { recent = []; store.set('recent', recent); listRecent(); listStarts(); };

// ---------- Sheet ----------

const TITLES = { settings: 'Settings', style: 'Style', recent: 'Recent' };
const ABOUT = { auto: 'Dewdrop chooses what fits', short: 'One or two sentences', writing: 'Mails, posts, stories', code: 'Apps, fixes, websites', image: 'Pictures and art' };
let cameFrom = null;

function openSheet(page) {
  if (recording) stopAll();
  cameFrom = document.activeElement;
  $('sheet-title').textContent = TITLES[page];
  for (const p of $('sheet-body').children) p.hidden = p.dataset.page !== page;
  if (page === 'recent') listRecent();
  if (page === 'settings') keyState();
  $('sheet-body').scrollTop = 0;
  // The sheet pours out of the button that was pressed.
  const from = { settings: 'gear', style: 'left', recent: 'right' }[page];
  const start = document.querySelector(`[data-glass=${from}]`).getBoundingClientRect();
  $('sheet').dataset.from = from;
  $('sheet').classList.remove('leaving');
  app.classList.add('sheet-open');
  $('veil').hidden = $('sheet').hidden = false;
  const place = $('sheet').getBoundingClientRect();
  $('sheet').style.setProperty('--from', `${start.left + start.width / 2 - place.left}px ${start.top + start.height / 2 - place.top}px`);
  if (page === 'settings') $('sheet').querySelector('.theme[aria-checked=true]').scrollIntoView({ block: 'nearest', inline: 'center' });
  $('close').focus({ preventScroll: true, focusVisible: false });
  wake();
}
function closeSheet() {
  if ($('sheet').hidden || $('sheet').classList.contains('leaving')) return;
  app.classList.remove('sheet-open');
  $('veil').hidden = true;
  $('sheet').classList.add('leaving'); // the words go first, the glass flows back
  setTimeout(() => { if ($('sheet').classList.contains('leaving')) $('sheet').hidden = true; }, root.classList.contains('calm') ? 0 : 170);
  cameFrom?.focus?.({ preventScroll: true, focusVisible: false });
  wake();
}
$('open-settings').onclick = () => openSheet('settings');
$('close').onclick = $('veil').onclick = closeSheet;
addEventListener('keydown', (e) => { if (e.key === 'Escape') { if ($('sheet').hidden) { if (state === 'listening' || state === 'thinking') stopAll(); } else closeSheet(); } });
$('sheet').addEventListener('keydown', (e) => { // keep the Tab key inside
  if (e.key !== 'Tab') return;
  const all = [...$('sheet').querySelectorAll('button, a, input')].filter((n) => n.offsetParent);
  const edge = e.shiftKey ? all[0] : all.at(-1);
  if (document.activeElement === edge) { e.preventDefault(); (e.shiftKey ? all.at(-1) : all[0]).focus(); }
});
window.dewdropBack = () => { // Android's back button; false closes the app
  if (!$('sheet').hidden) closeSheet();
  else if (state === 'listening' || state === 'thinking') stopAll();
  else if (state === 'ready') discard();
  else return false;
  return true;
};

for (const [name, title] of Object.entries(STYLES)) {
  const b = document.createElement('button');
  b.setAttribute('role', 'radio');
  b.setAttribute('aria-checked', name === style);
  const words = document.createElement('span');
  words.append(Object.assign(document.createElement('b'), { textContent: title }), Object.assign(document.createElement('small'), { textContent: ABOUT[name] }));
  b.append(words, $('drop').querySelector('svg').cloneNode(true));
  icon(b, 'check');
  b.onclick = () => {
    style = name;
    store.set('style', name);
    for (const other of $('styles').children) other.setAttribute('aria-checked', other === b);
    show(state);
    setTimeout(closeSheet, 180);
  };
  $('styles').append(b);
}

$('calm').onchange = () => { store.set('calm', $('calm').checked); setCalm($('calm').checked); };

// ---------- Key ----------

function keyState(text) {
  $('key-state').textContent = text ?? (key ? `A key ending in ${key.slice(-4)} is saved on this phone.` : 'No key yet. It stays on this phone and is only sent to Google.');
}

async function saveKey(value) {
  const wanted = value.trim();
  if (!wanted) return 'Paste your key first.';
  const problem = await checkKey(wanted);
  if (problem) return problem;
  key = wanted;
  store.set('key', key);
  return '';
}

$('sheet').querySelector('.key-form').onsubmit = async (e) => {
  e.preventDefault();
  const field = e.target.querySelector('.key');
  keyState('Checking');
  const problem = await saveKey(field.value);
  if (!problem) field.value = '';
  keyState(problem || undefined);
  if (!problem) { closeSheet(); say('Connected', 1800); }
};

// ---------- First start ----------

const DEMO = ['“hey so i need like a gym plan 3 days but no machines ok”', 'Create a 3-day weekly gym plan that uses only free weights and bodyweight, no machines. Give sets, reps and rest for each exercise.'];
let step = 0;
let demoTimer;

function goTo(n) {
  step = n;
  $('welcome').dataset.step = n;
  for (const i of [1, 2, 3]) $(`step-${i}`).hidden = i !== n;
  $('next').textContent = ['Start', 'This one', 'Connect'][n - 1];
  $('later').hidden = n !== 3;
  if (n > 1) liquid?.tap('drop');
  wake();
}

function welcome() {
  $('welcome').hidden = false;
  $('home').hidden = true;
  $('open-settings').hidden = true;
  goTo(1);
  // A drop falls out of the island.
  if (!root.classList.contains('calm')) {
    const r = $('island').getBoundingClientRect();
    liquid?.put('drop', r.left + r.width / 2, r.top + r.height / 2, 14, 14, [0, 900]);
    setTimeout(() => liquid?.ripple('drop'), 380);
  }
  let clear = false;
  demoTimer = setInterval(() => {
    $('demo').classList.add('away');
    setTimeout(() => { clear = !clear; $('demo').textContent = DEMO[Number(clear)]; $('demo').classList.remove('away'); }, 460);
  }, 3400);
}

function enter() {
  clearInterval(demoTimer);
  store.set('met', true);
  $('welcome').hidden = true;
  $('home').hidden = false;
  $('open-settings').hidden = false;
  listStarts();
  setTarget(target);
  show('idle');
}

$('next').onclick = async () => {
  if (step < 3) { goTo(step + 1); return; }
  const field = $('welcome').querySelector('.key');
  if (!field.value.trim()) { field.focus(); say('Paste your key first', 2400); return; }
  say('Checking');
  liquid?.setStir(true);
  const problem = await saveKey(field.value);
  liquid?.setStir(false);
  if (problem) { resting = 'Dewdrop'; say(problem, 4200); return; }
  field.value = '';
  field.blur();
  enter();
  say('Welcome', 2000);
};
$('later').onclick = enter;
$('welcome').querySelector('.key-form').onsubmit = (e) => { e.preventDefault(); $('next').click(); };

// ---------- Keyboard, installing, starting ----------

for (const h of document.querySelectorAll('h1')) { // the words of a title rise one after the other
  h.replaceChildren(...h.textContent.split(' ').flatMap((word, i) => {
    const span = Object.assign(document.createElement('span'), { textContent: word });
    span.style.setProperty('--i', i);
    return i ? [' ', span] : [span];
  }));
}

function fitScreen() {
  const v = window.visualViewport;
  if (v) {
    root.style.setProperty('--top', `${v.offsetTop}px`);
    root.style.setProperty('--height', `${v.height}px`);
    app.classList.toggle('typing', innerHeight - v.height > 140);
  }
  wake();
}
window.visualViewport?.addEventListener('resize', fitScreen);
window.visualViewport?.addEventListener('scroll', fitScreen);
new ResizeObserver(wake).observe($('card'));

const installed = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
if (!installed && !native && /iPhone|iPad/.test(navigator.userAgent)) {
  $('install').hidden = false;
  $('install').textContent = 'To install: tap Share in Safari, then “Add to Home Screen”.';
}

fitScreen();
setTheme(theme);
setCalm(store.get('calm', matchMedia('(prefers-reduced-motion: reduce)').matches));
if (store.get('met', false)) enter(); else welcome();

const given = new URLSearchParams(location.search).get('text'); // shared from another app
if (given) {
  if (store.get('met', false) === false) enter();
  $('text').value = given.slice(0, 20_000);
  fitText();
  show('idle');
  if (native && editable && key) $('drop').click();
  history.replaceState(null, '', location.pathname);
}

if ('serviceWorker' in navigator && !native) navigator.serviceWorker.register('sw.js').catch(() => {});
