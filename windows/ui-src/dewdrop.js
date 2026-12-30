/* ---------- Dewdrop: speak or type, improve, paste, "Is this okay?", Enter ---------- */
// The program does the work (talk.rs). This only shows its steps and sends the answers.
(() => {
const box = $('dew');
const SIZE = { listen: [236, 52], note: [400, 52], ask: [420, 178] };
const KINDS = { auto: 'Auto', short: 'Short', writing: 'Writing', code: 'Code', image: 'Image' };
let choices = { style: 'auto', target: '', aloud: true };
let hasKey = false;
let noteTimer2;
let last = 0; // the loudness before this one, so the waves run outwards

function setDew(name) {
  clearTimeout(noteTimer2);
  if (name && open) setOpen(false);
  dew = name;
  box.hidden = !name;
  const [w, h] = SIZE[name] ?? [0, 0];
  island.dewZone?.(w, h && h + 14); // clicks reach the island there, and nowhere else
  render();
}

function voice(level) {
  $('dew-orb').style.setProperty('--v', level);
  const heights = [last * 0.55, last, level, last, last * 0.55];
  [...$('dew-waves').children].forEach((bar, i) => { bar.style.transform = `scaleY(${Math.max(0.18, Math.min(1, heights[i] * 1.2))})`; });
  last = level;
}
island.onVoice?.(voice);

function say(text, { hears = false, thinks = false } = {}) {
  $('dew-say').textContent = text;
  box.classList.toggle('hears', hears);
  box.classList.toggle('thinking', thinks);
  if (!hears) voice(0);
}

island.onDewdrop?.((news) => {
  switch (news.step) {
    case 'listening': setDew('listen'); say('Listening…', { hears: true }); break;
    case 'thinking': setDew('listen'); say('Writing it…', { thinks: true }); break;
    case 'pasting': setDew('listen'); say('Pasting it…', { thinks: true }); break;
    case 'ask':
      if (dew !== 'ask') { setDew('ask'); $('dew-prompt').scrollTop = 0; $('dew-change').value = ''; }
      say(`Is this okay? It is in ${news.place}.`, { hears: news.listening });
      $('dew-prompt').textContent = news.prompt;
      $('dew-prompt').title = news.heard ? `I heard: ${news.heard}` : '';
      break;
    case 'sent': setDew(''); flash('Sent'); break;
    case 'cancelled': setDew(''); flash('Cancelled'); break;
    case 'problem':
      setDew('note');
      say(news.text);
      noteTimer2 = setTimeout(() => setDew(''), 5000);
      break;
  }
});

function cancel() {
  if (dew === 'note') setDew('');
  else island.dewOrder('cancel');
}
$('dew-stop').addEventListener('click', cancel);
$('dew-no').addEventListener('click', cancel);
$('dew-yes').addEventListener('click', () => island.dewOrder('enter'));
$('dew-orb').addEventListener('click', () => island.dewOrder(box.classList.contains('hears') ? 'done' : 'speak'));
// Typing needs the keyboard, which otherwise stays with the window behind.
$('dew-change').addEventListener('pointerdown', () => island.focus());
$('dew-answer').addEventListener('submit', (e) => {
  e.preventDefault();
  const text = $('dew-change').value.trim();
  if (text) { island.dewOrder('change', text); $('dew-change').value = ''; }
});
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && dew) cancel(); });

/* ---------- Its page ---------- */
function start(text) {
  setOpen(false);
  island.blur(); // the window the person came from is in front again
  island.dewStart(text);
}
function showKey(on, note = '') {
  $('dew-key').hidden = !on;
  $('dew-text').hidden = on;
  $('dew-key-note').textContent = note;
}
$('dew-go').addEventListener('click', () => {
  const text = $('dew-text').value.trim();
  if (!text) { $('dew-text').focus(); return; }
  start(text);
  $('dew-text').value = '';
});
$('dew-text').addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); $('dew-go').click(); }
});
$('dew-speak').addEventListener('click', () => { if (hasKey) start(null); else showKey(true); });

function pick(row, name) {
  for (const button of row.children) button.setAttribute('aria-pressed', (button.dataset.target ?? button.dataset.kind) === name);
}
function choose(change) {
  choices = { ...choices, ...change };
  pick($('dew-targets'), choices.target);
  pick($('dew-styles'), choices.style);
  island.dewChoose(choices.style, choices.target, choices.aloud);
}
$('dew-styles').append(...Object.entries(KINDS).map(([kind, name]) => {
  const button = make('button', '', name);
  button.dataset.kind = kind;
  button.addEventListener('click', () => choose({ style: kind }));
  return button;
}));
for (const button of $('dew-targets').children) button.addEventListener('click', () => choose({ target: button.dataset.target }));

$('dew-key').addEventListener('submit', async (e) => {
  e.preventDefault();
  $('dew-key-save').disabled = true;
  $('dew-key-note').textContent = 'Checking…';
  const problem = await island.dewKey($('dew-key-text').value);
  $('dew-key-save').disabled = false;
  if (problem) { $('dew-key-note').textContent = problem; return; }
  hasKey = Boolean($('dew-key-text').value.trim());
  $('dew-key-text').value = '';
  keyButton();
  showKey(false);
});
$('dew-key-get').addEventListener('click', () => island.dewKeyPage());
$('dew-key-back').addEventListener('click', () => showKey(false));
const keyButton = () => { $('dew-key-open').textContent = hasKey ? 'Change' : 'Add'; };
$('dew-key-open').addEventListener('click', () => { showTab('dewdrop'); showKey(true); });

$('dew-aloud').addEventListener('change', () => choose({ aloud: $('dew-aloud').checked }));
$('dew-wake').addEventListener('change', async () => {
  const problem = await island.dewWake($('dew-wake').checked);
  if (problem) { $('dew-wake').checked = false; setDew('note'); say(problem); noteTimer2 = setTimeout(() => setDew(''), 5000); }
});

island.state().then((state) => {
  choices = { style: state.style in KINDS ? state.style : 'auto', target: state.target ?? '', aloud: state.aloud !== false };
  hasKey = Boolean(state.hasKey);
  pick($('dew-targets'), choices.target);
  pick($('dew-styles'), choices.style);
  $('dew-aloud').checked = choices.aloud;
  $('dew-wake').checked = Boolean(state.wake);
  keyButton();
});
})();
