import { createLiquid } from './app/liquid.js';
import { THEMES } from './app/themes.js';

const root = document.documentElement;
const $ = (id) => document.getElementById(id);
const HOW = {
  windows: 'Open the file. Windows may say “Windows protected your PC”, because the app is new: choose More info, then Run anyway.',
  android: 'Open the file. Android asks once to allow installing from your browser. Then “Dewdrop” is also in the menu when you select text.',
  iphone: 'It opens in Safari. Tap Share, then “Add to Home Screen”, and it works like an app.',
};

// The liquid follows the page, so it needs everything to fit on the screen.
const roomy = document.querySelector('main').scrollHeight <= innerHeight + 1;
const liquid = roomy ? createLiquid($('liquid')) : null;
root.classList.toggle('plain', !liquid); // the page starts plain, in case this file never comes
liquid?.setCalm(matchMedia('(prefers-reduced-motion: reduce)').matches);

const names = Object.keys(THEMES);
let now = 0;
function paint(from) {
  const t = THEMES[names[now]];
  liquid?.setTheme(t, from);
  for (const [name, colour] of [['--ink', t.text], ['--soft', t.soft], ['--accent', t.accent], ['--sky', `linear-gradient(${t.sky.join(',')})`]]) root.style.setProperty(name, colour);
  root.classList.toggle('dark', Boolean(t.dark));
  document.querySelector('meta[name=theme-color]').content = t.sky[0];
}
paint();
$('drop').onclick = () => { // the next colours pour out of the drop
  now = (now + 1) % names.length;
  const r = $('drop').getBoundingClientRect();
  paint([r.left + r.width / 2, r.top + r.height / 2]);
  liquid?.tap('drop');
};

const agent = navigator.userAgent;
const mine = /Android/.test(agent) ? 'android' : /iPhone|iPad/.test(agent) || (/Mac/.test(agent) && navigator.maxTouchPoints > 1) ? 'iphone' : /Windows/.test(agent) ? 'windows' : '';
for (const card of document.querySelectorAll('#get a')) {
  const name = card.dataset.for;
  const tell = () => { $('how').textContent = HOW[name]; };
  card.classList.toggle('mine', name === mine);
  if (name === mine) tell();
  card.addEventListener('pointerenter', tell);
  card.addEventListener('focus', tell);
  card.addEventListener('pointerdown', () => liquid?.tap(name));
}
addEventListener('resize', () => { if (liquid) root.classList.toggle('plain', document.querySelector('main').scrollHeight > innerHeight + 1); });
